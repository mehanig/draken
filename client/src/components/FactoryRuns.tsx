import { useCallback, useEffect, useRef, useState } from 'react';
import { factoryRuns, factoryRun, cancelWorkspace, workspaceLog } from '../api';
import { RunGraph } from './RunGraph';
import type { ListedRun, RunDetail } from '../../../src/factory/workspace-types';

const when = (at: string) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Every run of the repository, newest first. A row opens to show what each block did. */
export function FactoryRuns({ openWorkflow }: { openWorkflow: (id: string) => void }) {
  const [runs, setRuns] = useState<ListedRun[]>([]), [next, setNext] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (before?: string) => {
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    try {
      const page = await factoryRuns(before, controller.signal);
      if (controller.signal.aborted) return;
      setRuns(previous => before ? [...previous, ...page.runs] : page.runs); setNext(page.next); setError('');
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Runs are unavailable.'); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, []);
  useEffect(() => { void load(); return () => request.current?.abort(); }, [load]);
  const running = runs.some(run => run.status === 'running');
  useEffect(() => { if (!running) return; const timer = setInterval(() => void load(), 3000); return () => clearInterval(timer); }, [running, load]);
  return <section className="factory-runs" aria-label="Runs">
    {error && <p role="alert">{error}</p>}
    {loading ? <p role="status">Loading…</p> : !runs.length && <p className="muted">No runs yet. Start one from a workflow.</p>}
    <ol className="factory-run-list">{runs.map(run => <li key={run.id} className={open === run.id ? 'is-open' : ''}>
      <button type="button" className="factory-run-row" aria-expanded={open === run.id} onClick={() => setOpen(current => current === run.id ? null : run.id)}>
        <span className={`factory-run-status factory-run-${run.status}`}>{run.status}</span>
        <span className="factory-run-name">{run.workflowName}</span>
        <span className="factory-run-ref muted small">{run.ref}{run.commit ? ` · ${run.commit.slice(0, 7)}` : ''}</span>
        <time className="muted small" dateTime={run.createdAt}>{when(run.createdAt)}</time>
      </button>
      {open === run.id && <RunInspector id={run.id} openWorkflow={openWorkflow} onChange={() => void load()} />}
    </li>)}</ol>
    {next && <button className="btn btn-secondary" type="button" onClick={() => void load(next)}>Load older runs</button>}
  </section>;
}

function RunInspector({ id, openWorkflow, onChange }: { id: string; openWorkflow: (id: string) => void; onChange: () => void }) {
  const [run, setRun] = useState<RunDetail | null>(null), [log, setLog] = useState(''), [error, setError] = useState('');
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try { const detail = await factoryRun(id, signal); if (!signal?.aborted) setRun(detail); }
    catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'Run details are unavailable.'); }
  }, [id]);
  useEffect(() => { const controller = new AbortController(); void refresh(controller.signal); return () => controller.abort(); }, [refresh]);
  useEffect(() => { if (run?.status !== 'running') return; const timer = setInterval(() => void refresh(), 3000); return () => clearInterval(timer); }, [run?.status, refresh]);
  if (error) return <div className="factory-run-inspector"><p role="alert">{error}</p></div>;
  if (!run) return <div className="factory-run-inspector"><p role="status" className="muted">Loading…</p></div>;
  const facts = [run.modelCalls === null ? null : `${run.modelCalls} model calls`, run.costUsd === null ? null : `$${run.costUsd.toFixed(2)}`,
    run.allow.length ? `Allowed: ${run.allow.join(', ')}` : 'No outside actions allowed', run.patchBytes ? 'Changes kept as a patch' : null].filter(Boolean);
  return <div className="factory-run-inspector">
    {run.detail && <p className="factory-run-detail">{run.detail}</p>}
    <p className="muted small">{facts.join(' · ')}</p>
    {run.inputs && !!Object.keys(run.inputs).length && <dl className="factory-run-inputs">{Object.entries(run.inputs).map(([name, value]) => <div key={name}><dt>{name.replace(/_/g, ' ')}</dt><dd>{value}</dd></div>)}</dl>}
    <RunGraph run={run} />
    {run.blocks.length ? <ol className="factory-run-blocks">{run.blocks.map((block, i) => <li key={i} className={`is-${block.status}`}>
      <div className="factory-line"><strong>{block.label}</strong><span className={`factory-run-status factory-run-${block.status === 'success' ? 'completed' : 'failed'}`}>{block.status}</span><span className="muted small">→ {block.next}</span></div>
      {block.why && <p className="small"><em>Why:</em> {block.why}</p>}
      <p className="small muted">{block.summary}</p>
    </li>)}</ol> : !!run.stages.length && <ol className="factory-run-steps">{run.stages.map((stage, i) => <li key={i}><span>{stage.name}</span><span>{stage.status}</span></li>)}</ol>}
    <div className="factory-run-actions">
      {run.workflowId && <button className="btn btn-secondary" type="button" onClick={() => openWorkflow(run.workflowId!)}>Open workflow</button>}
      <button className="btn btn-secondary" type="button" onClick={async () => { try { setLog((await workspaceLog(run.id)).text); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Log unavailable.'); } }}>View log</button>
      {run.status === 'running' && <button className="btn btn-secondary" type="button" onClick={async () => { try { await cancelWorkspace(run.id); await refresh(); onChange(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not cancel.'); } }}>Cancel run</button>}
    </div>
    {log && <pre className="factory-workspace-log">{log}</pre>}
  </div>;
}
