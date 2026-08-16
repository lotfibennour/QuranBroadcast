import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, readJson, requireToken, sendJson } from '../http.js';
import { loadPlaylist, savePlaylist } from '../playlist.js';
import { listUploads } from '../uploads.js';

export async function handlePlaylist(
  req: IncomingMessage,
  res: ServerResponse,
  path: string
): Promise<boolean> {
  if (path !== '/api/playlist' || (req.method ?? 'GET') !== 'PUT') return false;

  requireToken(req);
  const body = await readJson<{ playlist?: unknown }>(req);
  if (!Array.isArray(body.playlist)) throw new HttpError(400, 'playlist must be an array');

  const names = body.playlist.filter((n): n is string => typeof n === 'string');

  /*
   * Refuse names with no upload behind them. The playlist module deliberately
   * does not check this, and a broken entry would otherwise surface much later
   * as a failed start.
   */
  const known = new Set((await listUploads()).map((u) => u.name));
  const missing = names.filter((n) => !known.has(n));
  if (missing.length) throw new HttpError(400, `Not uploaded: ${missing.join(', ')}`);

  await savePlaylist(names);
  sendJson(res, 200, { playlist: await loadPlaylist() });
  return true;
}
