import { useState } from 'react';
import { deleteUpload, uploadFile, type State } from './api.js';

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`;
const mb = (n: number) => `${(n / 1024 ** 2).toFixed(0)} MB`;

export function Uploads({ state, onChange }: { state: State; onChange: () => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    try {
      // Serial: these are large files and parallel uploads would only make each
      // slower while competing for the same disk.
      for (const file of Array.from(files)) {
        setCurrent(file.name);
        setProgress(0);
        await uploadFile(file, setProgress);
      }
      onChange();
    } catch (e) {
      setError((e as Error).message);
      onChange();
    } finally {
      setProgress(null);
      setCurrent(null);
    }
  };

  return (
    <section className="card">
      <h2>Recordings</h2>
      <p>{gb(state.freeBytes)} free</p>

      <input
        type="file"
        accept="video/mp4"
        multiple
        disabled={progress !== null}
        onChange={(e) => void send(e.currentTarget.files)}
      />
      {progress !== null && (
        <>
          <p className="warn">{current}</p>
          <progress value={progress} max={1} />
        </>
      )}
      {error && <p className="error">{error}</p>}

      <ul>
        {state.uploads.map((u) => (
          <li key={u.name}>
            <span>{u.name}</span>
            <small>
              {u.params.width}×{u.params.height} · {mb(u.bytes)} ·{' '}
              {Math.round(u.params.durationMs / 1000)}s
            </small>
            <button
              disabled={state.playlist.includes(u.name)}
              title={state.playlist.includes(u.name) ? 'In the playlist' : ''}
              onClick={() => void deleteUpload(u.name).then(onChange)}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
