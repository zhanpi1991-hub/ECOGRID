import { redis } from '@devvit/web/server';
import type { Store } from './store.ts';

/** Adapter from Devvit Redis to the game's Store interface. */
export const devvitStore: Store = {
  get: (key) => redis.get(key),
  async set(key, value, opts) {
    const res = await redis.set(key, value, opts?.nx ? { nx: true } : undefined);
    // Devvit returns 'OK' on write and an empty value when NX blocked it.
    return res === 'OK';
  },
  hGet: (key, field) => redis.hGet(key, field),
  hGetAll: (key) => redis.hGetAll(key),
  async hSet(key, fields) {
    await redis.hSet(key, fields);
  },
  hSetNX: (key, field, value) => redis.hSetNX(key, field, value),
  hIncrBy: (key, field, by) => redis.hIncrBy(key, field, by),
  incrBy: (key, by) => redis.incrBy(key, by),
  async zSet(key, member, score) {
    await redis.zAdd(key, { member, score });
  },
  zCard: (key) => redis.zCard(key),
  zRank: (key, member) => redis.zRank(key, member),
  zTop: (key, n) => redis.zRange(key, 0, n - 1, { by: 'rank', reverse: true }),
};
