import { useCallback, useEffect, useState } from 'react';
import { getState, hasToken, setToken, type State } from './api.js';
import { Uploads } from './Uploads.js';
import { Playlist } from './Playlist.js';
import { Broadcast } from './Broadcast.js';

export function App() {
  const [authed, setAuthed] = useState(hasToken());
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setState(await getState());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!authed) return;
    void refresh();
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [authed, refresh]);

  if (!authed) {
    return (
      <form
        className="login"
        onSubmit={(e) => {
          e.preventDefault();
          const input = new FormData(e.currentTarget).get('token');
          setToken(String(input ?? ''));
          setAuthed(true);
        }}
      >
        <h1>QuranBroadcast</h1>
        <input name="token" type="password" placeholder="Control token" autoFocus />
        <button type="submit">Enter</button>
      </form>
    );
  }

  return (
    <main>
      <h1>QuranBroadcast</h1>
      {error && <p className="error">{error}</p>}
      {state && (
        <>
          <Broadcast state={state} onChange={refresh} />
          <Playlist state={state} onChange={refresh} />
          <Uploads state={state} onChange={refresh} />
        </>
      )}
    </main>
  );
}
