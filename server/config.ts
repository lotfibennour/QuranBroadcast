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

};

/*
 * The stream key deliberately does not live here — see streamKey.ts. It can
 * come from the environment or from disk, which makes reading it async, and a
 * synchronous config object would invite callers to reach for a stale copy.
 */
