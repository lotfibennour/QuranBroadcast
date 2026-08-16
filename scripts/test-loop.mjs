/**
 * Does `-stream_loop -1` with the concat demuxer and `-c copy` keep output
 * timestamps monotonic across the loop boundary?
 *
 * This is the design's riskiest assumption. If timestamps reset each cycle,
 * YouTube sees a discontinuity every time the playlist repeats.
 *
 *   node scripts/test-loop.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = resolve('loop-spike');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

const run = (args) =>
  new Promise((res, rej) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args]);
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (c) => (c === 0 ? res() : rej(new Error(err))));
  });

// Two 2-second clips, identical parameters — same as recorder output would be.
for (const [name, colour] of [['a', 'red'], ['b', 'blue']]) {
  await run([
    '-f', 'lavfi', '-i', `color=c=${colour}:s=320x240:r=30:d=2`,
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo:d=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest',
    resolve(dir, `${name}.mp4`),
  ]);
}

writeFileSync(
  resolve(dir, 'list.txt'),
  `file '${resolve(dir, 'a.mp4')}'\nfile '${resolve(dir, 'b.mp4')}'\n`
);

// Loop the 4s playlist into a 12s output — three full cycles.
await run([
  '-re', '-stream_loop', '-1',
  '-f', 'concat', '-safe', '0', '-i', resolve(dir, 'list.txt'),
  '-c', 'copy', '-t', '12',
  resolve(dir, 'looped.mp4'),
]);

// Read every packet timestamp and confirm it never goes backwards.
const pts = await new Promise((res, rej) => {
  const p = spawn('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'packet=pts_time',
    '-of', 'csv=p=0',
    resolve(dir, 'looped.mp4'),
  ]);
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.on('close', (c) =>
    c === 0
      ? res(out.trim().split('\n').map(Number).filter(Number.isFinite))
      : rej(new Error('ffprobe failed'))
  );
});

check('produced packets', pts.length > 0, `got ${pts.length}`);

let regressions = 0;
for (let i = 1; i < pts.length; i++) if (pts[i] < pts[i - 1]) regressions++;

check(
  'timestamps never go backwards across loop boundaries',
  regressions === 0,
  `${regressions} regression(s); last pts ${pts.at(-1)}`
);
check(
  'output spans the full duration',
  (pts.at(-1) ?? 0) > 10,
  `last pts ${pts.at(-1)}`
);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
