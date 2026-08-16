import { useState } from 'react';
import { savePlaylist, type State } from './api.js';

export function Playlist({ state, onChange }: { state: State; onChange: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const { playlist, uploads, broadcast } = state;

  const commit = async (next: string[]) => {
    setError(null);
    try {
      await savePlaylist(next);
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const move = (i: number, by: number) => {
    const next = [...playlist];
    const j = i + by;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    void commit(next);
  };

  const unused = uploads.filter((u) => !playlist.includes(u.name));

  return (
    <section className="card">
      <h2>Playlist</h2>
      {broadcast.wanted && (
        <p className="warn">Changes apply the next time the stream starts.</p>
      )}
      {error && <p className="error">{error}</p>}

      {playlist.length === 0 ? (
        <p>Empty — add a recording below.</p>
      ) : (
        <ol>
          {playlist.map((name, i) => (
            <li key={`${name}-${i}`}>
              <span>{name}</span>
              <button onClick={() => move(i, -1)} disabled={i === 0}>
                ↑
              </button>
              <button onClick={() => move(i, 1)} disabled={i === playlist.length - 1}>
                ↓
              </button>
              <button onClick={() => void commit(playlist.filter((_, k) => k !== i))}>
                Remove
              </button>
            </li>
          ))}
        </ol>
      )}

      {unused.length > 0 && (
        <p className="adders">
          Add:{' '}
          {unused.map((u) => (
            <button key={u.name} onClick={() => void commit([...playlist, u.name])}>
              {u.name}
            </button>
          ))}
        </p>
      )}
    </section>
  );
}
