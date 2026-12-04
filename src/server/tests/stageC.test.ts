// Stage C release-readiness regressions: restarts, unavailable storage, corrupt leaderboard data, isolation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EcoService, dayIdFor, type Identity } from '../core/ecogrid.ts';
import { MemoryStore } from '../core/memoryStore.ts';
import { GameError, type Store } from '../core/store.ts';
import { legalMoves } from '../../shared/engine/bots.ts';
import { generateChallenge } from '../../shared/engine/daily.ts';
import { applyPlacement, newGame } from '../../shared/engine/sim.ts';
import type { Move } from '../../shared/engine/types.ts';

const T0 = Date.parse('2026-12-02T10:00:00Z');
const user = (n: number): Identity => ({ uid: `t2_c${n}`, name: `c${n}` });

/** Plays the first legal placement each turn; returns the moves in order. */
async function firstLegal(count: number): Promise<Move[]> {
  const ch = await generateChallenge(dayIdFor(T0));
  let st = newGame(ch);
  const out: Move[] = [];
  for (let i = 0; i < count; i++) {
    const m = legalMoves(ch, st)[0]!;
    out.push(m);
    st = applyPlacement(ch, st, m);
  }
  return out;
}

async function play(svc: EcoService, id: Identity, moves: Move[]) {
  let v = await svc.getRun(id);
  for (let i = 0; i < moves.length; i++) v = await svc.placeMove(id, { turn: i + 1, species: moves[i]!.species, cell: moves[i]!.cell });
  return v;
}

/** Store that fails every call while `down` is set, to simulate Redis being unavailable. */
class FlakyStore implements Store {
  down = false;
  private inner: Store;
  constructor(inner: Store) {
    this.inner = inner;
  }
  private guard<T>(f: () => Promise<T>): Promise<T> {
    return this.down ? Promise.reject(new Error('redis unavailable')) : f();
  }
  get = (k: string) => this.guard(() => this.inner.get(k));
  set = (k: string, v: string, o?: { nx?: boolean }) => this.guard(() => this.inner.set(k, v, o));
  hGet = (k: string, f: string) => this.guard(() => this.inner.hGet(k, f));
  hGetAll = (k: string) => this.guard(() => this.inner.hGetAll(k));
  hSet = (k: string, f: Record<string, string>) => this.guard(() => this.inner.hSet(k, f));
  hSetNX = (k: string, f: string, v: string) => this.guard(() => this.inner.hSetNX(k, f, v));
  hIncrBy = (k: string, f: string, b: number) => this.guard(() => this.inner.hIncrBy(k, f, b));
  incrBy = (k: string, b: number) => this.guard(() => this.inner.incrBy(k, b));
  zSet = (k: string, m: string, s: number) => this.guard(() => this.inner.zSet(k, m, s));
  zTop = (k: string, n: number) => this.guard(() => this.inner.zTop(k, n));
  zCard = (k: string) => this.guard(() => this.inner.zCard(k));
  zRank = (k: string, m: string) => this.guard(() => this.inner.zRank(k, m));
}

test('server restart: a brand-new service on the same store restores an interrupted run exactly', async () => {
  const store = new MemoryStore();
  const moves = await firstLegal(2);
  const a = new EcoService({ store, now: () => T0 });
  const before = await play(a, user(1), moves);
  const b = new EcoService({ store, now: () => T0 + 60_000 }); // new process, empty caches
  const after = await b.getRun(user(1));
  assert.deepEqual(after.moves, before.moves);
  assert.equal(after.status, 'playing');
  const next = await firstLegal(3);
  const v = await b.placeMove(user(1), { turn: 3, species: next[2]!.species, cell: next[2]!.cell });
  assert.equal(v.moves.length, 3);
});

test('two players on the same day get the same world but fully independent runs', async () => {
  const store = new MemoryStore();
  const svc = new EcoService({ store, now: () => T0 });
  const moves = await firstLegal(2);
  await play(svc, user(1), moves);
  const other = await svc.getRun(user(2));
  assert.equal(other.moves.length, 0);
  assert.deepEqual((await svc.getRun(user(1))).challenge.terrain, other.challenge.terrain);
});

test('unavailable storage: reads fail without crashing, a failed write stores nothing, recovery works', async () => {
  const inner = new MemoryStore();
  const flaky = new FlakyStore(inner);
  const svc = new EcoService({ store: flaky, now: () => T0 });
  const m = (await firstLegal(1))[0]!;
  await svc.getRun(user(1)); // warm: challenge persisted
  flaky.down = true;
  await assert.rejects(() => svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell }), (e: unknown) => e instanceof Error && !(e instanceof GameError));
  await assert.rejects(() => svc.leaderboard(user(1)));
  flaky.down = false;
  assert.equal((await svc.getRun(user(1))).moves.length, 0, 'no partial move was recorded');
  const v = await svc.placeMove(user(1), { turn: 1, species: m.species, cell: m.cell });
  assert.equal(v.moves.length, 1);
});

test('corrupt leaderboard detail records are skipped instead of failing the whole board', async () => {
  const store = new MemoryStore();
  const svc = new EcoService({ store, now: () => T0 });
  const day = dayIdFor(T0);
  await store.zSet(`eg:lb:${day}`, 't2_bad', 5);
  await store.zSet(`eg:lb:${day}`, 't2_ok', 4);
  await store.hSet(`eg:lbd:${day}`, {
    t2_bad: '{not json',
    t2_ok: JSON.stringify({ name: 'ok', phasesSurvived: 3, finalHealth: 10, biodiversity: 4, links: 2 }),
  });
  const board = await svc.leaderboard(null);
  assert.equal(board.total, 2);
  assert.deepEqual(board.rows.map((r) => r.name), ['ok']);
});

test('a null detail record is skipped too', async () => {
  const store = new MemoryStore();
  const svc = new EcoService({ store, now: () => T0 });
  const day = dayIdFor(T0);
  await store.zSet(`eg:lb:${day}`, 't2_n', 1);
  await store.hSet(`eg:lbd:${day}`, { t2_n: 'null' });
  assert.deepEqual((await svc.leaderboard(null)).rows, []);
});
