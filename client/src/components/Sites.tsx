import { useEffect, useState } from 'react';
import { addSiteDomain, deleteSite, removeSiteDomain, saveSitesAddress, setSiteOnline, sitesPage } from '../api';
import type { PublicSite, SitesPage } from '../../../src/sites/types';

/** Runs one change, shows why it failed, and reads the page again when it worked. */
function useChange(onDone: () => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await work(); onDone(); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The change could not be saved.'); return false; }
    finally { setBusy(false); }
  };
  return { busy, error, act };
}

function AddressForm({ saved, onDone }: { saved: string; onDone: () => void }) {
  const [value, setValue] = useState(saved), { busy, error, act } = useChange(onDone);
  return <form className="repository-form" onSubmit={event => { event.preventDefault(); void act(() => saveSitesAddress(value)); }}>
    <label>Shared address<input className="input" value={value} disabled={busy} placeholder="*-draken.example.com" onChange={event => setValue(event.target.value)} />
      <span className="muted small">* is the site’s name.</span></label>
    {error && <p role="alert">{error}</p>}
    <div className="repository-actions"><button className="btn btn-primary" type="submit" disabled={busy || value.trim() === saved}>Save</button></div>
  </form>;
}

function SiteSettings({ site, onDone }: { site: PublicSite; onDone: () => void }) {
  const [domain, setDomain] = useState(''), { busy, error, act } = useChange(onDone);
  return <div className="repository-form">
    {!!site.domains.length && <ul className="site-domains">{site.domains.map(name => <li key={name}>
      <a href={`https://${name}`} target="_blank" rel="noreferrer">{name}</a>
      <button className="btn btn-secondary" type="button" disabled={busy} aria-label={`Remove ${name}`} onClick={() => void act(() => removeSiteDomain(site.name, name))}>Remove</button>
    </li>)}</ul>}
    <form onSubmit={event => { event.preventDefault(); void act(() => addSiteDomain(site.name, domain)).then(saved => { if (saved) setDomain(''); }); }}>
      <label>Own domain<input className="input" value={domain} disabled={busy} required placeholder="cafe.com" onChange={event => setDomain(event.target.value)} /></label>
      <div className="repository-actions"><button className="btn btn-secondary" type="submit" disabled={busy}>Add domain</button></div>
    </form>
    {error && <p role="alert">{error}</p>}
    <div className="repository-actions">
      <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void act(() => setSiteOnline(site.name, !site.online))}>{site.online ? 'Take down' : 'Put online'}</button>
      <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => { if (window.confirm(`Delete the site ${site.name} and its files?`)) void act(() => deleteSite(site.name)); }}>Delete</button>
    </div>
  </div>;
}

/** Public websites: the shared address, and each site with its own domains. */
export function Sites() {
  const [page, setPage] = useState<SitesPage | null>(null), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void sitesPage(controller.signal).then(value => { if (!controller.signal.aborted) { setPage(value); setError(''); } })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not read the sites.'); });
    return () => controller.abort();
  }, [attempt]);
  const reload = () => setAttempt(value => value + 1);
  return <section aria-label="Sites">
    {error && <><p role="alert">{error}</p><button type="button" className="btn btn-secondary" onClick={reload}>Retry</button></>}
    {page === null && !error && <p role="status">Loading sites…</p>}
    {page && <>
      {!page.port && <p role="status">Off. Set DRAKEN_SITES_PORT and restart Draken to serve sites.</p>}
      <AddressForm key={page.address} saved={page.address} onDone={reload} />
      {page.sites.length ? <ul className="repository-list">{page.sites.map(site => <li key={site.name}>
        <section aria-labelledby={`site-${site.name}`}><details>
          <summary><h3 id={`site-${site.name}`}>{site.name}</h3><span className="muted small">{[...(site.online ? [] : ['Taken down']), site.url.replace('https://', ''), ...site.domains].filter(Boolean).join(' · ')}</span></summary>
          <SiteSettings site={site} onDone={reload} />
        </details></section>
      </li>)}</ul> : <p className="muted">No sites yet. A run publishes one at a publish block of its workflow.</p>}
    </>}
  </section>;
}
