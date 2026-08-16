import { chmod, mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from './config.js';

/**
 * The YouTube stream key, when it is set from the dashboard rather than the
 * environment.
 *
 * This is the less safe of the two ways to supply it, and it exists because
 * changing an env var means editing a compose file and recreating the
 * container. The safety that costs nothing is kept:
 *
 *   - The env var wins. A deployment that sets YOUTUBE_STREAM_KEY is never
 *     overridden by whatever is on disk, so the safer source stays authoritative.
 *   - It is write-only from the browser's side. No route ever returns it; the
 *     UI is told only whether one exists.
 *   - The file is 0600, so it is not readable by other users on the host.
 *
 * What it cannot fix: over plain HTTP the key crosses the network in cleartext
 * on its way here. Behind a reverse proxy with TLS that is fine; on an open
 * network it is not, and the env var is the right choice there.
 */

function path(): string {
  return resolve(config.dataDir, 'stream-key');
}

/** The stored key, or null when none has been saved. */
export async function storedKey(): Promise<string | null> {
  try {
    const value = (await readFile(path(), 'utf8')).trim();
    return value || null;
  } catch {
    return null;
  }
}

export async function saveKey(key: string): Promise<void> {
  await mkdir(config.dataDir, { recursive: true });
  const file = path();
  await writeFile(file, key.trim(), { mode: 0o600 });
  // Set explicitly too: `mode` on writeFile is ignored when the file exists.
  await chmod(file, 0o600);
}

export async function clearKey(): Promise<void> {
  await unlink(path()).catch(() => {});
}

/**
 * The full ingest URL, preferring the environment.
 *
 * Never returned in an HTTP response — routes ask for this, not for the key.
 */
export async function rtmpUrl(): Promise<string> {
  const key = process.env.YOUTUBE_STREAM_KEY || (await storedKey());
  if (!key) throw new Error('No stream key is configured');
  const base = process.env.RTMP_INGEST_URL ?? 'rtmp://a.rtmp.youtube.com/live2';
  return `${base.replace(/\/$/, '')}/${key}`;
}

/** Where the key came from, so the panel can say whether it can be changed. */
export async function keySource(): Promise<'env' | 'stored' | 'none'> {
  if (process.env.YOUTUBE_STREAM_KEY) return 'env';
  return (await storedKey()) ? 'stored' : 'none';
}
