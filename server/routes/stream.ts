import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, readJson, requireToken, sendJson } from '../http.js';
import { broadcaster } from '../broadcast.js';
import { clearKey, keySource, saveKey } from '../streamKey.js';

export async function handleStream(
  req: IncomingMessage,
  res: ServerResponse,
  path: string
): Promise<boolean> {
  if ((req.method ?? 'GET') !== 'POST') return false;

  /*
   * Set or clear the stream key. Write-only: the response says where the key
   * now comes from, never what it is.
   */
  if (path === '/api/stream/key') {
    requireToken(req);
    const body = await readJson<{ key?: unknown }>(req);

    if (body.key === null || body.key === '') {
      await clearKey();
      return sendJson(res, 200, { keySource: await keySource() }), true;
    }

    if (typeof body.key !== 'string') throw new HttpError(400, 'key must be a string');

    /*
     * A YouTube key is dash-separated alphanumerics. Constraining the shape
     * keeps anything strange out of the argv entry the URL is built into, and
     * catches a pasted whole URL — a common mistake — with a useful message.
     */
    const key = body.key.trim();
    if (!/^[\w-]{8,128}$/.test(key)) {
      throw new HttpError(
        400,
        'That does not look like a stream key. Paste only the key itself, ' +
          'not the full RTMP URL.'
      );
    }

    await saveKey(key);
    return sendJson(res, 200, { keySource: await keySource() }), true;
  }

  if (path === '/api/stream/start') {
    requireToken(req);
    await broadcaster.start();
    sendJson(res, 200, { broadcast: broadcaster.status() });
    return true;
  }

  if (path === '/api/stream/stop') {
    requireToken(req);
    await broadcaster.stop();
    sendJson(res, 200, { broadcast: broadcaster.status() });
    return true;
  }

  return false;
}
