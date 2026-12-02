import { reddit, redis } from '@devvit/web/server';
import { dayIdFor } from './ecogrid.ts';

export const createPost = async () => {
  const dayId = dayIdFor(Date.now());
  return await reddit.submitCustomPost({
    title: `ECOGRID ${dayId} — Survive the seasons. Build a world worth saving.`,
  });
};

/** Create at most one scheduled daily post per UTC day. */
export const createDailyPostOnce = async () => {
  const dayId = dayIdFor(Date.now());
  const claimed = await redis.hSetNX('eg:posted', dayId, '1');
  if (claimed !== 1) return null;
  return createPost();
};
