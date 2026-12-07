import { useEffect, useState } from 'react';
import { autoIndexSettings } from '../api';
import type { AutoIndexSettings } from '../types';
import { HistoryProgress } from './HistoryProgress';
import { InfoDisclosure } from './InfoDisclosure';

export function AutomaticProgress({ settings, showWorkflowCommits = false }: { settings: AutoIndexSettings; showWorkflowCommits?: boolean }) {
  const phase = {
    off: 'Automatic preparation is off.',
    waiting: 'Waiting for the next preparation batch.',
    scanning: 'Checking history for changes…', indexing: 'Indexing searchable history…',
    summarizing: `${settings.summary?.operation || 'Preparing summaries and workflows'}…`,
    paused: 'Paused for your conversation or foreground work.',
    stopping: 'Stopping automatic preparation…', error: 'Preparation errors were recorded. Other work continues.',
  }[settings.phase];
  return <section className="history-progress" aria-label="Automatic preparation">
    <p role="status"><strong>{phase}</strong></p>
    {showWorkflowCommits && settings.summary && <p>Commits analyzed for workflow rebuilding: <strong>{settings.summary.workflow_commits_analyzed.toLocaleString()}</strong></p>}
    {settings.enabled && <div className="info-row small muted"><span>Local indexing: on · Model preparation: {settings.summary_enabled ? 'on' : 'off'}</span>
    <InfoDisclosure label="Preparation details">
      <p className="small muted">{settings.pending_records.toLocaleString()} changes waiting to be indexed.{settings.last_completed_at && ` Last indexed ${new Date(settings.last_completed_at).toLocaleString()}.`}</p>
      {settings.summary?.last_completed_at && <p className="small muted">Last prepared {settings.summary.prepared_entries.toLocaleString()} entries, {new Date(settings.summary.last_completed_at).toLocaleString()}.</p>}
    </InfoDisclosure></div>}
    {!!settings.summary?.error_count && <p className="small muted">{settings.summary.error_count.toLocaleString()} preparation operation{settings.summary.error_count === 1 ? '' : 's'} failed.</p>}
    {settings.error && <p role="alert">{settings.error}</p>}
    {settings.indexing_error && settings.indexing_error !== settings.error && <p role="alert">{settings.indexing_error}</p>}
    <HistoryProgress enabled={settings.enabled && settings.phase === 'indexing'} backgroundOnly />
  </section>;
}

export function AutomaticPreparation() {
  const [settings, setSettings] = useState<AutoIndexSettings | null>(null), [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    const poll = async () => { try { const next = await autoIndexSettings(); if (alive) { setSettings(next); setError(false); } }
      catch { if (alive) setError(true); } };
    void poll(); const timer = setInterval(() => void poll(), 4000);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  if (error) return <p role="status" className="small muted">Automatic preparation status is temporarily unavailable.</p>;
  return settings?.enabled ? <AutomaticProgress settings={settings} /> : null;
}
