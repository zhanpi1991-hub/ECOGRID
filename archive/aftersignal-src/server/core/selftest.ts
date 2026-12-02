import { GameService, dayIdFor } from './game.ts';
import { devvitStore } from './redisStore.ts';

/**
 * Moderator-run check of the exact assumptions the game makes about REAL Devvit Redis:
 * NX semantics, hSetNX exclusivity, atomic counters under real concurrency, and the
 * end-to-end claim race. Uses an isolated key prefix so it never touches live game state.
 */
export async function runSelfTest(): Promise<{ ok: boolean; summary: string; checks: string[] }> {
  const checks: string[] = [];
  const fail = (m: string) => {
    checks.push(`FAIL ${m}`);
  };
  const pass = (m: string) => checks.push(`ok ${m}`);
  const prefix = `selftest${Date.now()}`;
  try {
    const s = devvitStore;
    // 1. hSetNX exclusivity under concurrency
    const wins = await Promise.all(Array.from({ length: 20 }, () => s.hSetNX(`${prefix}:nx`, 'f', '1')));
    if (wins.filter((w) => w === 1).length === 1) pass('hSetNX: exactly one winner of 20');
    else fail(`hSetNX winners=${wins.filter((w) => w === 1).length}`);
    // 2. incr atomicity
    const inc = await Promise.all(Array.from({ length: 30 }, () => s.hIncrBy(`${prefix}:h`, 'n', 1)));
    if (new Set(inc).size === 30 && Math.max(...inc) === 30) pass('hIncrBy: 30 unique increments');
    else fail('hIncrBy lost updates');
    // 3. set NX return contract (informational: game does not depend on it)
    const first = await s.set(`${prefix}:s`, 'a', { nx: true });
    const second = await s.set(`${prefix}:s`, 'b', { nx: true });
    if (first && !second && (await s.get(`${prefix}:s`)) === 'a') pass('set NX: second write blocked');
    else fail(`set NX first=${first} second=${second}`);
    // 4. full claim race
    const now = Date.now();
    const game = new GameService({ store: s, now: () => now, prefix });
    const p = await game.getPuzzle(dayIdFor(now));
    if (!p) throw new Error('no puzzle');
    const [a, b] = p.edges[0] as [number, number];
    const results = await Promise.all(
      Array.from({ length: 15 }, (_, i) => game.claimLink({ uid: `t2_self${i}`, name: `self${i}` }, a, b)),
    );
    const verified = results.filter((r) => r.result === 'verified').length;
    if (verified === 1) pass('claim race: exactly 1 of 15 credited');
    else fail(`claim race verified=${verified}`);
    const st = await game.getState({ uid: 't2_self0', name: 'self0' });
    if (st.board.length === 1 && st.leaderboard.reduce((n, r) => n + r.points, 0) === 10) pass('community score == one credited edge');
    else fail(`board=${st.board.length}`);
  } catch (e) {
    fail(`exception ${String(e)}`);
  }
  const bad = checks.filter((c) => c.startsWith('FAIL'));
  console.log('AFTERSIGNAL selftest', checks.join(' | '));
  return {
    ok: bad.length === 0,
    checks,
    summary: bad.length === 0 ? `Self-test passed (${checks.length}/${checks.length} checks)` : `Self-test FAILED: ${bad.join('; ')}`.slice(0, 200),
  };
}
