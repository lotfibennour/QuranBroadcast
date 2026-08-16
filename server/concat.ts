import { access, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from './config.js';
import { uploadPath } from './uploads.js';
import { HttpError } from './http.js';

/**
 * Build the list file FFmpeg's concat demuxer reads.
 *
 * Regenerated at every start rather than kept in sync: it is derived state, and
 * deriving it once at the only moment it is read is simpler than maintaining it.
 *
 * Single quotes inside a path would end the quoted string and let the rest be
 * read as directives, so they are escaped in the form the demuxer expects
 * (`'\''`). Upload names are already sanitised to exclude quotes, making this
 * belt-and-braces rather than the only guard.
 */
export async function writeConcatList(names: string[]): Promise<string> {
  if (!names.length) throw new HttpError(400, 'The playlist is empty');

  const lines: string[] = [];
  for (const name of names) {
    const path = uploadPath(name);
    try {
      await access(path);
    } catch {
      throw new HttpError(400, `${name} is in the playlist but is not uploaded`);
    }
    lines.push(`file '${path.replace(/'/g, "'\\''")}'`);
  }

  await mkdir(config.dataDir, { recursive: true });
  const listPath = resolve(config.dataDir, 'concat.txt');
  await writeFile(listPath, lines.join('\n') + '\n');
  return listPath;
}
