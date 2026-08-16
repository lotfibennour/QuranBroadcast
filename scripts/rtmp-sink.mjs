/**
 * A persistent local RTMP ingest server, standing in for YouTube during tests.
 *
 * `ffmpeg -listen 1` accepts exactly one connection and then exits, which is
 * useless for testing recovery: every reconnect after the first finds nothing
 * listening, and the supervisor's healing looks broken when it is not. This
 * respawns the listener after each session, the way a real ingest endpoint
 * stays available.
 *
 *   node scripts/rtmp-sink.mjs [port] [outDir]
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const port = Number(process.argv[2] ?? 1935);
const outDir = resolve(process.argv[3] ?? 'rtmp-sessions');
mkdirSync(outDir, { recursive: true });

let session = 0;
let stopping = false;

function listen() {
  if (stopping) return;
  session++;
  const out = resolve(outDir, `session-${String(session).padStart(3, '0')}.mp4`);

  const ff = spawn('ffmpeg', [
    '-hide_banner',
    '-loglevel', 'warning',
    '-listen', '1',
    '-f', 'flv',
    '-i', `rtmp://127.0.0.1:${port}/live/key`,
    '-c', 'copy',
    '-f', 'mp4',
    '-y', out,
  ]);

  console.log(`[sink] listening (session ${session}) -> ${out}`);
  ff.stderr.on('data', (c) => {
    const s = String(c).trim();
    if (s && !/Failed to update header/.test(s)) console.log(`[sink] ${s}`);
  });

  ff.on('close', () => {
    console.log(`[sink] session ${session} ended`);
    // Small delay so a rapid reconnect does not race the socket teardown.
    setTimeout(listen, 300);
  });
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopping = true;
    process.exit(0);
  });
}

listen();
