export interface MediaParams {
  codec: string;
  width: number;
  height: number;
  fps: string;
  pixFmt: string;
  durationMs: number;
}

export interface Upload {
  name: string;
  bytes: number;
  params: MediaParams;
  uploadedAt: number;
}

export interface BroadcastStatus {
  running: boolean;
  wanted: boolean;
  startedAt: number | null;
  restarts: number;
  lastError: string | null;
  playlist: string[];
}

/** Where the stream key comes from. Never the key itself. */
export type KeySource = 'env' | 'stored' | 'none';

export interface State {
  uploads: Upload[];
  playlist: string[];
  broadcast: BroadcastStatus;
  keySource: KeySource;
  freeBytes: number;
}

let token = sessionStorage.getItem('token') ?? '';
export const setToken = (t: string) => {
  token = t;
  sessionStorage.setItem('token', t);
};
export const hasToken = () => Boolean(token);

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { ...(init.headers ?? {}), 'x-control-token': token },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? res.statusText);
  return body as T;
}

export const getState = () => call<State>('/api/state');

export const savePlaylist = (playlist: string[]) =>
  call<{ playlist: string[] }>('/api/playlist', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ playlist }),
  });

export const startStream = () =>
  call<{ broadcast: BroadcastStatus }>('/api/stream/start', { method: 'POST' });

export const stopStream = () =>
  call<{ broadcast: BroadcastStatus }>('/api/stream/stop', { method: 'POST' });

/** Write-only: the key is never read back, only replaced or cleared. */
export const saveStreamKey = (key: string | null) =>
  call<{ keySource: KeySource }>('/api/stream/key', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key }),
  });

export const deleteUpload = (name: string) =>
  call<{ deleted: boolean }>(`/api/uploads/${encodeURIComponent(name)}`, { method: 'DELETE' });

/**
 * Upload in chunks, reporting progress.
 *
 * 8 MB chunks: large enough that per-request overhead is irrelevant on a
 * multi-GB file, small enough that a dropped connection costs little and the
 * progress bar moves often enough to look alive.
 */
const CHUNK = 8 * 1024 * 1024;

export async function uploadFile(
  file: File,
  onProgress: (fraction: number) => void
): Promise<Upload> {
  const { id } = await call<{ id: string; offset: number }>('/api/uploads', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ filename: file.name, size: file.size }),
  });

  let offset = 0;
  while (offset < file.size) {
    const slice = file.slice(offset, offset + CHUNK);
    const r = await call<{ offset: number; done: boolean }>(
      `/api/uploads/${id}?offset=${offset}`,
      { method: 'PUT', body: slice }
    );
    offset = r.offset;
    onProgress(offset / file.size);
  }

  const { upload } = await call<{ upload: Upload }>(`/api/uploads/${id}/finish`, {
    method: 'POST',
  });
  return upload;
}
