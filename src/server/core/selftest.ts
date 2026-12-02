import { EcoService, dayIdFor } from './ecogrid.ts';
import { devvitStore } from './redisStore.ts';
import { legalMoves } from '../../shared/engine/bots.ts';
import { newGame } from '../../shared/engine/sim.ts';

/**
 * Moderator-run check of the assumptions ECOGRID makes about REAL Devvit Redis. Uses an isolated
 * key prefix so it never touches live game state. Results are logged and shown in a toast.
 */
export async function runSelfTest(): Promise<{ ok: boolean; summary: string; checks: string[] }> {
  const checks: string[] = [];
  const fail = (m: string) => checks.push(`FAIL ${m}`);
  const pass = (m: string) => checks.push(`ok ${m}`);
  const prefix = `selftest${Date.now()}`;
  const s = devvitStore;
  try {
    const wins = await Promise.all(Array.from({ length: 20 }, () => s.hSetNX(`${prefix}:nx`, 'f', '1')));
    if (wins.filter((w) => w === 1).length === 1) pass('hSetNX: exactly one winner of 20');
    else fail(`hSetNX winners=${wins.filter((w) => w === 1).length}`);

    const inc = await Promise.all(Array.from({ length: 30 }, () => s.hIncrBy(`${prefix}:h`, 'n', 1)));
    if (new Set(inc).size === 30 && Math.max(...inc) === 30) pass('hIncrBy: 30 unique increments');
    else fail('hIncrBy lost updates');

    await s.zSet(`${prefix}:z`, 'a', 10);
    await s.zSet(`${prefix}:z`, 'b', 30);
    await s.zSet(`${prefix}:z`, 'c', 20);
    await s.zSet(`${prefix}:z`, 'c', 20); // idempotent re-write
    const top = await s.zTop(`${prefix}:z`, 5);
    const card = await s.zCard(`${prefix}:z`);
    const rankA = await s.zRank(`${prefix}:z`, 'a');
    if (top.map((t) => t.member).join('') === 'bca' && card === 3 && rankA === 0) pass('zset: order, card, ascending rank, idempotent rewrite');
    else fail(`zset top=${top.map((t) => t.member).join('')} card=${card} rankA=${rankA}`);

    // End-to-end: concurrent placements by one player on the same turn.
    const now = Date.now();
    const svc = new EcoService({ store: s, now: () => now, prefix });
    const ch = await svc.getChallenge(dayIdFor(now));
    const moves = legalMoves(ch, newGame(ch));
    const user = { uid: 't2_selftest', name: 'selftest' };
    const rs = await Promise.allSettled(
      moves.slice(0, 6).map((m) => svc.placeMove(user, { turn: 1, species: m.species, cell: m.cell })),
    );
    const ok = rs.filter((r) => r.status === 'fulfilled').length;
    if (ok === 1) pass('placement race: exactly 1 of 6 different moves accepted for a turn');
    else fail(`placement race accepted=${ok}`);
    const first = moves[0]!;
    const run = await svc.getRun(user);
    const kept = run.moves[0];
    const same = await Promise.allSettled(Array.from({ length: 6 }, () => svc.placeMove(user, { turn: 1, species: kept?.species, cell: kept?.cell })));
    if (same.every((r) => r.status === 'fulfilled') && (await svc.getRun(user)).moves.length === 1) pass('retry safety: identical resend is idempotent');
    else fail('identical resend not idempotent');
    void first;
  } catch (e) {
    fail(`exception ${e instanceof Error ? e.message : 'unknown'}`);
  }
  const bad = checks.filter((c) => c.startsWith('FAIL'));
  console.log('ECOGRID selftest', checks.join(' | '));
  return {
    ok: bad.length === 0,
    checks,
    summary: bad.length === 0 ? `Self-test passed (${checks.length}/${checks.length} checks)` : `Self-test FAILED: ${bad.join('; ')}`.slice(0, 200),
  };
}
