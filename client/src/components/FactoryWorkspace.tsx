import { statusClass } from '../status';
import { useCallback, useEffect, useRef, useState } from 'react';
import { when } from '../when';
import { factoryWorkspaces, runWorkspace, cancelWorkspace, workspaceLog, saveFactoryExecutionSettings } from '../api';
import { requestId } from '../request-id';
import type { Guidance } from '../../../src/factory-enrichment';
import type { WorkspacePage } from '../../../src/factory/workspace-types';

export function useFactoryWorkspaces() {
  const [data, setData] = useState<WorkspacePage | null>(null), [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    try { const state = await factoryWorkspaces(controller.signal); if (!controller.signal.aborted) { setData(state); setError(''); } }
    catch (cause) { if (!controller.signal.aborted) { setData(null); setError(cause instanceof Error ? cause.message : 'Workspace status is unavailable.'); } }
    finally { if (request.current === controller) request.current = null; }
  }, []);
  useEffect(() => { void refresh(); return () => request.current?.abort(); }, [refresh]);
  const active = data?.runs.some(run => run.status === 'running');
  useEffect(() => { const timer = setInterval(() => { if (!request.current) void refresh(); }, active ? 1500 : 15000); return () => clearInterval(timer); }, [active, refresh]);
  return { data, error, refresh };
}
export function FactoryExecutionSettings({ state }: { state: ReturnType<typeof useFactoryWorkspaces> }) {
  const [limit, setLimit] = useState(''), [parallel, setParallel] = useState(''), [thinking, setThinking] = useState('medium'), [error, setError] = useState(''), [saving, setSaving] = useState(false);
  useEffect(() => { if (state.data) setLimit(state.data.maxCalls === null ? '' : String(state.data.maxCalls)); }, [state.data?.maxCalls]);
  useEffect(() => { if (state.data) setParallel(String(state.data.parallelRuns)); }, [state.data?.parallelRuns]);
  useEffect(() => { if (state.data) setThinking(state.data.thinking); }, [state.data?.thinking]);
  if (!state.data?.agentAvailable) return null;
  return <details><summary>Execution settings</summary><form className="factory-run-form" onSubmit={async event => {
    event.preventDefault(); setSaving(true); setError('');
    try { await saveFactoryExecutionSettings(limit.trim() ? Number(limit) : null, Number(parallel), thinking); await state.refresh(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save execution settings.'); } finally { setSaving(false); }
  }}><label>Model call limit per run<input className="input" type="number" min={1} step={1} placeholder="No limit" value={limit} onChange={event => setLimit(event.target.value)} /></label>
    <label>Runs at the same time<input className="input" type="number" min={1} max={100} step={1} required value={parallel} onChange={event => setParallel(event.target.value)} /></label>
    <label>Thinking before acting<select value={thinking} onChange={event => setThinking(event.target.value)}>{['off', 'low', 'medium', 'high'].map(level => <option key={level} value={level}>{level[0].toUpperCase() + level.slice(1)}</option>)}</select></label>
    <button className="btn btn-secondary" type="submit" disabled={saving}>Save</button></form>
    <p className="muted small">Applies to new runs. More thinking costs more for each model call and plans larger work better. Leave the call limit empty for no limit. Each run has its own container and runs its own checks; more at once means more load on this machine.</p>
    {error && <p role="alert">{error}</p>}
  </details>;
}
export function FactoryWorkspace({ state, workflowId, aliases = [], repository, inputs, outside = [], onAllRuns }: { state: ReturnType<typeof useFactoryWorkspaces>; workflowId: string; aliases?: string[]; repository: string; inputs?: Guidance['inputs']; outside?: { id: string; label: string }[]; onAllRuns: () => void }) {
  const { data, refresh } = state;
  const [error, setError] = useState(''), [ref, setRef] = useState('HEAD'), [values, setValues] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<Record<string, string>>({}), [allow, setAllow] = useState<string[]>([]);
  const pending = useRef<{ id: string; ref: string; inputs: string; maxCalls: number | null } | null>(null);
  useEffect(() => { if (!data) setLogs({}); }, [data]);
  async function start() {
    setBusy(true); setError('');
    const encoded = JSON.stringify([values, allow]);
    if (!pending.current || pending.current.ref !== ref || pending.current.inputs !== encoded || pending.current.maxCalls !== data!.maxCalls) pending.current = { id: requestId(), ref, inputs: encoded, maxCalls: data!.maxCalls };
    try { await runWorkspace(ref, pending.current.id, { workflowId, inputs: values, allow }); pending.current = null; await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not start workspace.'); } finally { setBusy(false); }
  }
  async function cancel(id: string) {
    setBusy(true); setError(''); try { await cancelWorkspace(id); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not cancel workspace.'); } finally { setBusy(false); }
  }
  async function showLog(id: string) {
    try { const result = await workspaceLog(id); setLogs(previous => ({ ...previous, [id]: result.text })); }
    catch (cause) { setLogs({}); setError(cause instanceof Error ? cause.message : 'Log unavailable.'); }
  }
  if (!data || !data.repositories.includes(repository)) return null;
  const blocked = busy || data.runs.some(run => ['running', 'interrupted'].includes(run.status));
  // The workflow shows its latest run; every run is on the Runs tab.
  const all = data.runs.filter(run => run.workflowId === workflowId || !!run.workflowId && aliases.includes(run.workflowId)), runs = all.slice(0, 1);
  if ((!data.agentAvailable || !inputs) && !runs.length) return null;
  return <section className="factory-execution" aria-label="Agent workflow execution">
    {data.agentAvailable && inputs && <form className="factory-run-form" onSubmit={event => { event.preventDefault(); void start(); }}>
      {inputs.map(input => <label key={input.name}>{input.label}<input className="input" value={values[input.name] || ''} onChange={event => setValues(previous => ({ ...previous, [input.name]: event.target.value }))} title={input.description} required={input.required} maxLength={2000} disabled={blocked} /></label>)}
      <label>Commit or branch<input className="input" value={ref} onChange={event => setRef(event.target.value)} required maxLength={200} disabled={blocked} /></label>
      {!!outside.length && <fieldset className="factory-run-allow"><legend>Allow outside actions</legend>{outside.map(action => <label key={action.id}><input type="checkbox" checked={allow.includes(action.id)} disabled={blocked}
        onChange={event => setAllow(previous => event.target.checked ? [...previous, action.id] : previous.filter(id => id !== action.id))} />{action.label}</label>)}</fieldset>}
      <button className="btn btn-primary" type="submit" disabled={blocked}>Run</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {!!all.length && <p className="muted small">Latest run · <a href="/factory/runs" onClick={event => { event.preventDefault(); onAllRuns(); }}>All runs</a></p>}
    <div aria-live="polite">{runs.map(run => <section key={run.id} className="factory-run">
      <div className="factory-line"><strong>{run.commit ? run.commit.slice(0, 12) : run.ref}</strong><span className={statusClass(run.status)}>{run.status}</span>
        <time className="muted small" dateTime={run.createdAt}>{when(run.createdAt)}</time>
        {run.status === 'running' && <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void cancel(run.id)}>Cancel run</button>}
      </div>
      {run.inputs ? Object.entries(run.inputs).map(([name, value]) => <p key={name}>{inputs?.find(input => input.name === name)?.label || name}: {value}</p>) : run.task && <p>{run.task}</p>}
      <p>{run.status === 'completed' ? run.detail : run.status === 'running' ? run.stages.find(stage => stage.status === 'running')?.name || 'Preparing workspace…' : run.detail}</p>
      {run.patchBytes > 0 && <p>Changes retained as a patch; not applied to your checkout.</p>}
      <details open={run.status === 'running'}><summary>{run.stages.filter(stage => stage.status === 'passed').length} stages passed</summary>
        <ol className="factory-run-steps">{run.stages.map((stage, i) => <li key={i}><span>{stage.name}</span><span>{stage.status}</span></li>)}</ol>
        <p className="muted small">{run.modelCalls === null ? 'Model accounting pending' : `${run.modelCalls} model calls`}{run.sessionId ? ` · Session ${run.sessionId}` : ''}</p>
      </details>
      <button className="btn btn-secondary" type="button" onClick={() => void showLog(run.id)}>View log</button>
      {logs[run.id] && <pre className="factory-workspace-log">{logs[run.id]}</pre>}
    </section>)}</div>
  </section>;
}
