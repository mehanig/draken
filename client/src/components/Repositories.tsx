import { useEffect, useState } from 'react';
import { factoryRepositories, removeFactoryRepository, saveFactoryRepository } from '../api';
import type { FactoryRepository } from '../../../src/factory/workspace-types';

const empty = { path: '', remote: '', envFile: '', scriptEnvFile: '' };

/** One repository's settings. The folder names the repository, so it can be typed only when adding one. */
function RepositoryForm({ saved, onDone }: { saved?: FactoryRepository; onDone: () => void }) {
  const [value, setValue] = useState(saved || empty), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const field = (key: keyof typeof empty) => ({ className: 'input', value: value[key], disabled: busy,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setValue(current => ({ ...current, [key]: event.target.value })) });
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await work(); if (!saved) setValue(empty); onDone(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The repository could not be saved.'); }
    finally { setBusy(false); }
  };
  return <form className="repository-form" onSubmit={event => { event.preventDefault(); void act(() => saveFactoryRepository(value)); }}>
    {!saved && <label>Folder<input {...field('path')} required placeholder="/home/you/code/project" /></label>}
    <label>GitHub address<input {...field('remote')} placeholder="https://github.com/you/project.git" /></label>
    <label>Credentials file for the agent<input {...field('envFile')} placeholder="Optional" /></label>
    <label>Credentials file for script blocks<input {...field('scriptEnvFile')} placeholder="Optional" /></label>
    {error && <p role="alert">{error}</p>}
    <div className="repository-actions">
      <button className="btn btn-primary" type="submit" disabled={busy}>{saved ? 'Save' : 'Add repository'}</button>
      {saved && <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void act(() => removeFactoryRepository(saved.path))}>Remove</button>}
    </div>
  </form>;
}

/** The repositories Factory runs workflows in: one line each, opened to change its settings. */
export function Repositories() {
  const [items, setItems] = useState<FactoryRepository[] | null>(null), [error, setError] = useState(''), [attempt, setAttempt] = useState(0), [adding, setAdding] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void factoryRepositories(controller.signal).then(value => { if (!controller.signal.aborted) { setItems(value); setError(''); } })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not read repositories.'); });
    return () => controller.abort();
  }, [attempt]);
  const reload = () => setAttempt(value => value + 1);
  return <section aria-label="Repositories">
    {error && <><p role="alert">{error}</p><button type="button" className="btn btn-secondary" onClick={reload}>Retry</button></>}
    {items === null && !error && <p role="status">Loading repositories…</p>}
    {items && <>
      <ul className="repository-list">{items.map(repository => <li key={repository.path}>
        <section aria-labelledby={`repository-${repository.path}`}><details>
          <summary><h3 id={`repository-${repository.path}`}>{repository.name}</h3><span className="muted small">{repository.path}</span></summary>
          <RepositoryForm saved={repository} onDone={reload} />
        </details></section>
      </li>)}</ul>
      <button type="button" className="btn btn-secondary" aria-expanded={adding} onClick={() => setAdding(value => !value)}>{adding ? 'Cancel' : '+ Add repository'}</button>
      {adding && <section className="repository-add" aria-label="Add a repository"><RepositoryForm onDone={() => { setAdding(false); reload(); }} /></section>}
    </>}
  </section>;
}
