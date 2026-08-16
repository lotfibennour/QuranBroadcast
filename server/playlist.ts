import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from './config.js';

/**
 * The broadcast playlist: an ordered list of upload filenames.
 *
 * A name may appear more than once — repeating a chapter within a cycle is a
 * legitimate thing to want, so this is a list, not a set.
 *
 * It deliberately knows nothing about codecs, FFmpeg, or whether the files
 * exist. Validating that is the caller's job, which keeps this trivially
 * testable and lets the broadcaster own the "missing file" error message.
 */

function path(): string {
  return resolve(config.dataDir, 'playlist.json');
}

export async function loadPlaylist(): Promise<string[]> {
  try {
    const parsed = JSON.parse(await readFile(path(), 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((n) => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

export async function savePlaylist(names: string[]): Promise<void> {
  await mkdir(config.dataDir, { recursive: true });
  await writeFile(path(), JSON.stringify(names, null, 2));
}
