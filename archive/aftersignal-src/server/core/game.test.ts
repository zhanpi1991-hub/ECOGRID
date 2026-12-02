import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameService, GameError, dayIdFor, type Identity } from './game.ts';
import { MemoryStore } from './memoryStore.ts';
import { MAX_STRIKES, DOSSIER_SIZE, LEAK_EVERY_HOURS } from '../../shared/api.ts';
import { EDGE_POINTS, SOURCE_POINTS, NODE_COUNT } from '../../shared/puzzle.ts';

const T0 = Date.parse('2026-12-02T00:00:00Z');

function setup(start = T0) {
  const store = new MemoryStore();
  const clock = { t: start };
  const game = new GameService({ store, now: () => clock.t });
  return { store, clock, game };
}
const user = (n: number): Identity => ({ uid: `t2_u${n}`, name: `user${n}` });

async function truth(game: GameService, clock: { t: number }) {
  const p = await game.getPuzzle(dayIdFor(clock.t));
  assert.ok(p);
  return p;
}
async function nonEdge(game: GameService, clock: { t: number }, skip = 0): Promise<[number, number]> {
  const p = await truth(game, clock);
  const edgeSet = new Set(p.edges.map(([a, b]) => `${a}-${b}`));
  const out: [number, number][] = [];
  for (let a = 0; a < NODE_COUNT; a++)
    for (let b = a + 1; b < NODE_COUNT; b++) if (!edgeSet.has(`${a}-${b}`)) out.push([a, b]);
  return out[skip] as [number, number];
}
const edge = (p: { edges: [number, number][] }, i: number) => p.edges[i] as [number, number];

// ---------- gameplay ----------
test('first-time player gets a dossier and no hidden data', async () => {
  const { game } = setup();
  const s = await game.getState(user(1));
  assert.equal(s.dayId, '2026-12-02');
  assert.equal(s.me.dossier.length, DOSSIER_SIZE);
  assert.ok(s.publicClues.length >= 1);
  assert.equal(s.board.length, 0);
  assert.equal(s.reveal, null);
  assert.equal(s.me.strikes, 0);
  assert.equal(s.me.streak, 0);
  const json = JSON.stringify(s);
  for (const secret of ['"mask"', 'solutionPath', '"roles"']) assert.ok(!json.includes(secret), secret);
});

test('correct deduction verifies, scores and lands on the shared board', async () => {
  const { game, clock } = setup();
  const p = await truth(game, clock);
  const [a, b] = edge(p, 0);
  const r = await game.claimLink(user(1), a, b);
  assert.equal(r.result, 'verified');
  assert.equal(r.state.board.length, 1);
  assert.equal(r.state.me.points, EDGE_POINTS);
  assert.equal(r.state.me.edgesFound, 1);
  assert.equal(r.state.me.streak, 1);
  assert.equal(r.state.community.verifiedEdges, 1);
  const r2 = await game.claimLink(user(2), b, a); // reversed order, already known
  assert.equal(r2.result, 'known');
  assert.equal(r2.state.me.points, 0);
});

test('incorrect deduction costs a strike; three strikes lock claims', async () => {
  const { game, clock } = setup();
  for (let i = 0; i < MAX_STRIKES; i++) {
    const [a, b] = await nonEdge(game, clock, i);
    const r = await game.claimLink(user(1), a, b);
    assert.equal(r.result, 'miss');
    assert.equal(r.state.me.strikes, i + 1);
  }
  const p = await truth(game, clock);
  const [a, b] = edge(p, 0);
  const locked = await game.claimLink(user(1), a, b);
  assert.equal(locked.result, 'locked');
  assert.equal(locked.state.board.length, 0);
  assert.equal((await game.claimLink(user(2), a, b)).result, 'verified');
});

test('repeated submission is idempotent and never double-charges', async () => {
  const { game, clock } = setup();
  const [a, b] = await nonEdge(game, clock);
  assert.equal((await game.claimLink(user(1), a, b)).result, 'miss');
  const again = await game.claimLink(user(1), b, a);
  assert.equal(again.result, 'repeat');
  assert.equal(again.state.me.strikes, 1);
  const p = await truth(game, clock);
  const [x, y] = edge(p, 0);
  await game.claimLink(user(1), x, y);
  const dup = await game.claimLink(user(1), x, y);
  assert.ok(dup.result === 'known' || dup.result === 'repeat');
  assert.equal(dup.state.me.points, EDGE_POINTS);
});

test('invalid submissions are rejected and cost nothing', async () => {
  const { game } = setup();
  const bad: [unknown, unknown][] = [[0, 0], [-1, 2], [0, 99], [1.5, 2], ['1', 2], [null, undefined], [NaN, 1], [Infinity, 1]];
  for (const [a, b] of bad) {
    await assert.rejects(
      () => game.claimLink(user(1), a, b),
      (e: unknown) => e instanceof GameError && e.code === 'bad_input',
    );
  }
  await assert.rejects(() => game.claimSource(user(1), 99), GameError);
  await assert.rejects(() => game.claimSource(user(1), 'x'), GameError);
  const s = await game.getState(user(1));
  assert.equal(s.me.strikes, 0);
});

test('naming the Source: correct once, wrong costs a strike, shared with all', async () => {
  const { game, clock } = setup();
  const p = await truth(game, clock);
  const wrong = (p.source + 1) % NODE_COUNT;
  assert.equal((await game.claimSource(user(1), wrong)).result, 'miss');
  const ok = await game.claimSource(user(1), p.source);
  assert.equal(ok.result, 'verified');
  assert.equal(ok.state.me.points, SOURCE_POINTS);
  assert.equal(ok.state.sourceKnown?.node, p.source);
  assert.equal((await game.claimSource(user(1), p.source)).result, 'known');
  const other = await game.getState(user(2));
  assert.equal(other.sourceKnown?.by, 'user1');
  assert.equal(other.me.points, 0);
  assert.equal((await game.claimSource(user(2), p.source)).result, 'verified');
});

test('completed daily challenge triggers the reveal with contributors', async () => {
  const { game, clock } = setup();
  const p = await truth(game, clock);
  let last;
  for (let i = 0; i < p.edges.length; i++) {
    const [a, b] = edge(p, i);
    last = await game.claimLink(user(1 + (i % 3)), a, b);
    assert.equal(last.result, 'verified');
    if (i < p.edges.length - 1) assert.equal(last.state.reveal, null);
  }
  assert.ok(last);
  assert.equal(last.state.complete, true);
  assert.equal(last.state.community.progressPct, 100);
  assert.ok(last.state.reveal);
  assert.equal(last.state.reveal.edges.length, p.edges.length);
  assert.equal(last.state.reveal.contributors.length, 3);
  assert.ok(last.state.community.milestones.find((m) => m.id === 'full')?.reached);
});

// ---------- identity / security ----------
test('unauthenticated users can read but not write', async () => {
  const { game } = setup();
  const s = await game.getState(null);
  assert.equal(s.me.signedIn, false);
  assert.equal(s.me.dossier.length, 0);
  await assert.rejects(() => game.claimLink(null, 0, 1), (e: unknown) => e instanceof GameError && e.status === 401);
  await assert.rejects(
    () => game.claimSource({ uid: '', name: 'x' }, 0),
    (e: unknown) => e instanceof GameError && e.status === 401,
  );
});

test('a viewer never receives other players dossier clues', async () => {
  const { game } = setup();
  const a = await game.getState(user(1));
  const b = await game.getState(user(2));
  const aIds = new Set(a.me.dossier.map((c) => c.id));
  assert.ok(b.me.dossier.every((c) => !aIds.has(c.id)), 'first two players hold disjoint clues');
  const anon = await game.getState(null);
  assert.deepEqual(anon.me.dossier, []);
});

// ---------- multiplayer ----------
test('concurrent submissions of the same link: exactly one is credited', async () => {
  const { game, clock, store } = setup();
  store.yieldEvery = true;
  const p = await truth(game, clock);
  const [a, b] = edge(p, 2);
  const results = await Promise.all(Array.from({ length: 25 }, (_, i) => game.claimLink(user(i), a, b)));
  assert.equal(results.filter((r) => r.result === 'verified').length, 1);
  assert.equal(results.filter((r) => r.result === 'known').length, 24);
  const s = await game.getState(user(0));
  assert.equal(s.board.length, 1);
  assert.equal(s.leaderboard.reduce((n, r) => n + r.points, 0), EDGE_POINTS);
});

test('concurrent same-player double submit does not double charge or double credit', async () => {
  const { game, clock, store } = setup();
  store.yieldEvery = true;
  const [a, b] = await nonEdge(game, clock);
  const miss = await Promise.all(Array.from({ length: 6 }, () => game.claimLink(user(1), a, b)));
  assert.equal(miss.filter((r) => r.result === 'miss').length, 1);
  const p = await truth(game, clock);
  const [x, y] = edge(p, 0);
  const hit = await Promise.all(Array.from({ length: 6 }, () => game.claimLink(user(1), x, y)));
  assert.equal(hit.filter((r) => r.result === 'verified').length, 1);
  const s = await game.getState(user(1));
  assert.equal(s.me.points, EDGE_POINTS);
  assert.equal(s.me.strikes, 1);
});

test('many simultaneous players: shared progress stays consistent', async () => {
  const { game, clock, store } = setup();
  store.yieldEvery = true;
  const p = await truth(game, clock);
  await Promise.all(Array.from({ length: 40 }, (_, i) => game.getState(user(i))));
  await Promise.all(
    Array.from({ length: 40 }, (_, i) => {
      const [a, b] = edge(p, i % p.edges.length);
      return game.claimLink(user(i), a, b);
    }),
  );
  const s = await game.getState(user(0));
  assert.equal(s.community.players, 40);
  assert.equal(s.community.verifiedEdges, p.edges.length);
  assert.equal(s.board.length, p.edges.length);
  assert.equal(s.complete, true);
  assert.equal(s.leaderboard.length, 5);
});

test('every classified clue is held by someone once enough players join', async () => {
  const { game, clock } = setup();
  const p = await truth(game, clock);
  const poolSize = p.roles.filter((r) => r === 'dossier').length;
  const seen = new Set<number>();
  for (let i = 0; i < 40; i++) {
    const s = await game.getState(user(i));
    assert.equal(s.me.dossier.length, DOSSIER_SIZE);
    assert.equal(new Set(s.me.dossier.map((c) => c.id)).size, DOSSIER_SIZE);
    s.me.dossier.forEach((c) => seen.add(c.id));
  }
  assert.equal(seen.size, poolSize);
});

test('interrupted request: a lost response can be retried safely', async () => {
  const { game, clock } = setup();
  const p = await truth(game, clock);
  const [a, b] = edge(p, 1);
  await game.claimLink(user(1), a, b); // response lost
  const retry = await game.claimLink(user(1), a, b);
  assert.ok(retry.result === 'known' || retry.result === 'repeat');
  assert.equal(retry.state.me.points, EDGE_POINTS);
  assert.equal(retry.state.board.length, 1);
});

test('join tickets are unique under concurrency', async () => {
  const { game, store } = setup();
  store.yieldEvery = true;
  await Promise.all(Array.from({ length: 30 }, (_, i) => game.getState(user(i))));
  const tickets: number[] = [];
  for (const [key, h] of store.hashes) if (key.startsWith('as:pl:2026-12-02:')) tickets.push(Number(h.get('join')));
  assert.equal(tickets.length, 30);
  assert.equal(new Set(tickets).size, 30);
});

// ---------- daily system ----------
test('daily rollover at 00:00 UTC swaps puzzle, resets daily state, keeps streak', async () => {
  const { game, clock } = setup(Date.parse('2026-12-02T23:59:58Z'));
  const p1 = await truth(game, clock);
  const [a, b] = edge(p1, 0);
  assert.equal((await game.claimLink(user(1), a, b)).result, 'verified');
  clock.t = Date.parse('2026-12-03T00:00:01Z');
  const s = await game.getState(user(1));
  assert.equal(s.dayId, '2026-12-03');
  assert.equal(s.board.length, 0);
  assert.equal(s.me.points, 0);
  assert.equal(s.me.streak, 1);
  assert.ok(s.yesterday && s.yesterday.dayId === '2026-12-02' && s.yesterday.found === 1);
  const p2 = await truth(game, clock);
  assert.notEqual(p2.dayId, p1.dayId);
  const [c, d] = edge(p2, 0);
  const r = await game.claimLink(user(1), c, d);
  assert.equal(r.state.me.streak, 2);
  assert.equal(r.state.me.bestStreak, 2);
  assert.equal(r.state.me.daysPlayed, 2);
});

test('streak resets after a missed day and advances once per day', async () => {
  const { game, clock } = setup();
  const p = await truth(game, clock);
  await game.claimLink(user(1), ...edge(p, 0));
  const r = await game.claimLink(user(1), ...edge(p, 1));
  assert.equal(r.state.me.streak, 1);
  clock.t = Date.parse('2026-12-04T10:00:00Z'); // skipped Dec 3
  const s = await game.getState(user(1));
  assert.equal(s.me.streak, 0);
  const p3 = await truth(game, clock);
  const r2 = await game.claimLink(user(1), ...edge(p3, 0));
  assert.equal(r2.state.me.streak, 1);
  assert.equal(r2.state.me.bestStreak, 1);
});

test('timezone policy: the day id is UTC regardless of offset', () => {
  assert.equal(dayIdFor(Date.parse('2026-12-02T23:59:59.999Z')), '2026-12-02');
  assert.equal(dayIdFor(Date.parse('2026-12-03T00:00:00.000Z')), '2026-12-03');
  assert.equal(dayIdFor(Date.parse('2026-12-02T18:00:00-08:00')), '2026-12-03');
});

test('reproducibility: two server instances derive the identical puzzle', async () => {
  const a = setup();
  const b = setup();
  assert.equal(
    JSON.stringify(await a.game.getPuzzle('2026-12-09')),
    JSON.stringify(await b.game.getPuzzle('2026-12-09')),
  );
});

test('missing puzzle content is reported, not invented', async () => {
  const { game } = setup();
  assert.equal(await game.getPuzzle('2026-01-01', false), null);
  const s = await game.getState(user(1));
  assert.equal(s.yesterday, null);
});

test('signal decay leaks unattributed clues and never fakes participation', async () => {
  const { game, clock } = setup();
  const s0 = await game.getState(user(1));
  assert.equal(s0.leakedClues.length, 0);
  assert.ok(s0.nextLeakInMs && s0.nextLeakInMs > 0);
  clock.t = T0 + LEAK_EVERY_HOURS * 3_600_000 * 2 + 1000;
  const s2 = await game.getState(user(1));
  assert.equal(s2.leakedClues.length, 2);
  assert.equal(s2.community.verifiedEdges, 0);
  assert.equal(s2.community.players, 1);
  const publicIds = new Set(s2.publicClues.map((c) => c.id));
  assert.ok(s2.leakedClues.every((c) => !publicIds.has(c.id)));
});

test('empty community state is honest', async () => {
  const { game } = setup();
  const s = await game.getState(null);
  assert.equal(s.community.players, 0);
  assert.equal(s.community.progressPct, 0);
  assert.deepEqual(s.leaderboard, []);
  assert.equal(s.community.milestones.filter((m) => m.reached).length, 0);
});

// ---------- audit additions ----------
test('buying a clue trades one strike for one extra classified clue, capped so you keep a life', async () => {
  const { game } = setup();
  const s0 = await game.getState(user(1));
  assert.equal(s0.me.canBuyClue, true);
  const r1 = await game.buyClue(user(1));
  assert.equal(r1.result, 'bought');
  assert.equal(r1.state.me.dossier.length, DOSSIER_SIZE + 1);
  assert.equal(r1.state.me.strikes, 1);
  const r2 = await game.buyClue(user(1));
  assert.equal(r2.result, 'bought');
  assert.equal(r2.state.me.strikes, 2);
  const r3 = await game.buyClue(user(1));
  assert.equal(r3.result, 'denied', 'cannot spend the last strike on intel');
  assert.equal(r3.state.me.strikes, 2);
  await assert.rejects(() => game.buyClue(null), (e: unknown) => e instanceof GameError && e.status === 401);
});

test('crash safety: an edge recorded but never credited is repaired by the retry, exactly once', async () => {
  const { game, clock, store } = setup();
  const p = await truth(game, clock);
  const [a, b] = edge(p, 0);
  await game.getState(user(1));
  // simulate: board write succeeded, then the server died before crediting
  store.hashes.set('as:edges:2026-12-02', new Map([[`${a}-${b}`, JSON.stringify({ u: 't2_u1', n: 'user1', t: T0 })]]));
  const retry = await game.claimLink(user(1), a, b);
  assert.equal(retry.result, 'verified');
  assert.equal(retry.state.me.points, EDGE_POINTS);
  const again = await game.claimLink(user(1), a, b);
  assert.equal(again.result, 'known');
  assert.equal(again.state.me.points, EDGE_POINTS, 'no double credit');
  const other = await game.claimLink(user(2), a, b);
  assert.equal(other.result, 'known');
  assert.equal(other.state.me.points, 0, 'a different player cannot claim the credit');
});

test('concurrent retries of the same correct claim credit once', async () => {
  const { game, clock, store } = setup();
  store.yieldEvery = true;
  const p = await truth(game, clock);
  const [a, b] = edge(p, 3);
  const rs = await Promise.all(Array.from({ length: 8 }, () => game.claimLink(user(1), a, b)));
  assert.equal(rs.filter((r) => r.result === 'verified').length, 1);
  assert.equal((await game.getState(user(1))).me.points, EDGE_POINTS);
});

test('badges, first contact and closer come from the server record', async () => {
  const { game, clock } = setup();
  const p = await truth(game, clock);
  for (let i = 0; i < p.edges.length; i++) {
    clock.t += 1000;
    await game.claimLink(user(i === 0 ? 1 : 2), ...edge(p, i));
  }
  const s1 = await game.getState(user(1));
  assert.ok(s1.me.badges.includes('first-contact'));
  assert.ok(!s1.me.badges.includes('closer'));
  const s2 = await game.getState(user(2));
  assert.ok(s2.me.badges.includes('closer'));
  assert.ok(s2.me.badges.includes('sharp'));
  assert.equal(s2.reveal?.closedBy, 'user2');
  assert.equal(s2.firstBy, 'user1');
  assert.equal(s2.reveal?.timeline.length, p.edges.length);
  assert.ok(s2.theme.title.length > 3);
});

test('selftest prefix isolates keys from live state', async () => {
  const store = new MemoryStore();
  const g = new GameService({ store, now: () => T0, prefix: 'selftest9' });
  await g.getState(user(1));
  assert.ok([...store.strings.keys(), ...store.hashes.keys()].every((k) => k.startsWith('selftest9:')));
});
