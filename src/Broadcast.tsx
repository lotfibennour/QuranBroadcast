import { useState } from 'react';
import { startStream, stopStream, type State } from './api.js';

function uptime(since: number | null): string {
  if (!since) return '—';
  const s = Math.floor((Date.now() - since) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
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

      {!state.hasStreamKey && <p className="warn">No stream key configured on the server.</p>}
      {broadcast.lastError && <p className="error">{broadcast.lastError}</p>}
      {error && <p className="error">{error}</p>}

      {broadcast.wanted ? (
        <button disabled={busy} onClick={() => void act(stopStream)}>
          Stop
        </button>
      ) : (
        <button
          disabled={busy || !state.playlist.length || !state.hasStreamKey}
          onClick={() => void act(startStream)}
        >
          Start
        </button>
      )}
    </section>
  );
}
