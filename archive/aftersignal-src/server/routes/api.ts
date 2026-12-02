import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { ApiError, ClaimResult, GameState } from '../../shared/api.ts';
import { GameError, GameService, type Identity } from '../core/game.ts';
import { devvitStore } from '../core/redisStore.ts';

export const game = new GameService({ store: devvitStore, now: () => Date.now() });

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
  if (e instanceof GameError) {
    return c.json({ status: 'error', code: e.code, message: e.message }, e.status);
  }
  console.error('API error', e);
  return c.json({ status: 'error', code: 'server', message: 'Something went wrong.' }, 500);
}

export const api = new Hono();

api.get('/state', async (c) => {
  try {
    return c.json<GameState>(await game.getState(await identity(), c.req.query("peek") === "1"));
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/claim-link', async (c) => {
  try {
    const body: unknown = await c.req.json().catch(() => null);
    const b = (body ?? {}) as Record<string, unknown>;
    return c.json<ClaimResult>(await game.claimLink(await identity(), b.a, b.b));
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/claim-source', async (c) => {
  try {
    const body: unknown = await c.req.json().catch(() => null);
    const b = (body ?? {}) as Record<string, unknown>;
    return c.json<ClaimResult>(await game.claimSource(await identity(), b.node));
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/buy-clue', async (c) => {
  try {
    return c.json<ClaimResult>(await game.buyClue(await identity()));
  } catch (e) {
    return fail(c, e);
  }
});
