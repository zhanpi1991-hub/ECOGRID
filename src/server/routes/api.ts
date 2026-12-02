import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { ApiError, LeaderboardView, RunView } from '../../shared/api.ts';
import { EcoService, type Identity } from '../core/ecogrid.ts';
import { devvitStore } from '../core/redisStore.ts';
import { GameError } from '../core/store.ts';

export const game = new EcoService({ store: devvitStore, now: () => Date.now() });

/** Identity comes ONLY from the Devvit request context, never from the request body. */
async function identity(): Promise<Identity> {
  const uid = context.userId;
  if (!uid) return null;
  let name = context.username;
  if (!name) {
    try {
      name = await reddit.getCurrentUsername();
    } catch {
      name = undefined;
    }
  }
  return { uid, name: name ?? 'anonymous' };
}

function fail(c: { json: (b: ApiError, s: number) => Response }, e: unknown): Response {
  if (e instanceof GameError) return c.json({ status: 'error', code: e.code, message: e.message }, e.status);
  console.error('API error', e instanceof Error ? e.message : 'unknown');
  return c.json({ status: 'error', code: 'server', message: 'Something went wrong.' }, 500);
}

export const api = new Hono();

api.get('/run', async (c) => {
  try {
    return c.json<RunView>(await game.getRun(await identity()));
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/move', async (c) => {
  try {
    const body: unknown = await c.req.json().catch(() => null);
    return c.json<RunView>(await game.placeMove(await identity(), body));
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/leaderboard', async (c) => {
  try {
    return c.json<LeaderboardView>(await game.leaderboard(await identity()));
  } catch (e) {
    return fail(c, e);
  }
});
