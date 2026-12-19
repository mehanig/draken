import { useCallback, useEffect, useState } from 'react';
import { factoryRun, cancelWorkspace, workspaceLog } from '../api';
import { RunGraph } from './RunGraph';
import type { RunDetail } from '../../../src/factory/workspace-types';

/** How long ago, in whole minutes: "<1 min", "14 min", "1 h 5 min". */
function since(at: string): string {
  const minutes = Math.floor((Date.now() - new Date(at).getTime()) / 60000);
  return minutes < 1 ? '<1 min' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
/** One run as the Runs tab shows it: result, cost, inputs, its route on the graph and each block. Refreshes while running. */
export function RunView({ id, openWorkflow, onChange, answerInInbox }: { id: string; openWorkflow: (id: string) => void; onChange?: () => void;
  /** Outside the Inbox: say where a waiting run's question is answered. */
  answerInInbox?: boolean }) {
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
    run.allow.length ? `Allowed: ${run.allow.join(', ')}` : 'No outside actions allowed', run.continueFrom ? `Continues run ${run.continueFrom.slice(0, 8)}` : null, run.patchBytes ? 'Changes kept as a patch' : null].filter(Boolean);
  // The runs this run started in other repositories: each with its own calls and cost, and the total of all of them with this run.
  const total = run.children.reduce((sum, child) => sum + (child.costUsd || 0), run.costUsd || 0), totalCalls = run.children.reduce((sum, child) => sum + (child.modelCalls || 0), run.modelCalls || 0);
  return <div className="factory-run-inspector">
    {run.detail && <p className="factory-run-detail">{run.detail}</p>}
    <p className="muted small">{facts.join(' · ')}</p>
    {run.inputs && !!Object.keys(run.inputs).length && <dl className="factory-run-inputs">{Object.entries(run.inputs).map(([name, value]) => <div key={name}><dt>{name.replace(/_/g, ' ')}</dt><dd>{value}</dd></div>)}</dl>}
    {!!run.children.length && <ul className="factory-run-children small" aria-label="Runs in other repositories">
      {run.children.map(child => <li key={child.id}><span className={`factory-run-status factory-run-${child.status}`}>{child.status}</span> {child.workflowName} <span className="muted">· {child.repository.split('/').pop()} · run {child.id.slice(0, 8)}
        {child.modelCalls === null ? '' : ` · ${child.modelCalls} model calls`}{child.costUsd === null ? '' : ` · $${child.costUsd.toFixed(2)}`}</span></li>)}
      <li className="muted">All together: {totalCalls} model calls · ${total.toFixed(2)}</li>
    </ul>}
    <RunGraph run={run} />
    {run.blocks.length || run.current ? <ol className="factory-run-blocks">{run.blocks.map((block, i) => <li key={i} className={`is-${block.status}`}>
      <div className="factory-line"><strong>{block.label}</strong><span className={`factory-run-status factory-run-${block.status === 'success' ? 'completed' : 'failed'}`}>{block.status}</span><span className="muted small">→ {block.next}</span></div>
      {block.why && <p className="small"><em>Why:</em> {block.why}</p>}
      <p className="small muted">{block.summary}</p>
    </li>)}
      {run.current && <li className="is-running" aria-current="step">
        <div className="factory-line"><strong>{run.current.label}</strong><span className={`factory-run-status factory-run-${run.current.asking ? 'failed' : 'running'}`}>{run.current.asking ? 'waiting for you' : 'running'}</span>
          {run.current.startedAt && <span className="muted small">{since(run.current.startedAt)}</span>}</div>
        <p className="small muted">{run.current.asking ? <>Waiting for your answer.{answerInInbox && <> <a href="/inbox">Answer in the Inbox</a></>}</> : run.current.action ? <>Last: <code>{run.current.action}</code>{run.current.actionAt ? ` (${since(run.current.actionAt)} ago)` : ''}</> : 'Working…'}</p>
      </li>}</ol> : !!run.stages.length && <ol className="factory-run-steps">{run.stages.map((stage, i) => <li key={i}><span>{stage.name}</span><span>{stage.status}</span></li>)}</ol>}
    <div className="factory-run-actions">
      {run.workflowId && <button className="btn btn-secondary" type="button" onClick={() => openWorkflow(run.workflowId!)}>Open workflow</button>}
      <button className="btn btn-secondary" type="button" onClick={async () => { try { setLog((await workspaceLog(run.id)).text); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Log unavailable.'); } }}>View log</button>
      {run.status === 'running' && <button className="btn btn-secondary" type="button" onClick={async () => { try { await cancelWorkspace(run.id); await refresh(); onChange?.(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not cancel.'); } }}>Cancel run</button>}
    </div>
    {log && <pre className="factory-workspace-log">{log}</pre>}
  </div>;
}
