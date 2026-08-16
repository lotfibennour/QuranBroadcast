import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import {
  mkdir,
  rename,
  stat,
  unlink,
  readFile,
  writeFile,
  statfs,
} from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { config } from './config.js';
import { probe, paramsMatch, type MediaParams } from './probe.js';
import { HttpError } from './http.js';

/**
 * The upload store.
 *
 * Uploads are chunked and resumable because the files are large — multi-GB — and
 * a single POST that dies at 90% loses everything with no way to continue. Bytes
 * land in a `.part` file which is promoted to `.mp4` only after ffprobe accepts
 * it, so an abandoned or corrupt upload can never be mistaken for a usable file.
 */

export interface Upload {
  name: string;
  bytes: number;
  params: MediaParams;
  uploadedAt: number;
}

interface Pending {
  id: string;
  name: string;
  size: number;
  partPath: string;
}

/** Refuse an upload that would leave the disk this close to full. */
const RESERVE_BYTES = 5 * 1024 * 1024 * 1024;

const pending = new Map<string, Pending>();

function indexPath(): string {
  return resolve(config.uploadsDir, 'uploads.json');
}

/** Sanitise and confine a client-supplied name to the uploads directory. */
export function uploadPath(name: string): string {
  const safe = basename(name).replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 120);
  if (!safe.endsWith('.mp4')) throw new HttpError(400, 'Only .mp4 files are accepted');
  const path = resolve(config.uploadsDir, safe);
  if (!path.startsWith(config.uploadsDir + sep)) {
    throw new HttpError(400, 'Invalid filename');
  }
  return path;
}

export async function freeBytes(): Promise<number> {
  try {
    const fs = await statfs(config.dataDir);
    return Number(fs.bavail) * Number(fs.bsize);
  } catch {
    // The directory may not exist yet on a first run.
    return 0;
  }
}

async function readIndex(): Promise<Upload[]> {
  try {
    const parsed = JSON.parse(await readFile(indexPath(), 'utf8'));
    return Array.isArray(parsed) ? (parsed as Upload[]) : [];
  } catch {
    return [];
  }
}

async function writeIndex(list: Upload[]): Promise<void> {
  await mkdir(config.uploadsDir, { recursive: true });
  await writeFile(indexPath(), JSON.stringify(list, null, 2));
}

export async function listUploads(): Promise<Upload[]> {
  return readIndex();
}

export async function beginUpload(
  filename: string,
  size: number
): Promise<{ id: string; offset: number }> {
  await mkdir(config.uploadsDir, { recursive: true });

  const target = uploadPath(filename);
  const name = basename(target);

  if ((await readIndex()).some((u) => u.name === name)) {
    throw new HttpError(409, `${name} has already been uploaded`);
  }

  if (!Number.isFinite(size) || size <= 0) {
    throw new HttpError(400, 'size must be a positive number of bytes');
  }

  const free = await freeBytes();
  if (size > free - RESERVE_BYTES) {
    const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`;
    throw new HttpError(
      507,
      `Not enough disk: ${gb(size)} needed, ${gb(Math.max(0, free - RESERVE_BYTES))} usable`
    );
  }

  const id = randomUUID();
  const partPath = `${target}.part`;
  await unlink(partPath).catch(() => {});
  pending.set(id, { id, name, size, partPath });
  return { id, offset: 0 };
}

/**
 * Append one chunk at `offset`.
 *
 * The offset must match what is already on disk. A mismatch means the client
 * and server disagree about progress, and appending anyway would interleave
 * bytes into a corrupt file that still passes a size check.
 */
export async function writeChunk(
  id: string,
  offset: number,
  data: AsyncIterable<Buffer>
): Promise<{ offset: number; done: boolean }> {
  const entry = pending.get(id);
  if (!entry) throw new HttpError(404, 'Unknown upload id');

  const current = await stat(entry.partPath)
    .then((s) => s.size)
    .catch(() => 0);
  if (offset !== current) {
    throw new HttpError(409, `Expected offset ${current}, got ${offset}`);
  }

  await pipeline(data, createWriteStream(entry.partPath, { flags: 'a' }));

  const now = await stat(entry.partPath).then((s) => s.size);
  if (now > entry.size) {
    await unlink(entry.partPath).catch(() => {});
    pending.delete(id);
    throw new HttpError(400, 'Upload exceeded its declared size');
  }
  return { offset: now, done: now === entry.size };
}

/** Probe, validate against the established parameters, and promote. */
export async function finishUpload(id: string): Promise<Upload> {
  const entry = pending.get(id);
  if (!entry) throw new HttpError(404, 'Unknown upload id');

  const size = await stat(entry.partPath)
    .then((s) => s.size)
    .catch(() => 0);
  if (size !== entry.size) {
    throw new HttpError(400, `Incomplete: ${size} of ${entry.size} bytes received`);
  }

  let params: MediaParams;
  try {
    params = await probe(entry.partPath);
  } catch (err) {
    await unlink(entry.partPath).catch(() => {});
    pending.delete(id);
    throw new HttpError(400, `Not a usable video file: ${(err as Error).message}`);
  }

  /*
   * The first file establishes what every later one must match. Concatenating
   * with `-c copy` cannot reconcile differing codecs or geometry — it produces
   * a stream that plays wrong rather than failing — so the mismatch is caught
   * here, while there is still someone to tell.
   */
  const existing = await readIndex();
  const first = existing[0];
  if (first) {
    const mismatch = paramsMatch(first.params, params);
    if (mismatch) {
      await unlink(entry.partPath).catch(() => {});
      pending.delete(id);
      throw new HttpError(
        400,
        `${entry.name} cannot be concatenated with the existing files: ${mismatch}. ` +
          `Re-record it with the same settings.`
      );
    }
  }

  const finalPath = resolve(config.uploadsDir, entry.name);
  await rename(entry.partPath, finalPath);
  pending.delete(id);

  const upload: Upload = { name: entry.name, bytes: size, params, uploadedAt: Date.now() };
  await writeIndex([...existing, upload]);
  return upload;
}

export async function deleteUpload(name: string): Promise<void> {
  const path = uploadPath(name);
  await unlink(path).catch(() => {});
  await writeIndex((await readIndex()).filter((u) => u.name !== basename(path)));
}
