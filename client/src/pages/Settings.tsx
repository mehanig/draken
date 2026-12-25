import { linkClick } from '../navigation';
import { Connectors } from '../components/Connectors';
import { Repositories } from '../components/Repositories';
import { Sites } from '../components/Sites';
import '../styles/settings.css';
import { InfoDisclosure } from '../components/InfoDisclosure';
import { useEffect, useState } from 'react';
import { autoIndexSettings, setAutoIndex } from '../api';
import type { AutoIndexSettings } from '../types';
import { AutomaticProgress } from '../components/AutomaticPreparation';
import { AgentSources } from '../components/AgentSources';
import { SetupPanel } from '../components/SetupPanel';
import { PreparationUsageDashboard } from '../components/PreparationUsage';

export function Settings({ tab, navigate }: { tab: 'general' | 'connectors' | 'repositories' | 'sites'; navigate: (path: string) => void }) {
  return <main className="settings-page" aria-labelledby="settings-title">
    <h1 id="settings-title">Settings</h1>
    <nav className="section-tabs" aria-label="Settings sections">
      <a href="/settings" onClick={event => linkClick(event, navigate, '/settings')} aria-current={tab === 'general' ? 'page' : undefined}>General</a>
      <a href="/settings/connectors" onClick={event => linkClick(event, navigate, '/settings/connectors')} aria-current={tab === 'connectors' ? 'page' : undefined}>Connectors</a>
      <a href="/settings/repositories" onClick={event => linkClick(event, navigate, '/settings/repositories')} aria-current={tab === 'repositories' ? 'page' : undefined}>Repositories</a>
      <a href="/settings/sites" onClick={event => linkClick(event, navigate, '/settings/sites')} aria-current={tab === 'sites' ? 'page' : undefined}>Sites</a>
    </nav>
    {tab === 'connectors' ? <Connectors /> : tab === 'repositories' ? <Repositories /> : tab === 'sites' ? <Sites /> : <GeneralSettings />}
  </main>;
}

function GeneralSettings() {
  const [settings, setSettings] = useState<AutoIndexSettings | null>(null);
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [readError, setReadError] = useState('');
  useEffect(() => {
    if (saving) return;
    let alive = true;
    const poll = async () => { try { const value = await autoIndexSettings(); if (alive) { setSettings(value); setReadError(''); } }
      catch (error) { if (alive) setReadError(error instanceof Error ? error.message : 'Could not read settings'); } };
    void poll(); const timer = setInterval(() => void poll(), 4000);
    return () => { alive = false; clearInterval(timer); };
  }, [saving]);
  return <>
    <PreparationUsageDashboard active />
    <div className="info-row"><label className="index-toggle"><input type="checkbox" role="switch" checked={Boolean(settings?.enabled && settings.summary_enabled)} disabled={!settings || saving}
      onChange={async event => { const enabled = event.target.checked, previous = settings; setSaving(true); setError('');
        setSettings(current => current ? { ...current, enabled, summary_enabled: enabled } : current);
        try { setSettings(await setAutoIndex(enabled)); } catch (error) { setSettings(previous); setError(error instanceof Error ? error.message : 'Could not save settings'); }
        finally { setSaving(false); }
      }} /><span><strong>Automatically prepare history</strong><span className="small muted">Local indexing is free. Summaries and workflow preparation use your model provider's quota or API billing.</span></span></label>
    <InfoDisclosure label="About automatic preparation">
      <p>Runs while Draken is idle. Turning it off keeps completed work. Failed operations wait for you to retry them.</p>
      <p>The first local search downloads a model of about 136 MB.</p>
    </InfoDisclosure></div>
    {saving && <p role="status">Saving…</p>}
    {(error || readError) && <p className="small" role="alert">{error || readError}</p>}
    {settings && <AutomaticProgress settings={settings} showWorkflowCommits />}
    {settings?.enabled && settings.summary?.retry_pending && <p className="small muted" role="status">Retry queued. Failed operations run again on the next preparation batch.</p>}
    {settings?.enabled && !settings.summary?.retry_pending && (Boolean(settings.summary?.error_count) || settings.phase === 'error') && <><p className="small muted">Retrying makes paid model calls.</p><button type="button" className="btn btn-secondary" disabled={saving} onClick={async () => {
      setSaving(true); setError(''); try { setSettings(await setAutoIndex(true)); } catch (error) { setError(error instanceof Error ? error.message : 'Could not retry preparation'); } finally { setSaving(false); }
    }}>Retry failed operations</button></>}
    <AgentSources open />
    <SetupPanel always />
  </>;
}
