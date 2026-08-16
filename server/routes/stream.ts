import type { IncomingMessage, ServerResponse } from 'node:http';
import { requireToken, sendJson } from '../http.js';
import { broadcaster } from '../broadcast.js';

export async function handleStream(
  req: IncomingMessage,
  res: ServerResponse,
  path: string
): Promise<boolean> {
  if ((req.method ?? 'GET') !== 'POST') return false;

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
