// Server-authoritative ECOGRID service.
//
// The server stores ONLY the player's ordered list of placements. Every state, result and rank is
// derived by replaying those moves through the shared engine, so nothing a client sends can
// forge a score. Atomicity model (Devvit Redis, single-command atomics only):
//  - hSetNX(run, "m<turn>") decides the one placement allowed for a turn (idempotent retries).
//  - Leaderboard writes are idempotent (same member, same score), so finalising can be repeated
//    after a crash; getRun() re-finalises any finished run it reads.
import { generateChallenge, isDayId, objectiveDone } from '../../shared/engine/daily.ts';
import { ENGINE_VERSION, TOTAL_TURNS } from '../../shared/engine/config.ts';
import { hashString } from '../../shared/engine/rng.ts';
import {
  ENGINE_REGISTRY, EngineVersionError, RulesInvalidError, engineSupport, rulesFingerprint, validateChallenge, validateRules,
} from '../../shared/engine/rules.ts';
import {
  applyPlacement, newGame, rankScore, replay, resultOf, validatePlacement, type State,
} from '../../shared/engine/sim.ts';
import { isSpeciesId } from '../../shared/engine/species.ts';
import type { Challenge, Move } from '../../shared/engine/types.ts';
import type { LeaderboardView, LeaderRow, PublicChallenge, RunView, UserStats } from '../../shared/api.ts';
import { GameError, type Store } from './store.ts';

export type Identity = { uid: string; name: string } | null;
/** The rules this server build plays. Injectable so tests can simulate an engine update. */
export type EngineInfo = {
  version: number;
  fingerprint: string;
  registry: Readonly<Record<number, { fingerprint: string }>>;
};
export type Deps = { store: Store; now: () => number; prefix?: string; engine?: EngineInfo };

const defaultEngine = (): EngineInfo => ({ version: ENGINE_VERSION, fingerprint: rulesFingerprint(), registry: ENGINE_REGISTRY });

const DAY_MS = 86_400_000;
export const dayIdFor = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const dayStartMs = (dayId: string): number => Date.parse(`${dayId}T00:00:00Z`);
export const previousDayId = (dayId: string): string => dayIdFor(dayStartMs(dayId) - DAY_MS);

const keys = (p: string) => ({
  ch: (d: string) => `${p}:ch:${d}`,
  run: (d: string, u: string) => `${p}:run:${d}:${u}`,
  lb: (d: string) => `${p}:lb:${d}`,
  lbd: (d: string) => `${p}:lbd:${d}`,
  user: (u: string) => `${p}:user:${u}`,
});

type Stored = { s: string; c: string };
type Detail = { name: string; phasesSurvived: number; finalHealth: number; biodiversity: number; links: number };

const generated = new Map<string, Challenge>();
const inflight = new Map<string, Promise<Challenge>>();

export class EcoService {
  private store: Store;
  private now: () => number;
  private k: ReturnType<typeof keys>;

  /** Injected in tests; otherwise derived lazily AFTER the rule tables have been validated. */
  private engineDep: EngineInfo | undefined;
  private rulesChecked = false;

  constructor(deps: Deps) {
    this.store = deps.store;
    this.now = deps.now;
    this.k = keys(deps.prefix ?? 'eg');
    this.engineDep = deps.engine;
  }

  private eng(): EngineInfo {
    if (!this.engineDep) {
      try {
        this.engineDep = defaultEngine();
      } catch (e) {
        if (e instanceof RulesInvalidError) throw new GameError('rules_invalid', 'The game rules failed validation, so play is paused.', 503);
        throw e;
      }
    }
    return this.engineDep;
  }

  // ---------- challenge ----------
  private parseChallenge(raw: string): Challenge {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new GameError('challenge_invalid', 'Today’s challenge data is unreadable.', 503);
    }
    if (validateChallenge(parsed).length > 0) {
      throw new GameError('challenge_invalid', 'Today’s challenge data is damaged.', 503);
    }
    return parsed as Challenge;
  }

  /**
   * Returns the day's stored challenge (generating and storing it once if absent). The stored copy
   * is authoritative and is NEVER regenerated or rewritten, whatever engine version is running.
   */
  async getChallenge(dayId: string): Promise<Challenge> {
    if (!isDayId(dayId)) throw new GameError('bad_day', 'Invalid day.', 400);
    if (!this.rulesChecked) {
      const problems = validateRules();
      if (problems.length > 0) {
        console.error('rule tables invalid', problems.slice(0, 3).join('; '));
        throw new GameError('rules_invalid', 'The game rules failed validation, so play is paused.', 503);
      }
      this.rulesChecked = true;
    }
    const key = this.k.ch(dayId);
    const raw = await this.store.get(key);
    if (raw) return this.parseChallenge(raw);
    const eng = this.eng();
    const flight = `${key}:v${eng.version}`;
    let job = inflight.get(flight);
    if (!job) {
      job = Promise.resolve().then(() => {
        const memo = `${dayId}:v${eng.version}`;
        const hit = generated.get(memo);
        if (hit) return hit;
        const fresh = generateChallenge(dayId, eng.version, { registry: eng.registry, fingerprint: eng.fingerprint });
        generated.set(memo, fresh);
        return fresh;
      });
      inflight.set(flight, job);
      // the cleanup promise must not surface the job's rejection as an unhandled rejection
      void job.finally(() => inflight.delete(flight)).catch(() => undefined);
    }
    let ch: Challenge;
    try {
      ch = await job;
    } catch (e) {
      if (e instanceof EngineVersionError) throw new GameError(e.code, e.message, 503);
      throw e;
    }
    await this.store.set(key, JSON.stringify(ch), { nx: true });
    const stored = await this.store.get(key); // everyone must see the stored copy
    return stored ? this.parseChallenge(stored) : ch;
  }

  /** The challenge, but only if this build can replay it under compatible rules. */
  private async playableChallenge(dayId: string): Promise<Challenge> {
    const ch = await this.getChallenge(dayId);
    const eng = this.eng();
    const s = engineSupport(ch.version, eng.registry, eng.fingerprint);
    if (!s.ok) throw new GameError(s.code, s.message, s.code === 'rules_invalid' ? 503 : 409);
    return ch;
  }

  /** Replays stored moves; any failure becomes a controlled error instead of an unhandled 500. */
  private safeReplay(ch: Challenge, moves: Move[]): State {
    try {
      return replay(ch, moves);
    } catch {
      throw new GameError('replay_failed', 'Your saved run could not be replayed under the current rules.', 409);
    }
  }

  /** Only the draft rounds the player has reached are revealed. */
  private publicChallenge(ch: Challenge, reveal: number): PublicChallenge {
    return { ...ch, drafts: ch.drafts.slice(0, Math.min(TOTAL_TURNS, reveal)) };
  }

  // ---------- runs ----------
  private parseMoves(h: Record<string, string>): Move[] {
    const moves: Move[] = [];
    for (let t = 1; t <= TOTAL_TURNS; t++) {
      const raw = h[`m${t}`];
      if (raw === undefined) {
        if (Object.keys(h).some((f) => /^m\d+$/.test(f) && Number(f.slice(1)) > t)) {
          throw new GameError('corrupt_run', 'Your saved run is inconsistent and cannot be read.', 409);
        }
        break;
      }
      let m: Partial<Stored>;
      try {
        m = JSON.parse(raw);
      } catch {
        throw new GameError('corrupt_run', 'Your saved run is damaged and cannot be read.', 409);
      }
      if (!isSpeciesId(m.s) || typeof m.c !== 'string') {
        throw new GameError('corrupt_run', 'Your saved run is damaged and cannot be read.', 409);
      }
      moves.push({ species: m.s, cell: m.c });
    }
    return moves;
  }

  /** A run records the rules version it started under; it may never be read under another one. */
  private checkRunVersion(h: Record<string, string>, ch: Challenge): void {
    if (h.v !== undefined && Number(h.v) !== ch.version) {
      throw new GameError('engine_changed', 'This run was started under different game rules and cannot be replayed safely.', 409);
    }
  }

  async getRun(id: Identity): Promise<RunView> {
    const nowMs = this.now();
    const dayId = dayIdFor(nowMs);
    const ch = await this.playableChallenge(dayId);
    if (!id) return this.view(ch, null, [], nowMs, null);
    const h = await this.store.hGetAll(this.k.run(dayId, id.uid));
    this.checkRunVersion(h, ch);
    const moves = this.parseMoves(h);
    const state = this.safeReplay(ch, moves);
    if (state.status !== 'playing') await this.finalise(ch, id, state);
    return this.view(ch, id, moves, nowMs, state);
  }

  async placeMove(id: Identity, body: unknown): Promise<RunView> {
    if (!id || !id.uid) throw new GameError('auth', 'Log in to Reddit to save your run.', 401);
    const b = (body ?? {}) as Record<string, unknown>;
    if (!Number.isInteger(b.turn) || typeof b.species !== 'string' || typeof b.cell !== 'string') {
      throw new GameError('bad_input', 'Malformed placement.', 400);
    }
    const turn = b.turn as number;
    if (turn < 1 || turn > TOTAL_TURNS) throw new GameError('bad_turn', 'Invalid turn.', 400);
    if (!isSpeciesId(b.species)) throw new GameError('bad_species', 'Unknown species.', 400);
    const move: Move = { species: b.species, cell: b.cell };

    const nowMs = this.now();
    const dayId = dayIdFor(nowMs);
    const ch = await this.playableChallenge(dayId);
    const runKey = this.k.run(dayId, id.uid);
    const runHash = await this.store.hGetAll(runKey);
    this.checkRunVersion(runHash, ch);
    const moves = this.parseMoves(runHash);

    if (turn <= moves.length) {
      const prev = moves[turn - 1] as Move;
      if (prev.species === move.species && prev.cell === move.cell) return this.getRun(id); // idempotent retry
      throw new GameError('turn_taken', 'You already placed an organism this turn.', 409);
    }
    if (turn !== moves.length + 1) throw new GameError('out_of_order', 'Turns must be played in order.', 409);

    const state = this.safeReplay(ch, moves);
    const v = validatePlacement(ch, state, move);
    if (!v.ok) throw new GameError(`invalid_${v.code}`, v.message, 422);

    // Pin the rules version this run is played under (first writer wins; later reads must match).
    await this.store.hSetNX(runKey, 'v', String(ch.version));
    const stored: Stored = { s: move.species, c: move.cell };
    const won = await this.store.hSetNX(runKey, `m${turn}`, JSON.stringify(stored));
    if (won === 0) {
      // A concurrent request wrote this turn first. Same move => success, different => conflict.
      const again = this.parseMoves(await this.store.hGetAll(runKey));
      const cur = again[turn - 1];
      if (cur && cur.species === move.species && cur.cell === move.cell) return this.getRun(id);
      throw new GameError('turn_taken', 'You already placed an organism this turn.', 409);
    }
    await this.store.hSet(runKey, { name: id.name });
    const next = applyPlacement(ch, state, move);
    if (next.status !== 'playing') await this.finalise(ch, id, next);
    return this.view(ch, id, [...moves, move], nowMs, next);
  }

  // ---------- finishing & leaderboard ----------
  private tieOf(uid: string, dayId: string): number {
    return hashString(`${uid}:${dayId}`) % 1000;
  }

  /** Idempotent: safe to call repeatedly and after a crash. */
  private async finalise(ch: Challenge, id: NonNullable<Identity>, state: State): Promise<void> {
    const r = resultOf(state);
    const detail: Detail = {
      name: id.name, phasesSurvived: r.phasesSurvived, finalHealth: r.finalHealth, biodiversity: r.biodiversity, links: r.links,
    };
    await this.store.hSet(this.k.lbd(ch.dayId), { [id.uid]: JSON.stringify(detail) });
    await this.store.zSet(this.k.lb(ch.dayId), id.uid, rankScore(r, this.tieOf(id.uid, ch.dayId)));
    await this.touchUser(ch.dayId, id.uid, r.phasesSurvived === 3);
  }

  private async touchUser(dayId: string, uid: string, won: boolean): Promise<void> {
    const uk = this.k.user(uid);
    const u = await this.store.hGetAll(uk);
    if (u.last === dayId) return;
    const streak = u.last === previousDayId(dayId) ? Number(u.streak ?? 0) + 1 : 1;
    await this.store.hSet(uk, {
      last: dayId,
      streak: String(streak),
      best: String(Math.max(Number(u.best ?? 0), streak)),
      played: String(Number(u.played ?? 0) + 1),
      wins: String(Number(u.wins ?? 0) + (won ? 1 : 0)),
    });
  }

  async leaderboard(id: Identity): Promise<LeaderboardView> {
    const dayId = dayIdFor(this.now());
    const [top, total, details] = await Promise.all([
      this.store.zTop(this.k.lb(dayId), 25),
      this.store.zCard(this.k.lb(dayId)),
      this.store.hGetAll(this.k.lbd(dayId)),
    ]);
    const row = (uid: string, rank: number): LeaderRow | null => {
      const raw = details[uid];
      if (!raw) return null;
      let d: Detail;
      try {
        d = JSON.parse(raw) as Detail;
      } catch {
        return null; // corrupt detail record: skip the row instead of failing the whole board
      }
      if (typeof d !== 'object' || d === null) return null;
      return { rank, name: d.name, phasesSurvived: d.phasesSurvived, finalHealth: d.finalHealth, biodiversity: d.biodiversity, links: d.links, mine: id?.uid === uid };
    };
    const rows = top.map((t, i) => row(t.member, i + 1)).filter((r): r is LeaderRow => r !== null);
    let me: LeaderRow | null = rows.find((r) => r.mine) ?? null;
    if (!me && id) {
      const asc = await this.store.zRank(this.k.lb(dayId), id.uid);
      if (asc !== undefined) me = row(id.uid, total - asc);
    }
    return { dayId, total, rows, me };
  }

  // ---------- view ----------
  private async view(ch: Challenge, id: Identity, moves: Move[], nowMs: number, state: State | null): Promise<RunView> {
    const s = state ?? newGame(ch);
    const done = s.status !== 'playing';
    let rank: RunView['rank'] = null;
    let stats: UserStats = { streak: 0, best: 0, played: 0, wins: 0 };
    if (id) {
      const u = await this.store.hGetAll(this.k.user(id.uid));
      const live = u.last === ch.dayId || u.last === previousDayId(ch.dayId);
      stats = { streak: live ? Number(u.streak ?? 0) : 0, best: Number(u.best ?? 0), played: Number(u.played ?? 0), wins: Number(u.wins ?? 0) };
      if (done) {
        const [asc, total] = await Promise.all([this.store.zRank(this.k.lb(ch.dayId), id.uid), this.store.zCard(this.k.lb(ch.dayId))]);
        if (asc !== undefined) rank = { position: total - asc, total };
      }
    }
    // Logged-out visitors see round 1 only (a guided first placement); everyone else sees rounds up to the current turn.
    const reveal = done ? TOTAL_TURNS : id ? moves.length + 1 : 1;
    return {
      dayId: ch.dayId,
      engineVersion: ch.version,
      signedIn: id !== null,
      name: id?.name ?? null,
      challenge: this.publicChallenge(ch, reveal),
      moves,
      status: s.status,
      result: done ? resultOf(s) : null,
      objectives: done ? ch.objectives.map((o) => objectiveDone(o, ch, s)) : [],
      rank,
      stats,
      serverNow: nowMs,
      rolloverInMs: dayStartMs(ch.dayId) + DAY_MS - nowMs,
    };
  }
}
