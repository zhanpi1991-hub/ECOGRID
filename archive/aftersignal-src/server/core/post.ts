import { reddit, redis } from '@devvit/web/server';
import { dayIdFor } from './game.ts';

export const createPost = async () => {
  const dayId = dayIdFor(Date.now());
  return await reddit.submitCustomPost({
    title: `AFTERSIGNAL ${dayId} — every signal hides a story. Every player sees only a part.`,
  });
};

/** Create at most one scheduled daily post per UTC day. */
export const createDailyPostOnce = async () => {
  const dayId = dayIdFor(Date.now());
  const claimed = await redis.hSetNX('as:posted', dayId, '1');
  if (claimed !== 1) return null;
  return createPost();
};
