/**
 * Chunked upload: resume, offset discipline, validation, and rejection of a
 * file that cannot be concatenated with the others.
 *
 *   node scripts/test-uploads.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';

process.env.DATA_DIR = resolve('upload-spike');
rmSync(process.env.DATA_DIR, { recursive: true, force: true });
mkdirSync(process.env.DATA_DIR, { recursive: true });

const { beginUpload, writeChunk, finishUpload, listUploads, deleteUpload } =
  await import('../server-dist/server/uploads.js');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

const src = resolve(process.env.DATA_DIR, 'src');
mkdirSync(src, { recursive: true });

const make = (name, opts = {}) =>
  new Promise((res, rej) => {
    const { size = '320x240', rate = 30 } = opts;
    const p = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `color=c=green:s=${size}:r=${rate}:d=1`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      resolve(src, name),
    ]);
    p.on('close', (c) => (c === 0 ? res(resolve(src, name)) : rej(new Error('ffmpeg failed'))));
  });

const chunked = async (path, id, chunkSize) => {
  const bytes = readFileSync(path);
  let offset = 0;
  while (offset < bytes.length) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    const r = await writeChunk(id, offset, Readable.from([slice]));
    offset = r.offset;
  }
  return offset;
};

// --- a whole file in three chunks ------------------------------------------
const fileA = await make('a.mp4');
const bytesA = readFileSync(fileA);
const a = await beginUpload('a.mp4', bytesA.length);
await chunked(fileA, a.id, Math.ceil(bytesA.length / 3));
const uploadedA = await finishUpload(a.id);

check('upload completes', uploadedA.name === 'a.mp4');
check('records byte count', uploadedA.bytes === bytesA.length);
check(
  'stored bytes are identical to the source',
  readFileSync(resolve(process.env.DATA_DIR, 'uploads/a.mp4')).equals(bytesA)
);
check('appears in the list', (await listUploads()).length === 1);

// --- offset discipline ------------------------------------------------------
const fileB = await make('b.mp4');
const bytesB = readFileSync(fileB);
const b = await beginUpload('b.mp4', bytesB.length);
await writeChunk(b.id, 0, Readable.from([bytesB.subarray(0, 100)]));

let rejectedWrongOffset = false;
try {
  await writeChunk(b.id, 0, Readable.from([bytesB.subarray(0, 10)]));
} catch { rejectedWrongOffset = true; }
check('a stale offset is refused', rejectedWrongOffset);

// Resuming from the true offset still produces a byte-identical file.
await writeChunk(b.id, 100, Readable.from([bytesB.subarray(100)]));
await finishUpload(b.id);
check(
  'resumed upload is identical to the source',
  readFileSync(resolve(process.env.DATA_DIR, 'uploads/b.mp4')).equals(bytesB)
);

// --- incompatible parameters are rejected -----------------------------------
const fileC = await make('c.mp4', { size: '640x480' });
const bytesC = readFileSync(fileC);
const c = await beginUpload('c.mp4', bytesC.length);
await chunked(fileC, c.id, bytesC.length);

let mismatchMessage = '';
try { await finishUpload(c.id); } catch (e) { mismatchMessage = e.message; }
check('a mismatched file is rejected', mismatchMessage.includes('resolution'), mismatchMessage);
check('and does not join the list', (await listUploads()).length === 2);

// --- duplicates and deletion ------------------------------------------------
let duplicate = false;
try { await beginUpload('a.mp4', 10); } catch { duplicate = true; }
check('re-uploading an existing name is refused', duplicate);

await deleteUpload('b.mp4');
check('delete removes it from the list', (await listUploads()).length === 1);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
