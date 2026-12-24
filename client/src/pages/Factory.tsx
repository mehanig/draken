import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addWrittenWorkflow, factory, prepareFactoryWorkflow, setWorkflowState } from '../api';
import { requestId } from '../request-id';
import { FactoryWorkspace, FactoryExecutionSettings, useFactoryWorkspaces } from '../components/FactoryWorkspace';
import { WorkflowGraph } from '../components/WorkflowGraph';
import { WorkflowGraphDrawing } from '../components/WorkflowGraphDrawing';
import { FactoryRuns } from '../components/FactoryRuns';
import type { FactoryPage } from '../../../src/factory/types';
import '../styles/factory.css';

export function Factory({ tab, navigate }: { tab: 'workflows' | 'runs'; navigate: (path: string) => void }) {
  const workspaces = useFactoryWorkspaces();
  const [data, setData] = useState<FactoryPage | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const opened = useRef(new Set<string>());
  const [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null), preparation = useRef<AbortController | null>(null);
  const [preparing, setPreparing] = useState<string | null>(null), [preparationError, setPreparationError] = useState('');
  const [changing, setChanging] = useState<string | null>(null), [changeError, setChangeError] = useState<{ id: string; message: string } | null>(null);
  // Disable and enable can be undone, so they ask nothing. Delete cannot, so it asks first.
  const change = async (id: string, action: 'disable' | 'enable' | 'delete', purpose: string) => {
    if (action === 'delete' && !window.confirm(`Delete “${purpose}”? It leaves Factory for good. The same kind of work can be learned again as a new workflow.`)) return;
    setChanging(id); setChangeError(null);
    try { await setWorkflowState(id, action); await load(); }
    catch (cause) { setChangeError({ id, message: cause instanceof Error ? cause.message : 'The workflow could not be changed.' }); }
    finally { setChanging(null); }
  };
  const load = useCallback(async (before?: number) => {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setError('');
    if (before === undefined) setData(null);
    try {
      const page = await factory(before, controller.signal);
      if (!controller.signal.aborted) setData(previous => before !== undefined && previous
        ? { ...page, proposals: [...previous.proposals, ...page.proposals], unavailable: previous.unavailable + page.unavailable } : page);
    } catch (cause) {
      if (!controller.signal.aborted) { setData(null); setError(cause instanceof Error ? cause.message : 'Could not read workflow proposals.'); }
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }, []);
  useLayoutEffect(() => { void load(); return () => { request.current?.abort(); preparation.current?.abort(); }; }, [load]);
  useEffect(() => {
    const openTarget = () => {
      const target = window.location.hash.slice(1);
      if (!/^workflow-[a-f0-9]{64}$/.test(target) || !data || loading) return;
      const current = data.proposals.find(proposal => proposal.aliases?.includes(target.slice('workflow-'.length)));
      const element = document.getElementById(current ? `workflow-${current.id}` : target);
      if (element) {
        const details = element.querySelector<HTMLDetailsElement>(':scope > details');
        if (details) details.open = true;
        element.scrollIntoView({ block: 'start' });
      }
      else if (data.nextCursor !== null) void load(data.nextCursor);
    };
    openTarget(); window.addEventListener('hashchange', openTarget);
    return () => window.removeEventListener('hashchange', openTarget);
  }, [data, loading, load]);
  async function prepare(id: string, retry: boolean) {
    const controller = new AbortController(); preparation.current = controller; setPreparing(id); setPreparationError('');
    try { await prepareFactoryWorkflow(id, requestId(), retry, controller.signal); }
    catch (cause) { if (!controller.signal.aborted) setPreparationError(cause instanceof Error ? cause.message : 'Enrichment did not complete.'); }
    finally { if (!controller.signal.aborted) { setPreparing(null); await load(); } }
  }
  // In each repository: the enabled workflows, then the disabled ones under one closed line.
  const groups = new Map<string, { location: FactoryPage['proposals'][number]['location']; proposals: FactoryPage['proposals']; disabled: FactoryPage['proposals'] }>();
  for (const proposal of data?.proposals || []) {
    if (!groups.has(proposal.location.path)) groups.set(proposal.location.path, { location: proposal.location, proposals: [], disabled: [] });
    groups.get(proposal.location.path)![proposal.disabled ? 'disabled' : 'proposals'].push(proposal);
  }
  const enabledCount = data?.proposals.filter(proposal => !proposal.disabled).length || 0;
  const go = (to: string) => (event: React.MouseEvent) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return; event.preventDefault(); navigate(to); };
  const openWorkflow = (id: string) => { navigate('/factory'); setTimeout(() => { window.location.hash = `workflow-${id}`; }, 0); };
  const running = workspaces.data?.runs.filter(run => run.status === 'running').length || 0;
  return <main className="factory-page" aria-label="Factory" aria-busy={loading}>
    <div className="factory-heading"><h1>Factory</h1>
      <button className="btn btn-secondary" type="button" disabled={loading} onClick={() => { void load(); void workspaces.refresh(); }}>Refresh</button></div>
    <nav className="factory-tabs" aria-label="Factory sections">
      <a href="/factory" onClick={go('/factory')} aria-current={tab === 'workflows' ? 'page' : undefined}>Workflows{data && <span className="factory-tab-count">{enabledCount}{data.nextCursor !== null ? '+' : ''}</span>}</a>
      <a href="/factory/runs" onClick={go('/factory/runs')} aria-current={tab === 'runs' ? 'page' : undefined}>Runs{!!running && <span className="factory-tab-count is-running">{running} running</span>}</a>
    </nav>
    {tab === 'runs' ? <><FactoryExecutionSettings state={workspaces} /><FactoryRuns openWorkflow={openWorkflow} severalRepositories={(workspaces.data?.repositories.length || 0) > 1} /></> : <>
    <WrittenWorkflow repositories={workspaces.data?.repositories || []} onSaved={async id => { await load(); openWorkflow(id); }} />
    {error && <p role="alert">{error}</p>}
    {preparationError && <p role="alert">{preparationError}</p>}
    {workspaces.error && <p role="alert">{workspaces.error}</p>}
    {loading && <p role="status">Loading…</p>}
    {data && <>
      {data.learning === 'paused' && <p className="muted small" role="status">Automatic workflow preparation is off. Saved workflows remain visible.</p>}
      {!!data.preparationErrors && <p className="muted small" role="status">{data.preparationErrors.toLocaleString()} preparation operation{data.preparationErrors === 1 ? '' : 's'} failed. <a href="/settings">Preparation settings</a>.</p>}
      {data.unavailable > 0 && <p className="muted small" role="status">{data.unavailable} saved {data.unavailable === 1 ? 'result' : 'results'} unavailable</p>}
      {!data.proposals.length && <section className="factory-card"><h2>No workflows yet</h2></section>}
      {[...groups.values()].map(group => <section className="factory-group" key={group.location.path} aria-label={group.location.path}>
        <header className="factory-group-heading"><div className="factory-line"><h2>{group.location.name}</h2>
          <span className="muted small">{group.location.kind === 'repository' ? 'Git repository' : group.location.kind === 'folder' ? 'Not a Git repository' : 'Location unavailable'}</span>
          <span className="muted small factory-group-count">{group.proposals.length} {group.proposals.length === 1 ? 'proposal' : 'proposals'}</span></div>
          <p className="muted small factory-location-path">{group.location.path}</p></header>
      {group.proposals.map((proposal, index) => {
        const workflow = proposal.task?.workflow || proposal.decision?.assessment.workflow;
        const limitations = proposal.task?.limitations || proposal.decision?.assessment.limitations || [];
        if (!workflow) return null;
        return <article className="factory-card" key={proposal.id} id={`workflow-${proposal.id}`}>
          <details className="factory-workflow" open={expanded.has(proposal.id)} onToggle={event => {
            const open = event.currentTarget.open;
            if (open) opened.current.add(proposal.id);
            setExpanded(previous => {
              if (previous.has(proposal.id) === open) return previous;
              const next = new Set(previous);
              if (open) next.add(proposal.id); else next.delete(proposal.id);
              return next;
            });
          }}>
          <summary className="factory-workflow-summary">
            <span className="factory-workflow-number">{index + 1}.</span>
            <h3>{workflow.purpose}</h3>
            <span className="factory-workflow-status muted">{proposal.graph?.status === 'ready' && (proposal.graph.loop || proposal.graph.outOfDate) ? 'Can’t run' : proposal.graph?.status === 'ready' && proposal.graph.pendingChanges ? 'Needs update' : preparing === proposal.id || proposal.enrichment?.status === 'running' ? 'Preparing' : proposal.enrichment?.status === 'ready' ? 'Ready' : proposal.enrichment?.status === 'failed' ? 'Preparation failed' : 'Needs preparation'}</span>
          </summary>
          {opened.current.has(proposal.id) && <div className="factory-workflow-body"><p className="muted">{workflow.appliesWhen}</p>
          {proposal.graph?.status === 'ready' && proposal.graph.loop && <p role="alert">Calls go in a circle: {proposal.graph.loop.join(' → ')}. Runs cannot start until one of these workflows is relearned without calling the other.</p>}
          {proposal.graph?.status === 'ready' && proposal.graph.outOfDate && <p role="alert">Out of date: {proposal.graph.outOfDate} It is not offered for runs.</p>}
          {proposal.graph?.status === 'ready' && proposal.graph.pendingChanges && <div className="factory-pending-changes" role="status"><p className="small"><strong>Needs update.</strong> The repository changed how this work is done:</p>
            <ul className="small">{proposal.graph.pendingChanges.map((change, i) => <li key={i}>{change.fact} <span className="muted">{change.reason}</span></li>)}</ul></div>}
          {proposal.graph?.status === 'ready' && !proposal.graph.pendingChanges && proposal.graph.change.startsWith('After repository changes: ') && <p className="factory-pending-changes small" role="status">
            <strong>Updated after a repository change.</strong> {proposal.graph.change.slice('After repository changes: '.length)}</p>}
          {proposal.graph?.status === 'ready' ? <WorkflowGraphDrawing id={proposal.id} saved={proposal.graph} />
            : proposal.graph && <p className="muted small" role="status">{proposal.graph.status === 'running' ? 'Learning blocks…' : 'Block graph could not be learned. Retry from preparation status.'}</p>}
          {proposal.enrichment?.status !== 'ready' && <section aria-label="Workflow preparation"><p role="status">{preparing === proposal.id || proposal.enrichment?.status === 'running' ? 'Preparing workflow…' : proposal.enrichment?.status === 'failed' ? 'Enrichment failed. The attempt is retained.' : 'Awaiting enrichment — not ready to run.'}</p>
            <button className="btn btn-primary" type="button" disabled={!!preparing || proposal.enrichment?.status === 'running'} onClick={() => void prepare(proposal.id, proposal.enrichment?.status === 'failed')}>{proposal.enrichment?.status === 'failed' ? 'Retry enrichment' : 'Enrich workflow'}</button>
            <p className="muted small">One preparation call. Saved guidance is reused across tasks.</p>
          </section>}
          <FactoryWorkspace state={workspaces} workflowId={proposal.id} aliases={proposal.aliases} repository={group.location.path} onAllRuns={() => navigate('/factory/runs')}
            inputs={proposal.graph?.status === 'ready' && !proposal.graph.loop && !proposal.graph.outOfDate ? proposal.enrichment?.value?.guidance.inputs : undefined} outside={proposal.graph?.status === 'ready' ? proposal.graph.outside : []} />
          {(() => {
            const text = <>
              <ol>{workflow.method.map((step, i) => <li key={i}>{step}</li>)}</ol>
              {proposal.task && <p className="muted small">{proposal.model === 'written-by-hand' ? 'Written by hand' : proposal.task.exampleCount === null ? 'Recurrence unconfirmed' : (proposal.task.exampleCount || 1) === 1 ? 'Derived from one task' : `Derived from ${proposal.task.exampleCount} tasks`}</p>}
              {!!limitations.length && <><h3>Limitations</h3><ul>{limitations.map((item, i) => <li key={i}>{item}</li>)}</ul></>}
              {proposal.graph?.status === 'ready' && <WorkflowGraph saved={proposal.graph} />}
              {proposal.enrichment?.status === 'ready' && proposal.enrichment.value && <>
                <h3>Execution guidance</h3><p className="muted small">Draken additions, separate from historical observations.</p>
                <ol>{proposal.enrichment.value.guidance.steps.map(step => <li key={step.step}><p>{step.approach}</p><ul>{step.checks.map((check, i) => <li key={i}>{check}</li>)}</ul></li>)}</ol>
                <h3>Review</h3><ul>{proposal.enrichment.value.guidance.review.map((item, i) => <li key={i}>{item}</li>)}</ul>
                <h3>Completion</h3><ul>{proposal.enrichment.value.guidance.completion.map((item, i) => <li key={i}>{item}</li>)}</ul>
                {!!proposal.enrichment.value.guidance.risks.length && <><h3>Execution risks</h3><ul>{proposal.enrichment.value.guidance.risks.map((item, i) => <li key={i}>{item}</li>)}</ul></>}
                <details><summary>Host requirements</summary><ul>{proposal.enrichment.value.requirements.map((item, i) => <li key={i}>{item}</li>)}</ul></details>
              </>}
            </>;
            return proposal.graph?.status === 'ready' ? <details className="factory-workflow-text"><summary>Steps and guidance</summary>{text}</details> : text;
          })()}
          <details><summary>Evidence</summary>
            <p>{proposal.task?.reason || proposal.decision?.assessment.reason}</p>
            {proposal.task?.request && <p>Requested scope: {proposal.task.request}</p>}
            {proposal.evidence.map((input, i) => <section className="factory-evidence" key={i}>
              <h3>{input.goal}</h3><p>{input.context}</p>
              <p>{input.complete ? 'Episode boundaries recorded.' : 'Episode coverage is incomplete.'}</p>
              {!!input.limitations?.length && <ul>{input.limitations.map((limit, j) => <li key={j}>{limit}</li>)}</ul>}
              {!!input.gaps.length && <ul>{input.gaps.map((gap, j) => <li key={j}>{gap}</li>)}</ul>}
              <ul>{input.facts.map(fact => <li key={fact.id}><strong>{fact.basis}:</strong> {fact.description}<small className="factory-refs">{fact.id} · {fact.refs.join(', ')}</small></li>)}</ul>
            </section>)}
            <p className="muted small">Model: {proposal.model} · Saved {new Date(proposal.createdAt).toLocaleString()}</p>
          </details>
          <p className="factory-state-actions">
            <button className="btn btn-secondary" type="button" disabled={changing !== null} onClick={() => void change(proposal.id, 'disable', workflow.purpose)}>Disable</button>
            <button className="btn btn-secondary" type="button" disabled={changing !== null} onClick={() => void change(proposal.id, 'delete', workflow.purpose)}>Delete</button></p>
          {changeError?.id === proposal.id && <p role="alert">{changeError.message}</p>}
          </div>}</details>
        </article>;
      })}
      {!!group.disabled.length && <details className="factory-disabled"><summary>Disabled ({group.disabled.length})</summary>
        <ul>{group.disabled.map(proposal => {
          const purpose = proposal.task?.workflow.purpose || proposal.decision?.assessment.workflow?.purpose || 'Workflow';
          return <li key={proposal.id} id={`workflow-${proposal.id}`}><span>{purpose}</span>
            <button className="btn btn-secondary" type="button" disabled={changing !== null} onClick={() => void change(proposal.id, 'enable', purpose)}>Enable</button>
            <button className="btn btn-secondary" type="button" disabled={changing !== null} onClick={() => void change(proposal.id, 'delete', purpose)}>Delete</button>
            {changeError?.id === proposal.id && <p role="alert">{changeError.message}</p>}</li>;
        })}</ul></details>}
      </section>)}
      {data.nextCursor !== null && <button className="btn btn-secondary" type="button" disabled={loading} onClick={() => void load(data.nextCursor!)}>Load more</button>}
    </>}
    </>}
  </main>;
}

/** Add a workflow written by hand: paste its DOT file and choose the scripts its script blocks run. Saving one with the same purpose again updates it. */
function WrittenWorkflow({ repositories, onSaved }: { repositories: string[]; onSaved: (id: string) => Promise<void> }) {
  const [repository, setRepository] = useState('');
  const [open, setOpen] = useState(false), [text, setText] = useState(''), [scripts, setScripts] = useState<Record<string, string>>({}), [saving, setSaving] = useState(false), [error, setError] = useState('');
  return <details className="factory-written" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Add a workflow from a file</summary>
    {open && <form onSubmit={async event => {
      event.preventDefault(); setSaving(true); setError(''); const form = event.currentTarget;
      try { const saved = await addWrittenWorkflow(text, scripts, repositories.length > 1 ? repository : undefined); setText(''); setScripts({}); form.reset(); await onSaved(saved.id); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'The workflow could not be saved.'); }
      finally { setSaving(false); }
    }}>
      {repositories.length > 1 && <label>Repository<select className="input" required value={repository} onChange={event => setRepository(event.target.value)}>
        <option value="">Choose…</option>{repositories.map(folder => <option key={folder} value={folder}>{folder}</option>)}</select></label>}
      <label>Workflow file (DOT)<textarea rows={12} spellCheck={false} value={text} onChange={event => setText(event.target.value)} /></label>
      <label>Scripts its blocks run<input type="file" multiple accept=".mjs,.cjs,.js" onChange={async event => {
        const files = [...event.target.files || []];
        setScripts(Object.fromEntries(await Promise.all(files.map(async file => [file.name, await file.text()] as const))));
      }} /></label>
      {error && <p role="alert">{error}</p>}
      <button className="btn btn-primary" type="submit" disabled={saving || !text.trim()}>{saving ? 'Saving…' : 'Save workflow'}</button>
    </form>}
  </details>;
}
