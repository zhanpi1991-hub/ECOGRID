import { Hono } from 'hono';

import { createDailyPostOnce } from '../core/post.ts';
import { game } from './api.ts';
import { dayIdFor } from '../core/ecogrid.ts';

export const scheduler = new Hono();

scheduler.post('/daily-post', async (c) => {
  try {
    await game.getChallenge(dayIdFor(Date.now())); // pre-generate so the first player never waits
    const post = await createDailyPostOnce();
    console.log(post ? `daily post ${post.id}` : 'daily post already created');
    return c.json({ status: 'ok' }, 200);
  } catch (e) {
    console.error('daily post failed', e);
    return c.json({ status: 'error' }, 500);
  }
});
