import { useEffect, useState } from 'react';
import { connectors, setConnectorEnabled } from '../api';
import type { ConnectorSettings } from '../../../src/connectors/types';

export function Connectors() {
  const [items, setItems] = useState<ConnectorSettings[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError(''); setItems(null);
    void connectors(controller.signal).then(value => {
      if (!controller.signal.aborted) setItems(value);
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not read connectors.');
    });
    return () => controller.abort();
  }, [attempt]);
  return <section aria-label="Connectors">
    {error ? <><p role="alert">{error}</p><button type="button" className="btn btn-secondary" onClick={() => setAttempt(value => value + 1)}>Retry</button></>
      : items === null ? <p role="status">Loading connectors…</p>
      : items.length === 0 ? <p>No connectors available.</p>
      : <ul className="connector-list">{items.map(connector => <li key={connector.id}>
        <section className="connector-card" aria-labelledby={`connector-${connector.id}`}>
          <h3 id={`connector-${connector.id}`}>{connector.name}</h3>
          <p>{connector.description}</p>
          {connector.settings.length ? <dl>{connector.settings.map(setting => <div key={setting.label}><dt>{setting.label}</dt><dd>{setting.value}</dd></div>)}</dl>
            : <p className="muted small">No settings.</p>}
          {connector.enabled !== undefined && <button type="button" className={`btn ${connector.enabled ? 'btn-secondary' : 'btn-primary'}`} onClick={async () => {
            try { await setConnectorEnabled(connector.id, !connector.enabled); setAttempt(value => value + 1); }
            catch (cause) { setError(cause instanceof Error ? cause.message : 'The connector could not be changed.'); }
          }}>{connector.enabled ? 'Turn off' : 'Turn on'}</button>}
        </section>
      </li>)}</ul>}
  </section>;
}
