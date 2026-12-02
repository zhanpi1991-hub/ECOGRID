// Server-authoritative AFTERSIGNAL game service. Storage and clock are
// injected so the same code runs against Devvit Redis in production and an
// in-memory store in unit tests.
//
// Atomicity model (Devvit Redis has no Lua; we rely on single-command atomics):
//  - hSetNX decides every "who got there first" race (edges, tickets, credit markers).
//  - hIncrBy / incrBy / zIncrBy are used for counters; nothing does read-modify-write
//    on shared counters.
//  - Correct claims are idempotent end to end (a retry repairs a half-finished credit).
import {
  EDGE_POINTS,
  SOURCE_POINTS,
  NODE_COUNT,
  generatePuzzle,
  hashString,
  pairIndex,
  pairKey,
  seededRng,
  viewClue,
  type Puzzle,
} from '../../shared/puzzle.ts';
import {
  DOSSIER_SIZE,
  LEAK_EVERY_HOURS,
  MAX_STRIKES,
  type BoardEdge,
  type ClaimResult,
  type GameState,
  type LeaderRow,
  type Milestone,
  type PlayerView,
  type Reveal,
  type YesterdaySummary,
} from '../../shared/api.ts';

export type Store = {
  get(key: string): Promise<string | undefined>;
  /** Returns true if written. With nx, only writes when absent. */
  set(key: string, value: string, opts?: { nx?: boolean }): Promise<boolean>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hSet(key: string, fields: Record<string, string>): Promise<void>;
  /** Returns 1 if the field was created, 0 if it already existed. */
  hSetNX(key: string, field: string, value: string): Promise<number>;
  hIncrBy(key: string, field: string, by: number): Promise<number>;
  incrBy(key: string, by: number): Promise<number>;
  zIncrBy(key: string, member: string, by: number): Promise<number>;
  /** Top members by score, descending. */
  zTop(key: string, n: number): Promise<{ member: string; score: number }[]>;
};

export type Identity = { uid: string; name: string } | null;
export type GameDeps = { store: Store; now: () => number; prefix?: string };

export class GameError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Canonical daily id: the UTC calendar date. Rolls over at 00:00 UTC. */
export function dayIdFor(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
export function dayStartMs(dayId: string): number {
  return Date.parse(`${dayId}T00:00:00Z`);
}
export function previousDayId(dayId: string): string {
  return dayIdFor(dayStartMs(dayId) - DAY_MS);
}

const makeKeys = (p: string) => ({
  puz: (d: string) => `${p}:puz:${d}`,
  edges: (d: string) => `${p}:edges:${d}`,
  srcFirst: (d: string) => `${p}:srcfirst:${d}`,
  srcDone: (d: string) => `${p}:srcdone:${d}`,
  join: (d: string) => `${p}:join:${d}`,
  player: (d: string, u: string) => `${p}:pl:${d}:${u}`,
  tried: (d: string, u: string) => `${p}:tried:${d}:${u}`,
  cred: (d: string) => `${p}:cred:${d}`,
  score: (d: string) => `${p}:score:${d}`,
  names: (d: string) => `${p}:names:${d}`,
  stats: (d: string) => `${p}:stats:${d}`,
  user: (u: string) => `${p}:user:${u}`,
});

const inflight = new Map<string, Promise<Puzzle>>();
/** Generation is a pure function of the day id, so caching per process is safe. */
const generated = new Map<string, Puzzle>();

type EdgeRecord = { u: string; n: string; t: number };
export const CLUE_COST_STRIKES = 1;

export class GameService {
  private store: Store;
  private now: () => number;
  private k: ReturnType<typeof makeKeys>;

  constructor(deps: GameDeps) {
    this.store = deps.store;
    this.now = deps.now;
    this.k = makeKeys(deps.prefix ?? 'as');
  }

  // ---------- puzzle ----------
  async getPuzzle(dayId: string, create = true): Promise<Puzzle | null> {
    const raw = await this.store.get(this.k.puz(dayId));
    if (raw) return JSON.parse(raw) as Puzzle;
    if (!create) return null;
    const flight = this.k.puz(dayId);
    let job = inflight.get(flight);
    if (!job) {
      job = Promise.resolve().then(() => {
        const hit = generated.get(dayId);
        if (hit) return hit;
        const fresh = generatePuzzle(dayId);
        generated.set(dayId, fresh);
        return fresh;
      });
      inflight.set(flight, job);
      void job.finally(() => inflight.delete(flight));
    }
    const p = await job;
    await this.store.set(this.k.puz(dayId), JSON.stringify(p), { nx: true });
    // Re-read: if two instances raced, everyone must see the same stored puzzle.
    const stored = await this.store.get(this.k.puz(dayId));
    return stored ? (JSON.parse(stored) as Puzzle) : p;
  }

  private dossierPool(p: Puzzle): number[] {
    const ids = p.clues.filter((_, i) => p.roles[i] === 'dossier').map((c) => c.id);
    const rng = seededRng(`pool:${p.dayId}`);
    return ids
      .map((id) => ({ id, r: rng() }))
      .sort((x, y) => x.r - y.r)
      .map((x) => x.id);
  }

  private leakOrder(p: Puzzle): number[] {
    const reserve = p.clues.filter((_, i) => p.roles[i] === 'reserve').map((c) => c.id);
    const rest = this.dossierPool(p)
      .slice()
      .sort((a, b) => hashString(`${p.dayId}:leak:${a}`) - hashString(`${p.dayId}:leak:${b}`));
    return [...reserve, ...rest];
  }

  // ---------- players ----------
  private async ensureJoined(p: Puzzle, id: NonNullable<Identity>): Promise<void> {
    const key = this.k.player(p.dayId, id.uid);
    if ((await this.store.hGet(key, 'join')) !== undefined) return;
    const ticket = await this.store.incrBy(this.k.join(p.dayId), 1);
    const won = await this.store.hSetNX(key, 'join', String(ticket));
    if (won === 1) {
      await this.store.hSet(this.k.names(p.dayId), { [id.uid]: id.name });
      await this.store.hIncrBy(this.k.stats(p.dayId), 'players', 1);
    }
  }

  /** Clue ids held by a player: a window over the shuffled pool, widened by bought clues. */
  private dossierFor(p: Puzzle, joinTicket: number, extra: number): number[] {
    const pool = this.dossierPool(p);
    if (pool.length === 0) return [];
    const i = joinTicket - 1;
    const wraps = Math.floor((i * DOSSIER_SIZE) / pool.length);
    const start = (i * DOSSIER_SIZE + wraps) % pool.length;
    const want = Math.min(DOSSIER_SIZE + extra, pool.length);
    const out: number[] = [];
    for (let n = 0; out.length < want && n < pool.length * 2; n++) {
      const id = pool[(start + n) % pool.length] as number;
      if (!out.includes(id)) out.push(id);
    }
    return out;
  }

  // ---------- state ----------
  /** peek=true is read-only: it never joins the player (used by the feed splash). */
  async getState(id: Identity, peek = false): Promise<GameState> {
    const nowMs = this.now();
    const dayId = dayIdFor(nowMs);
    const p = await this.getPuzzle(dayId);
    if (!p) throw new GameError('no_puzzle', 'Today’s puzzle is unavailable.', 503);
    if (id && !peek) await this.ensureJoined(p, id);
    return this.buildState(p, id, nowMs);
  }

  private async buildState(p: Puzzle, id: Identity, nowMs: number): Promise<GameState> {
    const [edgeHash, srcFirstRaw, stats, scores, names] = await Promise.all([
      this.store.hGetAll(this.k.edges(p.dayId)),
      this.store.hGet(this.k.srcFirst(p.dayId), 'by'),
      this.store.hGetAll(this.k.stats(p.dayId)),
      this.store.zTop(this.k.score(p.dayId), 5),
      this.store.hGetAll(this.k.names(p.dayId)),
    ]);

    const recs = Object.entries(edgeHash)
      .map(([key, raw]) => {
        const [a, b] = key.split('-').map(Number) as [number, number];
        return { a, b, rec: JSON.parse(raw) as EdgeRecord };
      })
      .sort((x, y) => x.rec.t - y.rec.t || pairIndex(x.a, x.b) - pairIndex(y.a, y.b));
    const board: BoardEdge[] = recs.map((r) => ({ a: r.a, b: r.b, by: r.rec.n, t: r.rec.t }));
    const total = p.edges.length;
    const complete = board.length >= total;
    const firstRec = recs[0]?.rec ?? null;
    const closerRec = complete ? (recs[recs.length - 1]?.rec ?? null) : null;

    const sourceKnown = srcFirstRaw
      ? { node: p.source, by: (JSON.parse(srcFirstRaw) as EdgeRecord).n }
      : null;

    const publicClues = p.clues.filter((_, i) => p.roles[i] === 'public').map((c) => viewClue(c, p.nodes));

    const elapsed = nowMs - dayStartMs(p.dayId);
    const order = this.leakOrder(p);
    const leakedN = Math.min(order.length, Math.floor(elapsed / (LEAK_EVERY_HOURS * HOUR_MS)));
    const leakedClues = order
      .slice(0, leakedN)
      .map((cid) => viewClue(p.clues[cid] as Puzzle['clues'][number], p.nodes));
    const nextLeakInMs =
      leakedN >= order.length ? null : (leakedN + 1) * LEAK_EVERY_HOURS * HOUR_MS - elapsed;

    const me = await this.playerView(p, id, {
      first: firstRec?.u ?? null,
      closer: closerRec?.u ?? null,
    });
    const verified = board.length;
    const pct = Math.round((verified / total) * 100);
    const milestones: Milestone[] = [
      { id: 'q1', label: 'First contact', reached: verified >= 1 },
      { id: 'half', label: 'Half the web mapped', reached: verified * 2 >= total },
      { id: 'source', label: 'The Source named', reached: sourceKnown !== null },
      { id: 'full', label: 'Signal reconstructed', reached: complete },
    ];
    const leaderboard: LeaderRow[] = scores.map((s) => ({
      name: names[s.member] ?? 'anonymous',
      points: s.score,
    }));
    const players = Number(stats.players ?? 0);

    let reveal: Reveal | null = null;
    if (complete) {
      reveal = {
        edges: p.edges,
        source: p.source,
        contributors: leaderboard,
        timeline: board,
        closedBy: closerRec?.n ?? null,
        headline: `${p.nodes[p.source]} was the Source of the ${p.theme.title.toLowerCase()}. ${total} links, rebuilt by ${players} investigator${players === 1 ? '' : 's'}.`,
      };
    }

    return {
      dayId: p.dayId,
      difficulty: p.difficulty,
      theme: p.theme,
      nodes: p.nodes,
      edgesTotal: total,
      maxScore: p.maxScore,
      board,
      sourceKnown,
      firstBy: firstRec?.n ?? null,
      publicClues,
      leakedClues,
      nextLeakInMs,
      me,
      community: {
        players,
        verifiedEdges: verified,
        claims: Number(stats.claims ?? 0),
        progressPct: pct,
        milestones,
      },
      leaderboard,
      complete,
      reveal,
      yesterday: await this.yesterday(p.dayId),
      serverNow: nowMs,
      rolloverInMs: dayStartMs(p.dayId) + DAY_MS - nowMs,
    };
  }

  private async playerView(
    p: Puzzle,
    id: Identity,
    who: { first: string | null; closer: string | null },
  ): Promise<PlayerView> {
    if (!id) {
      return {
        signedIn: false, name: null, dossier: [], strikes: 0, points: 0, edgesFound: 0,
        sourceSolved: false, streak: 0, bestStreak: 0, daysPlayed: 0, totalEdges: 0,
        extraClues: 0, canBuyClue: false, badges: [],
      };
    }
    const [pl, user] = await Promise.all([
      this.store.hGetAll(this.k.player(p.dayId, id.uid)),
      this.store.hGetAll(this.k.user(id.uid)),
    ]);
    const ticket = Number(pl.join ?? 0);
    const extra = Number(pl.extra ?? 0);
    const dossier = ticket > 0 ? this.dossierFor(p, ticket, extra) : [];
    const strikes = Math.min(MAX_STRIKES, Number(pl.strikes ?? 0));
    const edgesFound = Number(pl.edges ?? 0);
    const streak = this.liveStreak(user, p.dayId);
    const pool = this.dossierPool(p);
    const badges: string[] = [];
    if (who.first === id.uid) badges.push('first-contact');
    if (who.closer === id.uid) badges.push('closer');
    if (pl.source === '1') badges.push('hunter');
    if (edgesFound >= 3 && strikes === 0) badges.push('sharp');
    if (streak >= 3) badges.push('streak-3');
    if (streak >= 7) badges.push('streak-7');
    return {
      signedIn: true,
      name: id.name,
      dossier: dossier.map((cid) => viewClue(p.clues[cid] as Puzzle['clues'][number], p.nodes)),
      strikes,
      points: Number(pl.points ?? 0),
      edgesFound,
      sourceSolved: pl.source === '1',
      streak,
      bestStreak: Number(user.best ?? 0),
      daysPlayed: Number(user.days ?? 0),
      totalEdges: Number(user.totalEdges ?? 0),
      extraClues: extra,
      canBuyClue: dossier.length < pool.length && strikes + CLUE_COST_STRIKES <= MAX_STRIKES - 1,
      badges,
    };
  }

  private liveStreak(user: Record<string, string>, dayId: string): number {
    const last = user.last;
    if (!last) return 0;
    if (last === dayId || last === previousDayId(dayId)) return Number(user.streak ?? 0);
    return 0;
  }

  private async yesterday(dayId: string): Promise<YesterdaySummary | null> {
    const yid = previousDayId(dayId);
    const yp = await this.getPuzzle(yid, false);
    if (!yp) return null;
    const [found, stats] = await Promise.all([
      this.store.hGetAll(this.k.edges(yid)),
      this.store.hGetAll(this.k.stats(yid)),
    ]);
    const n = Object.keys(found).length;
    return {
      dayId: yid,
      complete: n >= yp.edges.length,
      found: n,
      total: yp.edges.length,
      sourceName: yp.nodes[yp.source] as string,
      players: Number(stats.players ?? 0),
    };
  }

  // ---------- actions ----------
  private requireId(id: Identity): NonNullable<Identity> {
    if (!id || !id.uid) throw new GameError('auth', 'Log in to Reddit to investigate.', 401);
    return id;
  }

  private async prelude(id: Identity) {
    const who = this.requireId(id);
    const nowMs = this.now();
    const p = await this.getPuzzle(dayIdFor(nowMs));
    if (!p) throw new GameError('no_puzzle', 'Today’s puzzle is unavailable.', 503);
    await this.ensureJoined(p, who);
    return { who, p, nowMs };
  }

  private finish(p: Puzzle, who: NonNullable<Identity>) {
    return async (result: ClaimResult['result'], points = 0): Promise<ClaimResult> => {
      const state = await this.buildState(p, who, this.now());
      return (result === 'verified' ? { result, points, state } : { result, state }) as ClaimResult;
    };
  }

  async claimLink(id: Identity, a: unknown, b: unknown): Promise<ClaimResult> {
    const { who, p, nowMs } = await this.prelude(id);
    if (typeof a !== 'number' || typeof b !== 'number') throw new GameError('bad_input', 'Pick two nodes.');
    const pi = pairIndex(a, b);
    if (pi < 0) throw new GameError('bad_input', 'Pick two different nodes.');
    const key = pairKey(a, b);
    const done = this.finish(p, who);
    const pk = this.k.player(p.dayId, who.uid);

    // Already on the shared board. If *I* put it there, a retry repairs a half-finished credit.
    const onBoard = await this.store.hGet(this.k.edges(p.dayId), key);
    if (onBoard !== undefined) {
      if ((JSON.parse(onBoard) as EdgeRecord).u === who.uid) {
        return (await this.creditOnce(p, who, EDGE_POINTS, `L${key}`, true)) ? done('verified', EDGE_POINTS) : done('known');
      }
      return done('known');
    }

    const strikes = Number((await this.store.hGet(pk, 'strikes')) ?? 0);
    if (strikes >= MAX_STRIKES) return done('locked');

    const isEdge = p.edges.some(([x, y]) => pairKey(x, y) === key);
    if (!isEdge) {
      // Same player re-sending the same wrong claim (double tap / retry): no second strike.
      const fresh = await this.store.hSetNX(this.k.tried(p.dayId, who.uid), `L${key}`, '1');
      if (fresh === 0) return done('repeat');
      await this.store.hIncrBy(this.k.stats(p.dayId), 'claims', 1);
      const n = await this.store.hIncrBy(pk, 'strikes', 1);
      return n > MAX_STRIKES ? done('locked') : done('miss');
    }

    await this.store.hIncrBy(this.k.stats(p.dayId), 'claims', 1);
    const rec: EdgeRecord = { u: who.uid, n: who.name, t: nowMs };
    const won = await this.store.hSetNX(this.k.edges(p.dayId), key, JSON.stringify(rec));
    if (won === 0) return done('known'); // someone else verified it first
    await this.creditOnce(p, who, EDGE_POINTS, `L${key}`, true);
    return done('verified', EDGE_POINTS);
  }

  async claimSource(id: Identity, node: unknown): Promise<ClaimResult> {
    const { who, p, nowMs } = await this.prelude(id);
    if (typeof node !== 'number' || !Number.isInteger(node) || node < 0 || node >= NODE_COUNT) {
      throw new GameError('bad_input', 'Pick a node.');
    }
    const done = this.finish(p, who);
    const pk = this.k.player(p.dayId, who.uid);
    const pl = await this.store.hGetAll(pk);
    if (pl.source === '1') return done('known');
    if (Number(pl.strikes ?? 0) >= MAX_STRIKES) return done('locked');

    if (node !== p.source) {
      const fresh = await this.store.hSetNX(this.k.tried(p.dayId, who.uid), `S${node}`, '1');
      if (fresh === 0) return done('repeat');
      await this.store.hIncrBy(this.k.stats(p.dayId), 'claims', 1);
      const n = await this.store.hIncrBy(pk, 'strikes', 1);
      return n > MAX_STRIKES ? done('locked') : done('miss');
    }
    await this.store.hIncrBy(this.k.stats(p.dayId), 'claims', 1);
    await this.store.hSet(pk, { source: '1' });
    await this.store.hSetNX(
      this.k.srcFirst(p.dayId),
      'by',
      JSON.stringify({ u: who.uid, n: who.name, t: nowMs } satisfies EdgeRecord),
    );
    const credited = await this.creditOnce(p, who, SOURCE_POINTS, 'SRC', false);
    return credited ? done('verified', SOURCE_POINTS) : done('known');
  }

  /** Trade a strike for one extra classified clue. */
  async buyClue(id: Identity): Promise<ClaimResult> {
    const { who, p } = await this.prelude(id);
    const done = this.finish(p, who);
    const pk = this.k.player(p.dayId, who.uid);
    const pl = await this.store.hGetAll(pk);
    const strikes = Number(pl.strikes ?? 0);
    const held = this.dossierFor(p, Number(pl.join ?? 1), Number(pl.extra ?? 0)).length;
    if (held >= this.dossierPool(p).length || strikes + CLUE_COST_STRIKES > MAX_STRIKES - 1) {
      return done('denied');
    }
    await this.store.hIncrBy(pk, 'extra', 1);
    await this.store.hIncrBy(pk, 'strikes', CLUE_COST_STRIKES);
    return done('bought');
  }

  /**
   * Exactly-once credit for (player, marker). The marker is claimed with hSetNX, so
   * a double-submit or retry can never pay twice. Returns true only for the call that paid.
   */
  private async creditOnce(
    p: Puzzle,
    who: NonNullable<Identity>,
    points: number,
    marker: string,
    isEdge: boolean,
  ): Promise<boolean> {
    const first = await this.store.hSetNX(this.k.cred(p.dayId), `${who.uid}:${marker}`, '1');
    if (first === 0) return false;
    const pk = this.k.player(p.dayId, who.uid);
    await this.store.hIncrBy(pk, 'points', points);
    if (isEdge) await this.store.hIncrBy(pk, 'edges', 1);
    await this.store.zIncrBy(this.k.score(p.dayId), who.uid, points);
    await this.store.hSet(this.k.names(p.dayId), { [who.uid]: who.name });
    if (isEdge) await this.store.hIncrBy(this.k.user(who.uid), 'totalEdges', 1);
    await this.touchStreak(p.dayId, who.uid);
    return true;
  }

  /** Idempotent: concurrent callers compute and write the identical values. */
  private async touchStreak(dayId: string, uid: string) {
    const uk = this.k.user(uid);
    const u = await this.store.hGetAll(uk);
    if (u.last === dayId) return;
    const streak = u.last === previousDayId(dayId) ? Number(u.streak ?? 0) + 1 : 1;
    await this.store.hSet(uk, {
      last: dayId,
      streak: String(streak),
      best: String(Math.max(Number(u.best ?? 0), streak)),
      days: String(Number(u.days ?? 0) + 1),
    });
  }
}
