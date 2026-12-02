import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EcoService, dayIdFor, type Identity } from '../core/ecogrid.ts';
import { MemoryStore } from '../core/memoryStore.ts';
import { GameError } from '../core/store.ts';
import { beamSearch, greedyPolicy, legalMoves, playOut } from '../../shared/engine/bots.ts';
import { generateChallenge } from '../../shared/engine/daily.ts';
import { seededRng } from '../../shared/engine/rng.ts';
import { applyPlacement, newGame, replay, resultOf } from '../../shared/engine/sim.ts';
import { CELL_IDS } from '../../shared/engine/hex.ts';
import type { Move } from '../../shared/engine/types.ts';

const T0 = Date.parse('2026-12-02T10:00:00Z');
const user = (n: number): Identity => ({ uid: `t2_u${n}`, name: `user${n}` });

function setup(start = T0) {
  const store = new MemoryStore();
  const clock = { t: start };
  const svc = new EcoService({ store, now: () => clock.t });
  return { store, clock, svc };
}
const today = (clock: { t: number }) => generateChallenge(dayIdFor(clock.t));

async function playAll(svc: EcoService, id: Identity, moves: Move[]) {
  let v = await svc.getRun(id);
  for (let i = 0; i < moves.length; i++) {
    v = await svc.placeMove(id, { turn: i + 1, species: moves[i]!.species, cell: moves[i]!.cell });
  }
  return v;
}

// ---------- loading & daily ----------
test('everyone gets the same challenge; refresh does not change it; future drafts stay hidden', async () => {
  const { svc } = setup();
  const a = await svc.getRun(user(1));
  const b = await svc.getRun(user(2));
  const again = await svc.getRun(user(1));
  assert.deepEqual(a.challenge.terrain, b.challenge.terrain);
  assert.deepEqual(a.challenge.drafts, b.challenge.drafts);
  assert.deepEqual(a.challenge, again.challenge);
  assert.equal(a.challenge.drafts.length, 1, 'only round 1 is revealed at the start');
  assert.equal(a.dayId, '2026-12-02');
  assert.equal(a.status, 'playing');
});

test('logged-out visitors can read round 1 but cannot save or see later rounds', async () => {
  const { svc } = setup();
  const v = await svc.getRun(null);
  assert.equal(v.signedIn, false);
  assert.equal(v.challenge.drafts.length, 1);
  await assert.rejects(() => svc.placeMove(null, { turn: 1, species: 'sunberry', cell: '0,0' }), (e: unknown) => e instanceof GameError && e.status === 401);
});

// ---------- progress & persistence ----------
test('progress survives refresh: moves persist and the next round is revealed', async () => {
  const { svc, clock } = setup();
  const ch = await today(clock);
  const m = legalMoves(ch, newGame(ch))[0]!;
  const v1 = await svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell });
  assert.equal(v1.moves.length, 1);
  assert.equal(v1.challenge.drafts.length, 2);
  const reload = await svc.getRun(user(1));
  assert.deepEqual(reload.moves, [m]);
  assert.equal(reload.challenge.drafts.length, 2);
});

test('a full winning run is saved, ranked, and appears on the leaderboard with real data only', async () => {
  const { svc, clock } = setup();
  const ch = await today(clock);
  const best = beamSearch(ch, 24);
  assert.equal(best.state.status, 'complete');
  const v = await playAll(svc, user(1), best.moves);
  assert.equal(v.status, 'complete');
  assert.equal(v.result?.phasesSurvived, 3);
  assert.equal(v.challenge.drafts.length, 8, 'everything is revealed once the run ends');
  assert.equal(v.rank?.position, 1);
  assert.equal(v.stats.played, 1);
  assert.equal(v.stats.wins, 1);
  assert.equal(v.stats.streak, 1);
  const lb = await svc.leaderboard(user(1));
  assert.equal(lb.total, 1);
  assert.equal(lb.rows.length, 1);
  assert.equal(lb.rows[0]!.name, 'user1');
  assert.equal(lb.rows[0]!.phasesSurvived, 3);
  assert.equal(lb.rows[0]!.mine, true);
  assert.deepEqual((await svc.leaderboard(user(2))).me, null, 'a player who has not finished has no entry');
});

test('leaderboard starts empty (no fabricated data) and ranks survival depth above health', async () => {
  const { svc, clock } = setup();
  assert.deepEqual((await svc.leaderboard(null)).rows, []);
  const ch = await today(clock);
  const winner = beamSearch(ch, 24);
  await playAll(svc, user(1), winner.moves);
  // a different player who collapses early
  let s = newGame(ch);
  const moves: Move[] = [];
  const rng = seededRng('collapse');
  while (s.status === 'playing') {
    const legal = legalMoves(ch, s);
    const m = legal[Math.floor(rng() * legal.length)]!;
    moves.push(m);
    s = applyPlacement(ch, s, m);
  }
  await playAll(svc, user(2), moves);
  const lb = await svc.leaderboard(user(2));
  assert.equal(lb.total, 2);
  assert.equal(lb.rows[0]!.name, 'user1');
  assert.ok(lb.rows[0]!.phasesSurvived >= lb.rows[1]!.phasesSurvived);
  assert.equal(lb.me?.name, 'user2');
  assert.equal(lb.me?.rank, 2);
});

test('collapsed runs end early, are final, and still rank', async () => {
  const { svc, clock } = setup();
  const ch = await today(clock);
  let s = newGame(ch);
  const moves: Move[] = [];
  const rng = seededRng('collapse2');
  while (s.status === 'playing') {
    const legal = legalMoves(ch, s);
    const m = legal[Math.floor(rng() * legal.length)]!;
    moves.push(m);
    s = applyPlacement(ch, s, m);
  }
  assert.equal(s.status, 'collapsed');
  const v = await playAll(svc, user(3), moves);
  assert.equal(v.status, 'collapsed');
  assert.ok(v.result && v.result.phasesSurvived < 3);
  await assert.rejects(() => svc.placeMove(user(3), { turn: moves.length + 1, species: 'sunberry', cell: '0,0' }));
  assert.equal((await svc.leaderboard(null)).total, 1);
});

// ---------- security ----------
test('forged or malformed submissions are rejected and never stored', async () => {
  const { svc, clock } = setup();
  const ch = await today(clock);
  const offered = ch.drafts[0]!;
  const bad: [unknown, string][] = [
    [null, 'bad_input'],
    [{}, 'bad_input'],
    [{ turn: '1', species: offered[0], cell: '0,0' }, 'bad_input'],
    [{ turn: 1.5, species: offered[0], cell: '0,0' }, 'bad_input'],
    [{ turn: 0, species: offered[0], cell: '0,0' }, 'bad_turn'],
    [{ turn: 9, species: offered[0], cell: '0,0' }, 'bad_turn'],
    [{ turn: 1, species: 'dragon', cell: '0,0' }, 'bad_species'],
    [{ turn: 1, species: offered[0], cell: '7,7' }, 'invalid_bad_cell'],
    [{ turn: 1, species: offered[0], cell: 12 }, 'bad_input'],
    [{ turn: 2, species: offered[0], cell: '0,0' }, 'out_of_order'],
  ];
  for (const [body, code] of bad) {
    await assert.rejects(() => svc.placeMove(user(1), body), (e: unknown) => e instanceof GameError && e.code === code, `${JSON.stringify(body)} => ${code}`);
  }
  const notOffered = (['moonflower', 'sunberry', 'silvergrass', 'oak', 'glowwing', 'dewbee', 'mossrabbit', 'ferndeer', 'emberfox', 'moonowl', 'glowcap', 'rootkeeper'] as const).find((s) => !offered.includes(s))!;
  await assert.rejects(() => svc.placeMove(user(1), { turn: 1, species: notOffered, cell: '0,0' }), (e: unknown) => e instanceof GameError && e.code === 'invalid_not_offered');
  const ok = legalMoves(ch, newGame(ch))[0]!;
  const v = await svc.placeMove(user(1), { turn: 1, species: ok.species, cell: ok.cell });
  assert.equal(v.moves.length, 1, 'rejected submissions left no trace');
  await assert.rejects(() => svc.placeMove(user(1), { turn: 1, species: ok.species, cell: CELL_IDS.find((c) => c !== ok.cell)! }), (e: unknown) => e instanceof GameError && e.code === 'turn_taken');
});

test('clients cannot submit scores, results or seeds: extra fields are ignored', async () => {
  const { svc, clock } = setup();
  const ch = await today(clock);
  const m = legalMoves(ch, newGame(ch))[0]!;
  const v = await svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell, score: 9999, phasesSurvived: 3, result: { finalHealth: 100 }, dayId: '2099-01-01', seed: 'x' });
  assert.equal(v.dayId, '2026-12-02');
  assert.equal(v.result, null);
  assert.equal((await svc.leaderboard(null)).total, 0);
});

test('a player cannot see or alter another player’s run', async () => {
  const { svc, clock } = setup();
  const ch = await today(clock);
  const m = legalMoves(ch, newGame(ch))[0]!;
  await svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell });
  const other = await svc.getRun(user(2));
  assert.deepEqual(other.moves, []);
  assert.equal(other.challenge.drafts.length, 1);
  // user 2 playing the same hex is independent
  const v2 = await svc.placeMove(user(2), { turn: 1, species: m.species, cell: m.cell });
  assert.equal(v2.moves.length, 1);
  assert.equal(v2.name, 'user2');
});

test('state is validated against the server-replayed state: unaffordable and illegal moves fail', async () => {
  const { svc, clock } = setup();
  const ch = await today(clock);
  const first = legalMoves(ch, newGame(ch))[0]!;
  await svc.placeMove(user(1), { turn: 1, species: first.species, cell: first.cell });
  await assert.rejects(() => svc.placeMove(user(1), { turn: 2, species: ch.drafts[1]![0], cell: first.cell }), (e: unknown) => e instanceof GameError && e.code === 'invalid_occupied');
});

// ---------- concurrency & retry ----------
test('concurrent identical submissions are idempotent; exactly one move is stored', async () => {
  const { svc, clock, store } = setup();
  store.yieldEvery = true;
  const ch = await today(clock);
  const m = legalMoves(ch, newGame(ch))[0]!;
  const rs = await Promise.allSettled(Array.from({ length: 12 }, () => svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell })));
  assert.ok(rs.every((r) => r.status === 'fulfilled'), 'identical retries all succeed');
  assert.equal((await svc.getRun(user(1))).moves.length, 1);
});

test('concurrent DIFFERENT submissions for one turn: exactly one wins, the rest conflict', async () => {
  const { svc, clock, store } = setup();
  store.yieldEvery = true;
  const ch = await today(clock);
  const moves = legalMoves(ch, newGame(ch)).slice(0, 10);
  const rs = await Promise.allSettled(moves.map((m) => svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell })));
  assert.equal(rs.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(rs.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason instanceof GameError));
  assert.equal((await svc.getRun(user(1))).moves.length, 1);
});

test('many players finishing at once never corrupt the leaderboard', async () => {
  const { svc, clock, store } = setup();
  store.yieldEvery = true;
  const ch = await today(clock);
  const runs = Array.from({ length: 12 }, (_, i) => playOut(ch, greedyPolicy, seededRng(`many:${i}`)));
  await Promise.all(runs.map((r, i) => playAll(svc, user(i), r.moves)));
  const lb = await svc.leaderboard(user(0));
  assert.equal(lb.total, 12);
  assert.equal(new Set(lb.rows.map((r) => r.name)).size, lb.rows.length, 'no duplicate entries');
  for (let i = 1; i < lb.rows.length; i++) {
    const a = lb.rows[i - 1]!, b = lb.rows[i]!;
    assert.ok(a.phasesSurvived > b.phasesSurvived || (a.phasesSurvived === b.phasesSurvived && a.finalHealth >= b.finalHealth));
  }
});

test('finalising twice (crash recovery) does not duplicate entries, stats or streaks', async () => {
  const { svc, clock } = setup();
  const ch = await today(clock);
  const best = beamSearch(ch, 24);
  await playAll(svc, user(1), best.moves);
  for (let i = 0; i < 4; i++) await svc.getRun(user(1)); // each read re-finalises idempotently
  const lb = await svc.leaderboard(user(1));
  assert.equal(lb.total, 1);
  const v = await svc.getRun(user(1));
  assert.equal(v.stats.played, 1);
  assert.equal(v.stats.streak, 1);
});

test('crash recovery: a finished run whose leaderboard write was lost is repaired on read', async () => {
  const { svc, clock, store } = setup();
  const ch = await today(clock);
  await playAll(svc, user(1), beamSearch(ch, 24).moves);
  store.zsets.clear();
  store.hashes.delete('eg:lbd:2026-12-02');
  assert.equal((await svc.leaderboard(null)).total, 0);
  await svc.getRun(user(1));
  assert.equal((await svc.leaderboard(null)).total, 1);
});

// ---------- daily rollover ----------
test('daily rollover: new challenge and empty run at 00:00 UTC; streak continues, yesterday stays', async () => {
  const { svc, clock } = setup(Date.parse('2026-12-02T23:59:50Z'));
  const ch1 = await today(clock);
  await playAll(svc, user(1), beamSearch(ch1, 24).moves);
  clock.t = Date.parse('2026-12-03T00:00:05Z');
  const v = await svc.getRun(user(1));
  assert.equal(v.dayId, '2026-12-03');
  assert.deepEqual(v.moves, []);
  assert.equal(v.stats.streak, 1);
  assert.equal((await svc.leaderboard(null)).total, 0, 'today starts with an empty board');
  const ch2 = await today(clock);
  await playAll(svc, user(1), beamSearch(ch2, 24).moves);
  assert.equal((await svc.getRun(user(1))).stats.streak, 2);
  clock.t = Date.parse('2026-12-02T12:00:00Z'); // the server clock is the only clock
  assert.equal((await svc.getRun(user(1))).dayId, '2026-12-02');
});

test('invalid day ids are rejected and the daily reset is UTC', async () => {
  const { svc } = setup();
  await assert.rejects(() => svc.getChallenge('2026-99-99'), GameError);
  assert.equal(dayIdFor(Date.parse('2026-12-02T18:00:00-08:00')), '2026-12-03');
});

test('replaying the stored moves equals the shared engine result (no client/server drift)', async () => {
  const { svc, clock } = setup();
  const ch = await today(clock);
  const { moves, state } = playOut(ch, greedyPolicy, seededRng('drift'));
  const v = await playAll(svc, user(1), moves);
  assert.deepEqual(v.result, resultOf(replay(ch, moves)));
  assert.equal(v.status, state.status);
});
