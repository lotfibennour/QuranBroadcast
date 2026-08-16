import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { config } from './config.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

/** Bounded so a malformed request cannot exhaust memory. */
const MAX_JSON_BYTES = 1_000_000;

export async function readJson<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_JSON_BYTES) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) throw new HttpError(400, 'Expected a JSON body');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T;
  } catch {
    throw new HttpError(400, 'Malformed JSON');
  }
}

/**
 * Guard every mutating route.
 *
 * Compared with `timingSafeEqual` rather than `===`: a plain comparison leaks
 * how much of the token was correct through its timing, which over many
 * attempts is enough to recover it.
 */
export function requireToken(req: IncomingMessage): void {
  if (!config.token) throw new HttpError(500, 'CONTROL_TOKEN is not configured');
  const given = req.headers['x-control-token'];
  if (typeof given !== 'string') throw new HttpError(401, 'Missing control token');

  const a = Buffer.from(given);
  const b = Buffer.from(config.token);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new HttpError(401, 'Invalid control token');
  }
}
