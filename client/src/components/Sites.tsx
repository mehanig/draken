import { useEffect, useState } from 'react';
import { addSiteDomain, deleteSite, discardSiteVersion, publishSite, removeSiteDomain, saveSitesAddress, saveSitesModel, setSiteOnline, sitePreview, sitesPage } from '../api';
import type { PublicSite, SitesPage } from '../../../src/sites/types';
import '../styles/settings.css';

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
    <div className="repository-actions"><button className="btn btn-primary" type="submit" disabled={busy || value.trim() === saved} aria-label="Save address">Save</button></div>
  </form>;
}

function ModelForm({ saved, configured, onDone }: { saved: string; configured: string; onDone: () => void }) {
  const [value, setValue] = useState(saved), { busy, error, act } = useChange(onDone);
  return <form className="repository-form" onSubmit={event => { event.preventDefault(); void act(() => saveSitesModel(value.trim())); }}>
    <label>Model that builds sites<input className="input" value={value} disabled={busy} placeholder={configured} onChange={event => setValue(event.target.value)} />
      <span className="muted small">As provider/model. Empty: {configured}.</span></label>
    {error && <p role="alert">{error}</p>}
    <div className="repository-actions"><button className="btn btn-primary" type="submit" disabled={busy || value.trim() === saved} aria-label="Save model">Save</button></div>
  </form>;
}

/** What the public sees of the site now, in a few words; empty when it is simply online. */
const stateOf = (site: PublicSite) => site.waitingSince ? (site.publishedAt ? 'New version waits for you' : 'Waits for you') : site.online ? '' : 'Taken down';

/** Where the public sees the site: its own domain when it has one, otherwise its name at the shared address. Empty while the
 * public sees nothing of it. */
const publicAddress = (site: PublicSite) => site.publishedAt && site.online ? (site.domains[0] ? `https://${site.domains[0]}` : site.url) : '';

function SiteSettings({ site, onDone }: { site: PublicSite; onDone: () => void }) {
  const [domain, setDomain] = useState(''), { busy, error, act } = useChange(onDone), address = publicAddress(site);
  // The tab is opened at the click, so the browser allows it, and is cut off from this page before the site is loaded into it.
  const preview = () => { const tab = window.open('about:blank', '_blank'); if (tab) tab.opener = null; void act(async () => { try { const { path } = await sitePreview(site.name); if (tab) tab.location.href = path; } catch (cause) { tab?.close(); throw cause; } }); };
  return <div className="repository-form">
    <div className="repository-actions">
      {site.waitingSince && <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void act(() => publishSite(site.name))}>{site.publishedAt ? 'Publish new version' : 'Publish'}</button>}
      {/* A site the public sees is looked at where the public sees it. A version that waits, or a site that is taken down, is shown privately. */}
      {address && !site.waitingSince ? <a className="btn btn-secondary" href={address} target="_blank" rel="noreferrer">Look at it</a>
        : <button className="btn btn-secondary" type="button" disabled={busy} onClick={preview}>{site.waitingSince && site.publishedAt ? 'Look at new version' : 'Look at it'}</button>}
      {site.waitingSince && site.publishedAt && <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void act(() => discardSiteVersion(site.name))}>Discard new version</button>}
    </div>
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
      {site.publishedAt && <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void act(() => setSiteOnline(site.name, !site.online))}>{site.online ? 'Take down' : 'Put online'}</button>}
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
      <ModelForm key={`model ${page.model}`} saved={page.model} configured={page.defaultModel} onDone={reload} />
      {page.sites.length ? <ul className="repository-list">{page.sites.map(site => <li key={site.name}>
        <section aria-labelledby={`site-${site.name}`}><details>
          <summary><h3 id={`site-${site.name}`}>{site.name}</h3><span className="muted small">{[stateOf(site), site.url.replace('https://', ''), ...site.domains].filter(Boolean).join(' · ')}</span></summary>
          <SiteSettings site={site} onDone={reload} />
        </details></section>
      </li>)}</ul> : <p className="muted">No sites yet. A run hands one over at a publish block of its workflow.</p>}
    </>}
  </section>;
}
