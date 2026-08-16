/**
 * The concat list names playlist entries in order, and refuses to produce one
 * that FFmpeg would choke on.
 *
 *   node scripts/test-concat.mjs
 */
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

process.env.DATA_DIR = resolve('concat-spike');
rmSync(process.env.DATA_DIR, { recursive: true, force: true });
mkdirSync(resolve(process.env.DATA_DIR, 'uploads'), { recursive: true });

const { writeConcatList } = await import('../server-dist/server/concat.js');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

for (const n of ['a.mp4', 'b.mp4']) {
  writeFileSync(resolve(process.env.DATA_DIR, 'uploads', n), 'x');
}

const listPath = await writeConcatList(['b.mp4', 'a.mp4', 'b.mp4']);
const lines = readFileSync(listPath, 'utf8').trim().split('\n');

check('one line per entry', lines.length === 3, String(lines.length));
check('order is preserved', lines[0].includes('b.mp4') && lines[1].includes('a.mp4'));
check('a repeated entry is listed twice', lines[2].includes('b.mp4'));
check('every line is a quoted file directive', lines.every((l) => /^file '.*'$/.test(l)));

let emptyRejected = false;
try { await writeConcatList([]); } catch { emptyRejected = true; }
check('an empty playlist is refused', emptyRejected);

let missingMessage = '';
try { await writeConcatList(['a.mp4', 'gone.mp4']); } catch (e) { missingMessage = e.message; }
check('a missing file is named in the error', missingMessage.includes('gone.mp4'), missingMessage);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
