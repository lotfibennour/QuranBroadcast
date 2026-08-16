import { spawn, type ChildProcess } from 'node:child_process';
import { loadPlaylist } from './playlist.js';
import { writeConcatList } from './concat.js';
import { rtmpUrl } from './streamKey.js';
import { HttpError } from './http.js';

/**
 * Owns the one FFmpeg process that pushes the loop to YouTube.
 *
 * There is exactly one watchdog here: is the process alive? That is the whole
 * health model, and it is deliberately thinner than a live renderer needs. With
 * no renderer there is nothing that can drift out of sync with the audio — the
 * audio is inside the file — so frame counters, A/V tracking and filler frames
 * have nothing to protect against.
 */

export interface BroadcastStatus {
  running: boolean;
  /** Whether the operator has asked for a stream, independent of process health. */
  wanted: boolean;
  startedAt: number | null;
  restarts: number;
  lastError: string | null;
  playlist: string[];
}

/** Backoff between restarts, so a permanent failure does not spin. */
const RESTART_DELAY_MS = 5000;

function ffmpegArgs(listPath: string, url: string): string[] {
  return [
    '-hide_banner',
    '-loglevel', 'warning',

    // Pace at real time. Without this FFmpeg pushes as fast as it can read and
    // the ingest rejects the feed.
    '-re',

    // Repeat the playlist forever. Verified to keep output timestamps
    // monotonic across the loop boundary — see scripts/test-loop.mjs.
    '-stream_loop', '-1',

    '-f', 'concat',
    '-safe', '0',
    '-i', listPath,

    // Remux, never re-encode. This is the entire reason the project exists:
    // the files already carry the finished picture and sound.
    '-c', 'copy',

    '-f', 'flv',
    url,
  ];
}

class Broadcaster {
  private child: ChildProcess | null = null;
  private wanted = false;
  private startedAt: number | null = null;
  private restarts = 0;
  private lastError: string | null = null;
  private playlist: string[] = [];
  private restartTimer: NodeJS.Timeout | null = null;

  async start(): Promise<void> {
    if (this.wanted) throw new HttpError(409, 'Already streaming');

    this.playlist = await loadPlaylist();
    // Throws a 400 naming the problem if the playlist is empty or incomplete.
    const listPath = await writeConcatList(this.playlist);

    let url: string;
    try {
      url = await rtmpUrl();
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }

    this.wanted = true;
    this.restarts = 0;
    this.lastError = null;
    this.spawn(listPath, url);
  }

  private spawn(listPath: string, url: string): void {
    const child = spawn('ffmpeg', ffmpegArgs(listPath, url), {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    this.child = child;
    this.startedAt = Date.now();

    // Keep only the tail: FFmpeg can emit a great deal of warning output over
    // days, and only the most recent lines explain a failure.
    let tail = '';
    child.stderr?.on('data', (d: Buffer) => {
      tail = (tail + d.toString()).slice(-4000);
    });

    child.on('error', (err) => {
      this.lastError = err.message;
    });

    child.on('close', (code, signal) => {
      this.child = null;
      this.startedAt = null;
      if (!this.wanted) return;

      this.lastError =
        `FFmpeg exited (${signal ?? code}). ` + (tail.trim().split('\n').at(-1) ?? '');
      this.restarts++;

      // Rebuild the list on restart: an upload may have been deleted while the
      // stream was down, and a stale list would fail the same way forever.
      this.restartTimer = setTimeout(() => {
        void (async () => {
          if (!this.wanted) return;
          try {
            this.playlist = await loadPlaylist();
            const fresh = await writeConcatList(this.playlist);
            this.spawn(fresh, url);
          } catch (err) {
            this.lastError = (err as Error).message;
            this.wanted = false;
          }
        })();
      }, RESTART_DELAY_MS);
    });
  }

  async stop(): Promise<void> {
    this.wanted = false;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }

    const child = this.child;
    if (!child) return;

    await new Promise<void>((res) => {
      const done = setTimeout(() => {
        child.kill('SIGKILL');
        res();
      }, 5000);
      child.once('close', () => {
        clearTimeout(done);
        res();
      });
      child.kill('SIGTERM');
    });

    this.child = null;
    this.startedAt = null;
  }

  status(): BroadcastStatus {
    return {
      running: this.child !== null,
      wanted: this.wanted,
      startedAt: this.startedAt,
      restarts: this.restarts,
      lastError: this.lastError,
      playlist: this.playlist,
    };
  }
}

export const broadcaster = new Broadcaster();
