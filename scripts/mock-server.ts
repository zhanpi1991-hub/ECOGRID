// Local preview harness ONLY (not part of the Devvit app): serves dist/client and maps /api/*
// onto the real EcoService with an in-memory store. ?as=N picks the player, ?as=anon is logged out.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { EcoService, type Identity } from '../src/server/core/ecogrid.ts';
import { MemoryStore } from '../src/server/core/memoryStore.ts';
import { GameError } from '../src/server/core/store.ts';

const game = new EcoService({ store: new MemoryStore(), now: () => Date.now() });
const root = path.resolve('dist/client');
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };

function who(url: URL): Identity {
  const as = url.searchParams.get('as') ?? '1';
  return as === 'anon' ? null : { uid: `t2_u${as}`, name: `Gardener${as}` };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname.startsWith('/api/')) {
    try {
      let body: unknown = null;
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        body = JSON.parse(Buffer.concat(chunks).toString() || 'null');
      }
      const id = who(new URL(req.headers.referer ?? 'http://x/'));
      let out: unknown;
      if (url.pathname === '/api/run') out = await game.getRun(id);
      else if (url.pathname === '/api/move') out = await game.placeMove(id, body);
      else if (url.pathname === '/api/leaderboard') out = await game.leaderboard(id);
      else { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    } catch (e) {
      const ge = e instanceof GameError ? e : new GameError('server', String(e), 500);
      res.writeHead(ge.status, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'error', code: ge.code, message: ge.message }));
    }
    return;
  }
  const rel = url.pathname === '/' ? '/game.html' : url.pathname;
  const file = path.join(root, rel);
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404).end('not found'); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file));
}).listen(5199, () => console.log('preview on http://localhost:5199'));
