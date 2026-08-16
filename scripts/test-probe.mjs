/**
 * Checks the ffprobe wrapper reads real parameters and that mismatch detection
 * catches each dimension it is supposed to.
 *
 *   node scripts/test-probe.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { probe, paramsMatch } from '../server-dist/server/probe.js';

const dir = resolve('probe-spike');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

const make = (name, { size = '320x240', rate = 30 } = {}) =>
  new Promise((res, rej) => {
    const p = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `color=c=red:s=${size}:r=${rate}:d=1`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      resolve(dir, name),
    ]);
    p.on('close', (c) => (c === 0 ? res(resolve(dir, name)) : rej(new Error('ffmpeg failed'))));
  });

const base = await probe(await make('base.mp4'));
check('reads codec', base.codec === 'h264', base.codec);
check('reads resolution', base.width === 320 && base.height === 240, `${base.width}x${base.height}`);
check('reads pixel format', base.pixFmt === 'yuv420p', base.pixFmt);
check('reads a duration', base.durationMs > 0, String(base.durationMs));

check('identical files match', paramsMatch(base, base) === null);

const bigger = await probe(await make('bigger.mp4', { size: '640x480' }));
check(
  'different resolution is rejected',
  (paramsMatch(base, bigger) ?? '').includes('resolution')
);

const faster = await probe(await make('faster.mp4', { rate: 60 }));
check(
  'different framerate is rejected',
  (paramsMatch(base, faster) ?? '').includes('framerate')
);

let threw = false;
try { await probe(resolve(dir, 'nope.mp4')); } catch { threw = true; }
check('missing file rejects', threw);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
