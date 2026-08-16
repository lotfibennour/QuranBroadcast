import { createServer, type ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { config } from './config.js';
import { HttpError, sendJson } from './http.js';
import { handleUploads } from './routes/uploads.js';
import { handlePlaylist } from './routes/playlist.js';
import { handleStream } from './routes/stream.js';
import { listUploads, freeBytes } from './uploads.js';
import { loadPlaylist } from './playlist.js';
import { broadcaster } from './broadcast.js';
import { keySource } from './streamKey.js';

const uiDir = resolve('dist');

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

async function serveUi(path: string, res: ServerResponse): Promise<void> {
  const rel = path === '/' ? 'index.html' : path.slice(1);
  let file = resolve(join(uiDir, rel));
  if (!file.startsWith(uiDir + sep) && file !== uiDir) file = join(uiDir, 'index.html');

  const found = await stat(file)
    .then((s) => s.isFile())
    .catch(() => false);
  if (!found) file = join(uiDir, 'index.html');

  const exists = await stat(file)
    .then((s) => s.isFile())
    .catch(() => false);
  if (!exists) {
    return sendJson(res, 404, { error: 'UI is not built — run `npm run build`' });
  }

  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    try {
      if (url.pathname === '/healthz') return sendJson(res, 200, { ok: true });

      if (url.pathname === '/api/state' && (req.method ?? 'GET') === 'GET') {
        return sendJson(res, 200, {
          uploads: await listUploads(),
          playlist: await loadPlaylist(),
          broadcast: broadcaster.status(),
          keySource: await keySource(),
          freeBytes: await freeBytes(),
        });
      }

      if (await handleUploads(req, res, url)) return;
      if (await handlePlaylist(req, res, url.pathname)) return;
      if (await handleStream(req, res, url.pathname)) return;

      if (url.pathname.startsWith('/api/')) throw new HttpError(404, 'Not found');
      await serveUi(url.pathname, res);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      sendJson(res, status, { error: (err as Error).message });
    }
  })();
});

server.listen(config.port, () => {
  console.log(`quranbroadcast on :${config.port} (data: ${config.dataDir})`);
  if (!config.token) console.warn('CONTROL_TOKEN is not set — every control route will 500.');
});

// Never leave an orphaned FFmpeg holding the RTMP session open.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void broadcaster.stop().finally(() => process.exit(0));
  });
}
