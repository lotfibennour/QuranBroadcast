import { useState } from 'react';
import { saveStreamKey, startStream, stopStream, type State } from './api.js';

function uptime(since: number | null): string {
  if (!since) return '—';
  const s = Math.floor((Date.now() - since) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
}

/**
 * Set or replace the stream key.
 *
 * The key is never read back from the server, so there is nothing to prefill —
 * the field shows only whether one is set. When it comes from the environment
 * it cannot be changed here, which is deliberate: the safer source wins.
 */
function StreamKey({ state, onChange }: { state: State; onChange: () => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  if (state.keySource === 'env') {
    return <p className="warn">Stream key is set from the environment.</p>;
  }

  const submit = async (key: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await saveStreamKey(key);
      setValue('');
      setOpen(false);
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (state.keySource === 'stored' && !open) {
    return (
      <p className="warn">
        Stream key is set.{' '}
        <button onClick={() => setOpen(true)}>Replace</button>{' '}
        <button onClick={() => void submit(null)} disabled={busy}>
          Clear
        </button>
      </p>
    );
  }

  return (
    <form
      className="keyform"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(value);
      }}
    >
      <label htmlFor="streamkey">YouTube stream key</label>
      <input
        id="streamkey"
        type="password"
        value={value}
        placeholder="xxxx-xxxx-xxxx-xxxx-xxxx"
        autoComplete="off"
        onChange={(e) => setValue(e.currentTarget.value)}
      />
      <button type="submit" disabled={busy || !value.trim()}>
        Save
      </button>
      {state.keySource === 'stored' && (
        <button type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      )}
      {error && <p className="error">{error}</p>}
      <p className="warn">
        Sent over this connection and stored on the server. Use HTTPS or a
        trusted network.
      </p>
    </form>
  );
}

export function Broadcast({ state, onChange }: { state: State; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { broadcast } = state;

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>Broadcast</h2>
      <dl>
        <dt>Status</dt>
        <dd>{broadcast.running ? 'live' : broadcast.wanted ? 'restarting' : 'stopped'}</dd>
        <dt>Uptime</dt>
        <dd>{uptime(broadcast.startedAt)}</dd>
        <dt>Restarts</dt>
        <dd>{broadcast.restarts}</dd>
      </dl>

      <StreamKey state={state} onChange={onChange} />

      {broadcast.lastError && <p className="error">{broadcast.lastError}</p>}
      {error && <p className="error">{error}</p>}

      {broadcast.wanted ? (
        <button disabled={busy} onClick={() => void act(stopStream)}>
          Stop
        </button>
      ) : (
        <button
          disabled={busy || !state.playlist.length || state.keySource === 'none'}
          onClick={() => void act(startStream)}
        >
          Start
        </button>
      )}
    </section>
  );
}
