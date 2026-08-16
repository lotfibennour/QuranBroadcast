import { resolve } from 'node:path';

/**
 * Server configuration, read from the environment once at startup.
 *
 * The stream key never leaves this module as part of any response: routes ask
 * for a finished RTMP URL, never for the key itself. The panel is told whether
 * a key exists, never what it is.
 */

const dataDir = resolve(process.env.DATA_DIR ?? './data');

export const config = {
  dataDir,
  uploadsDir: resolve(dataDir, 'uploads'),
  port: Number(process.env.PORT ?? 8080),
  token: process.env.CONTROL_TOKEN || null,

  /** Whether a stream key is configured — safe to report to the UI. */
  hasStreamKey(): boolean {
    return Boolean(process.env.YOUTUBE_STREAM_KEY);
  },

  /** The full ingest URL. Never returned in an HTTP response. */
  rtmpUrl(): string {
    const key = process.env.YOUTUBE_STREAM_KEY;
    if (!key) throw new Error('YOUTUBE_STREAM_KEY is not configured');
    const base = process.env.RTMP_INGEST_URL ?? 'rtmp://a.rtmp.youtube.com/live2';
    return `${base.replace(/\/$/, '')}/${key}`;
  },
};
