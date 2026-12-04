import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';
import { api } from './routes/api.ts';
import { menu } from './routes/menu.ts';
import { scheduler } from './routes/scheduler.ts';
import { triggers } from './routes/triggers.ts';

const app = new Hono();
const internal = new Hono();

internal.route('/menu', menu);
internal.route('/triggers', triggers);
internal.route('/scheduler', scheduler);

app.route('/api', api);
app.route('/internal', internal);

app.onError((error, c) => {
  console.error('Unhandled server error:', error);
  return c.json({ status: 'error', code: 'server', message: 'Something went wrong. Please try again.' }, 500);
});
app.notFound((c) => c.json({ status: 'error', code: 'not_found', message: 'Not found.' }, 404));

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});
