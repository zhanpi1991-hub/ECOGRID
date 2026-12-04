import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { createPost } from '../core/post.ts';
import { runSelfTest } from '../core/selftest.ts';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const post = await createPost();

    return c.json<UiResponse>(
      {
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>(
      {
        showToast: 'Failed to create post',
      },
      400
    );
  }
});

menu.post('/selftest', async (c) => {
  try {
    const r = await runSelfTest();
    return c.json<UiResponse>({ showToast: r.summary }, 200);
  } catch (error) {
    console.error('Self-test failed to run:', error);
    return c.json<UiResponse>({ showToast: 'ECOGRID self-test could not run (see logs).' }, 200);
  }
});
