/**
 * The whole operator flow, over real HTTP against a running server.
 *
 * Upload two recordings in chunks, build a playlist, start streaming at a local
 * RTMP sink, confirm it recovers when FFmpeg dies, and stop cleanly. This is the
 * spec's end-to-end gate, minus the parts that need a human looking at a page.
 *
 * Expects a server on BASE and a sink on 1935:
 *   npm run rtmp-sink &
 *   DATA_DIR=./data CONTROL_TOKEN=dev YOUTUBE_STREAM_KEY=test \
 *     RTMP_INGEST_URL=rtmp://127.0.0.1:1935/live PORT=8099 npm run server &
 *   node scripts/test-e2e.mjs
 */
import { spawn, execSync } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8099';
const TOKEN = process.env.TOKEN ?? 'dev';

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

const api = async (path, init = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(init.headers ?? {}), 'x-control-token': TOKEN },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
};

const dir = resolve('e2e-spike');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const make = (name) =>
  new Promise((res, rej) => {
    const p = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `color=c=teal:s=320x240:r=30:d=2`,
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo:d=2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-shortest',
      resolve(dir, name),
    ]);
    p.on('close', (c) => (c === 0 ? res(resolve(dir, name)) : rej(new Error('ffmpeg failed'))));
  });

/** Upload one file the way the browser does: begin, chunk, finish. */
const upload = async (path, name) => {
  const bytes = readFileSync(path);
  const begun = await api('/api/uploads', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ filename: name, size: bytes.length }),
  });
  if (begun.status !== 200) throw new Error(JSON.stringify(begun.body));

  const chunk = Math.ceil(bytes.length / 3);
  let offset = 0;
  while (offset < bytes.length) {
    const r = await api(`/api/uploads/${begun.body.id}?offset=${offset}`, {
      method: 'PUT',
      body: bytes.subarray(offset, offset + chunk),
    });
    if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    offset = r.body.offset;
  }
  return api(`/api/uploads/${begun.body.id}/finish`, { method: 'POST' });
};

// --- upload -----------------------------------------------------------------
const a = await upload(await make('a.mp4'), 'a.mp4');
check('first upload succeeds', a.status === 200, JSON.stringify(a.body));
check('reports its resolution', a.body.upload?.params?.width === 320);

const b = await upload(await make('b.mp4'), 'b.mp4');
check('second upload succeeds', b.status === 200, JSON.stringify(b.body));

const state1 = await api('/api/state');
check('both appear in state', state1.body.uploads.length === 2);

// --- playlist ---------------------------------------------------------------
const bad = await api('/api/playlist', {
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ playlist: ['nope.mp4'] }),
});
check('a playlist naming an unknown file is refused', bad.status === 400, JSON.stringify(bad.body));

const set = await api('/api/playlist', {
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ playlist: ['b.mp4', 'a.mp4'] }),
});
check('playlist saves in order', JSON.stringify(set.body.playlist) === '["b.mp4","a.mp4"]');

// --- the stream key ---------------------------------------------------------
// The env var is set for this run, so it must win and stay unchangeable here.
const envKey = await api('/api/state');
check('reports the key comes from the environment', envKey.body.keySource === 'env');

const junk = await api('/api/stream/key', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key: 'rtmp://a.rtmp.youtube.com/live2/abcd-efgh' }),
});
check('a pasted URL is rejected as a key', junk.status === 400, JSON.stringify(junk.body));

const keyed = await api('/api/stream/key', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key: 'abcd-efgh-ijkl-mnop-qrst' }),
});
check('a well-formed key is accepted', keyed.status === 200, JSON.stringify(keyed.body));
check('but the environment still wins', keyed.body.keySource === 'env');

const stateAfterKey = await api('/api/state');
check(
  'the key itself is never returned',
  !JSON.stringify(stateAfterKey.body).includes('abcd-efgh'),
  JSON.stringify(stateAfterKey.body)
);

// --- streaming --------------------------------------------------------------
const started = await api('/api/stream/start', { method: 'POST' });
check('stream starts', started.status === 200, JSON.stringify(started.body));

await new Promise((r) => setTimeout(r, 5000));
const live = await api('/api/state');
check('reports running', live.body.broadcast.running === true);
check('no restarts yet', live.body.broadcast.restarts === 0);
check('reports an uptime', live.body.broadcast.startedAt !== null);

const twice = await api('/api/stream/start', { method: 'POST' });
check('starting twice is refused', twice.status === 409, String(twice.status));

// --- recovery ---------------------------------------------------------------
// Kill FFmpeg out from under the supervisor; it must come back by itself.
try {
  execSync("pkill -f 'stream_loop'", { stdio: 'ignore' });
} catch { /* nothing matched, the next check will catch it */ }

await new Promise((r) => setTimeout(r, 9000));
const recovered = await api('/api/state');
check(
  'recovers after ffmpeg is killed',
  recovered.body.broadcast.running === true,
  JSON.stringify(recovered.body.broadcast)
);
check('and counts the restart', recovered.body.broadcast.restarts >= 1);

// --- stop -------------------------------------------------------------------
const stopped = await api('/api/stream/stop', { method: 'POST' });
check('stream stops', stopped.status === 200);
check('reports stopped', stopped.body.broadcast.running === false);
check('and no longer wanted', stopped.body.broadcast.wanted === false);

/*
 * `-f concat` rather than `-stream_loop`, so this matches only the broadcaster:
 * the RTMP sink is itself an ffmpeg and would otherwise be counted as an orphan.
 * The wait covers SIGTERM plus the restart backoff, so a process still winding
 * down is not mistaken for one that was left behind.
 */
await new Promise((r) => setTimeout(r, 7000));
let orphans = '';
try {
  orphans = execSync("pgrep -af 'ffmpeg.*-f concat' || true")
    .toString()
    .split('\n')
    // pgrep matches the shell running pgrep, since the pattern is in its own
    // command line. Keep only lines whose command actually starts with ffmpeg.
    .filter((line) => /^\d+\s+ffmpeg\b/.test(line.trim()))
    .join('\n')
    .trim();
} catch { /* pgrep exits non-zero when nothing matches */ }
check('no orphaned ffmpeg is left behind', orphans === '', orphans);

// --- deletion ---------------------------------------------------------------
const del = await api('/api/uploads/a.mp4', { method: 'DELETE' });
check('an upload can be deleted', del.status === 200);
const after = await api('/api/state');
check('and disappears from state', after.body.uploads.length === 1);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
