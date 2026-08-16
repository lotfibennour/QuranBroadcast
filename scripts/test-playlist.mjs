/**
 * The playlist round-trips: order is preserved, duplicates survive, and a
 * missing file reads as empty rather than throwing.
 *
 *   node scripts/test-playlist.mjs
 */
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

process.env.DATA_DIR = resolve('playlist-spike');
rmSync(process.env.DATA_DIR, { recursive: true, force: true });
mkdirSync(process.env.DATA_DIR, { recursive: true });

const { loadPlaylist, savePlaylist } = await import('../server-dist/server/playlist.js');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

check('absent playlist reads as empty', (await loadPlaylist()).length === 0);

await savePlaylist(['001.mp4', '002.mp4', '003.mp4']);
check(
  'order is preserved',
  JSON.stringify(await loadPlaylist()) === JSON.stringify(['001.mp4', '002.mp4', '003.mp4'])
);

await savePlaylist(['002.mp4', '001.mp4', '003.mp4']);
check(
  'reorder round-trips',
  JSON.stringify(await loadPlaylist()) === JSON.stringify(['002.mp4', '001.mp4', '003.mp4'])
);

await savePlaylist(['001.mp4', '002.mp4', '001.mp4']);
check(
  'a repeated entry survives',
  (await loadPlaylist()).filter((n) => n === '001.mp4').length === 2
);

await savePlaylist([]);
check('an empty playlist round-trips', (await loadPlaylist()).length === 0);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
