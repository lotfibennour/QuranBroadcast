import { spawn } from 'node:child_process';

/**
 * Read a file's video parameters with ffprobe.
 *
 * Concatenating with `-c copy` requires every input to share codec, geometry,
 * framerate and pixel format. Mismatches do not fail loudly — they produce
 * timestamp discontinuities that a viewer sees as a broken stream — so files
 * are checked on arrival instead.
 */

export interface MediaParams {
  codec: string;
  width: number;
  height: number;
  /** Kept as ffprobe's rational string, e.g. "30/1", to avoid float drift. */
  fps: string;
  pixFmt: string;
  durationMs: number;
}

export function probe(path: string): Promise<MediaParams> {
  return new Promise((res, rej) => {
    const p = spawn('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,r_frame_rate,pix_fmt',
      '-show_entries', 'format=duration',
      '-of', 'json',
      path,
    ]);

    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', () => rej(new Error('ffprobe is not installed or not on PATH')));

    p.on('close', (code) => {
      if (code !== 0) return rej(new Error(`ffprobe failed: ${err.trim()}`));

      let parsed: {
        streams?: {
          codec_name?: string;
          width?: number;
          height?: number;
          r_frame_rate?: string;
          pix_fmt?: string;
        }[];
        format?: { duration?: string };
      };
      try {
        parsed = JSON.parse(out);
      } catch {
        return rej(new Error('ffprobe returned malformed JSON'));
      }

      const s = parsed.streams?.[0];
      if (!s) return rej(new Error('File has no video stream'));

      const seconds = Number(parsed.format?.duration);
      res({
        codec: String(s.codec_name),
        width: Number(s.width),
        height: Number(s.height),
        fps: String(s.r_frame_rate),
        pixFmt: String(s.pix_fmt),
        durationMs: Number.isFinite(seconds) ? Math.round(seconds * 1000) : 0,
      });
    });
  });
}

/** `null` when the two can be concatenated; otherwise the first mismatch. */
export function paramsMatch(a: MediaParams, b: MediaParams): string | null {
  if (a.codec !== b.codec) return `codec ${b.codec} does not match ${a.codec}`;
  if (a.width !== b.width || a.height !== b.height) {
    return `resolution ${b.width}×${b.height} does not match ${a.width}×${a.height}`;
  }
  if (a.fps !== b.fps) return `framerate ${b.fps} does not match ${a.fps}`;
  if (a.pixFmt !== b.pixFmt) return `pixel format ${b.pixFmt} does not match ${a.pixFmt}`;
  return null;
}
