import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, readJson, requireToken, sendJson } from '../http.js';
import { beginUpload, writeChunk, finishUpload, deleteUpload } from '../uploads.js';

export async function handleUploads(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL
): Promise<boolean> {
  const method = req.method ?? 'GET';
  const path = url.pathname;

  if (path === '/api/uploads' && method === 'POST') {
    requireToken(req);
    const body = await readJson<{ filename?: string; size?: number }>(req);
    if (typeof body.filename !== 'string') throw new HttpError(400, 'filename is required');
    sendJson(res, 200, await beginUpload(body.filename, Number(body.size)));
    return true;
  }

  const chunk = /^\/api\/uploads\/([\w-]+)$/.exec(path);
  if (chunk && method === 'PUT') {
    requireToken(req);
    const offset = Number(url.searchParams.get('offset'));
    if (!Number.isFinite(offset) || offset < 0) {
      throw new HttpError(400, 'offset must be a non-negative number');
    }
    sendJson(res, 200, await writeChunk(chunk[1]!, offset, req));
    return true;
  }

  const finish = /^\/api\/uploads\/([\w-]+)\/finish$/.exec(path);
  if (finish && method === 'POST') {
    requireToken(req);
    sendJson(res, 200, { upload: await finishUpload(finish[1]!) });
    return true;
  }

  const remove = /^\/api\/uploads\/(.+)$/.exec(path);
  if (remove && method === 'DELETE') {
    requireToken(req);
    await deleteUpload(decodeURIComponent(remove[1]!));
    sendJson(res, 200, { deleted: true });
    return true;
  }

  return false;
}
