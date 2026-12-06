import { useCallback, useEffect, useState } from 'react';
import { factoryRun, cancelWorkspace, workspaceLog } from '../api';
import { RunGraph } from './RunGraph';
import type { RunDetail } from '../../../src/factory/workspace-types';

/** One run as the Runs tab shows it: result, cost, inputs, its route on the graph and each block. Refreshes while running. */
export function RunView({ id, openWorkflow, onChange }: { id: string; openWorkflow: (id: string) => void; onChange?: () => void }) {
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
      {run.status === 'running' && <button className="btn btn-secondary" type="button" onClick={async () => { try { await cancelWorkspace(run.id); await refresh(); onChange?.(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not cancel.'); } }}>Cancel run</button>}
    </div>
    {log && <pre className="factory-workspace-log">{log}</pre>}
  </div>;
}
