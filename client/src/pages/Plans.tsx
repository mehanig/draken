import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Plus } from 'lucide-react';
import { factoryRepositories, plan as readPlan, planAction, plans as listPlans, requestPlan } from '../api';
import { linkClick } from '../navigation';
import { authorizationHeaders } from '../auth/session';
import { when } from '../when';
import type { ItemState, PlanItemView, PlanState, PlanSummary, PlanView } from '../../../src/plans/types';
import type { FactoryRepository } from '../../../src/factory/workspace-types';
import '../styles/factory.css';
import '../styles/inbox.css';
import '../styles/plans.css';

const PLAN_LABEL: Record<PlanState, string> = { researching: 'Researching', failed: 'Research failed', stopped: 'Stopped', review: 'Needs you', running: 'Working', done: 'Done' };
const PLAN_TONE: Record<PlanState, string> = { researching: 'running', failed: 'failed', stopped: 'cancelled', review: 'failed', running: 'running', done: 'completed' };
const ITEM_LABEL: Record<ItemState, string> = { proposed: 'Waits for approval', no_workflow: 'No workflow for this', approved: 'Approved', waiting: 'Starting', running: 'Running', needs_you: 'Needs you', done: 'Done', blocked: 'Blocked', removed: 'Removed' };
const ITEM_TONE: Record<ItemState, string> = { proposed: 'failed', no_workflow: 'blocked', approved: 'cancelled', waiting: 'running', running: 'running', needs_you: 'failed', done: 'completed', blocked: 'blocked', removed: 'cancelled' };
const usd = (value: number | null) => value === null ? '' : `$${value.toFixed(2)}`;
const firstLine = (text: string) => text.split('\n')[0].slice(0, 160);

/** Plans: Draken's proposals for large requests. The list, the form for a new one, and one plan with its items. */
export function Plans({ selected, navigate }: { selected: number | 'new' | null; navigate: (to: string) => void }) {
  const [all, setAll] = useState<PlanSummary[] | null>(null), [error, setError] = useState('');
  const load = useCallback(async (signal?: AbortSignal) => {
    try { const value = await listPlans(signal); if (!signal?.aborted) { setAll(value); setError(''); } }
    catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'Plans are unavailable.'); }
  }, []);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load, selected]);
  const go = (to: string) => (event: React.MouseEvent<HTMLAnchorElement>) => linkClick(event, navigate, to);
  if (selected === 'new') return <main className="plans-page"><a className="inbox-back" href="/plans" onClick={go('/plans')}><ArrowLeft size={16} aria-hidden="true" />All plans</a>
    <NewPlan onMade={id => navigate(`/plans/${id}`)} /></main>;
  if (selected !== null) return <main className="plans-page"><a className="inbox-back" href="/plans" onClick={go('/plans')}><ArrowLeft size={16} aria-hidden="true" />All plans</a>
    <Plan key={selected} id={selected} navigate={navigate} /></main>;
  return <main className="plans-page">
    <div className="factory-heading inbox-heading"><h1>Plans</h1><a className="btn btn-primary" href="/plans/new" onClick={go('/plans/new')}><Plus size={16} aria-hidden="true" />New plan</a></div>
    {error && <p role="alert">{error}</p>}
    {all === null ? !error && <p role="status" className="muted">Loading…</p> : !all.length ? <p className="muted">No plans yet. Ask for one: Draken researches the request and proposes the work in small parts for you to approve.</p>
      : <ol className="plans-list">{all.map(item => <li key={item.id}><a className="plans-row" href={`/plans/${item.id}`} onClick={go(`/plans/${item.id}`)}>
        <span className="plans-row-title">{firstLine(item.request)}</span>
        <span className="muted small">{item.repositoryName}{item.itemCount ? ` · ${item.doneCount} of ${item.itemCount} done` : ''}</span>
        <span className="plans-row-foot"><span className={`factory-run-status factory-run-${PLAN_TONE[item.state]}`}>{PLAN_LABEL[item.state]}</span><time dateTime={item.updatedAt}>{when(item.updatedAt)}</time></span>
      </a></li>)}</ol>}
  </main>;
}

/** A picture of a plan item. It is read with the sign-in, which an image address alone cannot carry. */
function PlanImage({ plan, file, caption }: { plan: number; file: string; caption: string }) {
  const [address, setAddress] = useState(''), [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); let made = '';
    fetch(`/api/plans/${plan}/images/${file}`, { headers: authorizationHeaders(), signal: controller.signal })
      .then(response => { if (!response.ok) throw Error(); return response.blob(); })
      .then(blob => { made = URL.createObjectURL(blob); setAddress(made); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (made) URL.revokeObjectURL(made); };
  }, [plan, file]);
  return <figure className="plan-image">
    {address ? <a href={address} target="_blank" rel="noopener noreferrer"><img src={address} alt={caption} /></a> : <p className="muted small" role={failed ? 'alert' : 'status'}>{failed ? 'The picture could not be loaded.' : 'Loading the picture…'}</p>}
    <figcaption className="small">{caption}</figcaption>
  </figure>;
}

function NewPlan({ onMade }: { onMade: (id: number) => void }) {
  const [text, setText] = useState(''), [repositories, setRepositories] = useState<FactoryRepository[]>([]), [repository, setRepository] = useState(''), [sending, setSending] = useState(false), [error, setError] = useState('');
  useEffect(() => { const controller = new AbortController(); factoryRepositories(controller.signal).then(found => { setRepositories(found); if (found.length === 1) setRepository(found[0].path); }).catch(() => {}); return () => controller.abort(); }, []);
  return <form className="inbox-form" onSubmit={async event => {
    event.preventDefault(); setSending(true);
    try { onMade((await requestPlan(text, repository || undefined)).id); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not ask for the plan.'); setSending(false); }
  }}>
    <h2>New plan</h2>
    <label>What should be planned?<textarea rows={8} value={text} required onChange={event => setText(event.target.value)} /></label>
    {repositories.length > 1 && <label>Repository<select value={repository} required onChange={event => setRepository(event.target.value)}>
      <option value="">Choose…</option>{repositories.map(known => <option key={known.path} value={known.path}>{known.name}</option>)}</select></label>}
    {error && <p role="alert">{error}</p>}
    <button className="btn btn-primary" type="submit" disabled={sending || !text.trim() || (repositories.length > 1 && !repository)}>{sending ? 'Starting research…' : 'Research and propose'}</button>
  </form>;
}

function Plan({ id, navigate }: { id: number; navigate: (to: string) => void }) {
  const [plan, setPlan] = useState<PlanView | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try { const value = await readPlan(id, signal); if (!signal?.aborted) setPlan(value); }
    catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'The plan is unavailable.'); }
  }, [id]);
  useEffect(() => { const controller = new AbortController(); void refresh(controller.signal); return () => controller.abort(); }, [refresh]);
  const moving = plan?.state === 'researching' || plan?.state === 'running';
  useEffect(() => { if (!moving) return; const timer = setInterval(() => void refresh(), 3000); return () => clearInterval(timer); }, [moving, refresh]);
  const act = (action: string, item?: string, body?: unknown) => async () => {
    setBusy(true); setError('');
    try { await planAction(id, action, item, body); await refresh(); return true; } catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work.'); return false; }
    finally { setBusy(false); }
  };
  if (!plan) return error ? <p role="alert">{error}</p> : <p role="status" className="muted">Loading…</p>;
  const shown = plan.items.filter(item => item.state !== 'removed'), removed = plan.items.filter(item => item.state === 'removed');
  const open = shown.filter(item => item.state === 'proposed').length;
  const titleOf = (key: string) => plan.items.find(item => item.key === key)?.title || key;
  return <article className="plan">
    <header className="plan-head">
      <div className="factory-line"><h1>Plan {plan.id}</h1><span className={`factory-run-status factory-run-${PLAN_TONE[plan.state]}`}>{PLAN_LABEL[plan.state]}</span></div>
      <p className="muted small">{plan.repositoryName}{plan.itemCount ? ` · ${plan.doneCount} of ${plan.itemCount} done` : ''}{plan.totalUsd !== null ? ` · ${usd(plan.totalUsd)} so far` : ''}</p>
    </header>
    <p className="plan-request">{plan.request}</p>
    {plan.state === 'researching' && <p role="status" className="plan-note"><span className="spinner" aria-hidden="true" /> Draken is reading the code and writing the plan. This takes several minutes.</p>}
    {plan.problem && <p role="alert" className="plan-problem">{plan.problem}</p>}
    {error && <p role="alert">{error}</p>}
    {plan.understood && <section aria-label="As understood"><h2>As understood</h2><p>{plan.understood}</p>
      {!!plan.notInPlan.length && <><h3>Not in this plan</h3><ul>{plan.notInPlan.map((text, i) => <li key={i}>{text}</li>)}</ul></>}
      {!!plan.unknown.length && <><h3>Could not find out</h3><ul>{plan.unknown.map((text, i) => <li key={i}>{text}</li>)}</ul></>}
      {!plan.agentsFile && <p className="muted small">This repository has no AGENTS.md, so the research had no rules of the repository.</p>}
    </section>}
    <div className="factory-run-actions">
      {open > 1 && <button className="btn btn-primary" type="button" disabled={busy} onClick={act('approve')}>Approve all {open} items</button>}
      {plan.state === 'failed' && <button className="btn btn-primary" type="button" disabled={busy} onClick={act('resume')}>Research again</button>}
      {plan.state === 'stopped' && <button className="btn btn-secondary" type="button" disabled={busy} onClick={act('resume')}>Let the plan go on</button>}
      {!['stopped', 'done', 'failed'].includes(plan.state) && <button className="btn btn-secondary" type="button" disabled={busy} onClick={act('stop')}>Stop the plan</button>}
    </div>
    <ol className="plan-items">{shown.map((item, index) => <Item key={item.key} plan={plan.id} item={item} number={index + 1} busy={busy || plan.state === 'researching'} titleOf={titleOf} navigate={navigate}
      earlier={shown.slice(0, index)} act={act} up={index > 0 ? shown[index - 1].key : undefined} down={index < shown.length - 1 ? shown[index + 2]?.key ?? null : undefined} />)}</ol>
    {!!removed.length && <p className="muted small">Removed: {removed.map(item => item.title).join('; ')}</p>}
    {!!plan.work.length && <details className="plan-work"><summary>What the planning cost</summary><ul>{plan.work.map((entry, i) => <li key={i}>
      {entry.kind === 'search' ? 'History search' : entry.kind === 'research' ? (entry.itemKey ? `Revision of “${titleOf(entry.itemKey)}”` : 'Research') : `Check before “${titleOf(entry.itemKey || '')}”`}
      {entry.costUsd !== null && ` · ${usd(entry.costUsd)}`} · {when(entry.createdAt)}{entry.note && <span className="muted"> · {entry.note}</span>}</li>)}</ul></details>}
  </article>;
}

function Item({ plan, item, number, busy, earlier, titleOf, act, up, down, navigate }: { plan: number; item: PlanItemView; number: number; busy: boolean; earlier: PlanItemView[]; titleOf: (key: string) => string;
  act: (action: string, item?: string, body?: unknown) => () => Promise<boolean>; up?: string; down?: string | null; navigate: (to: string) => void }) {
  const [mode, setMode] = useState<'' | 'edit' | 'note'>(''), [note, setNote] = useState('');
  const [draft, setDraft] = useState({ title: item.title, what: item.what, doneWhen: item.doneWhen, inputs: item.inputs, allow: item.allow, startsFrom: item.startsFrom });
  const open = item.messageId === null, canRevise = open || item.state === 'blocked';
  return <li className={`plan-item is-${item.state}`} aria-label={item.title}>
    <div className="factory-line plan-item-head"><h3><span className="plan-item-number">{number}</span> {item.title}</h3><span className={`factory-run-status factory-run-${ITEM_TONE[item.state]}`}>{ITEM_LABEL[item.state]}</span></div>
    <p className="muted small">{item.workflowName ? <>{item.workflowName} · {item.repositoryName}</> : <>No saved workflow can do this yet</>}{item.costUsd !== null && ` · ${usd(item.costUsd)}`}</p>
    {item.change && <p className="plan-change"><strong>Changed since you saw it:</strong> {item.change}</p>}
    {item.missing && <p className="plan-change"><strong>Missing:</strong> {item.missing}</p>}
    {mode === 'edit' ? <form className="inbox-form plan-edit" aria-label={`Change “${item.title}”`} onSubmit={async event => { event.preventDefault(); if (await act('edit', item.key, draft)()) setMode(''); }}>
      <label>Title<input className="input" value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
      <label>What and why<textarea rows={4} value={draft.what} onChange={event => setDraft({ ...draft, what: event.target.value })} /></label>
      {item.inputFields.map(field => <label key={field.name}>{field.label}<textarea rows={3} value={draft.inputs[field.name] || ''} required={field.required}
        onChange={event => setDraft({ ...draft, inputs: { ...draft.inputs, [field.name]: event.target.value } })} /></label>)}
      {!!item.outside.length && <fieldset><legend>May do outside the run</legend>{item.outside.map(action => <label key={action.id} className="plan-check"><input type="checkbox" checked={draft.allow.includes(action.id)}
        onChange={event => setDraft({ ...draft, allow: event.target.checked ? [...draft.allow, action.id] : draft.allow.filter(id => id !== action.id) })} />{action.label}</label>)}</fieldset>}
      <label>Starts from<select value={draft.startsFrom} onChange={event => setDraft({ ...draft, startsFrom: event.target.value })}>
        <option value="">The default branch (earlier work is merged first)</option>
        {earlier.filter(other => item.dependsOn.includes(other.key)).map(other => <option key={other.key} value={other.key}>The branch of “{other.title}”</option>)}</select></label>
      <label>Done when<textarea rows={2} value={draft.doneWhen} onChange={event => setDraft({ ...draft, doneWhen: event.target.value })} /></label>
      <div className="factory-run-actions"><button className="btn btn-primary" type="submit" disabled={busy}>Save</button><button className="btn btn-secondary" type="button" onClick={() => setMode('')}>Cancel</button></div>
    </form> : <>
      <p>{item.what}</p>
      {!!item.images.length && <div className="plan-images"><p className="plan-images-note small">Draft made during research, not the result</p>
        {item.images.map(image => <PlanImage key={image.file} plan={plan} file={image.file} caption={image.caption} />)}</div>}
      {!!item.decisions.length && <div className="plan-decisions"><h4>Decisions</h4><ul>{item.decisions.map((decision, i) => <li key={i}><strong>{decision.choice}</strong>
        <span className="plan-instead">Not: {decision.instead}</span><span>Why: {decision.reason}</span></li>)}</ul></div>}
      {item.inputFields.some(field => item.inputs[field.name]) && <details className="plan-inputs"><summary>What the run will be told</summary>
        <dl className="plan-facts">{item.inputFields.filter(field => item.inputs[field.name]).map(field => <div key={field.name}><dt>{field.label}</dt><dd>{item.inputs[field.name]}</dd></div>)}</dl></details>}
      <dl className="plan-facts">
        {!!item.outside.length && <div><dt>May do outside the run</dt><dd>{item.outside.filter(action => action.allowed).map(action => action.label).join(', ') || 'Nothing'}
          {item.outside.some(action => !action.allowed) && <span className="muted"> · not allowed: {item.outside.filter(action => !action.allowed).map(action => action.label).join(', ')}</span>}</dd></div>}
        <div><dt>Starts from</dt><dd>{item.startsFrom ? `The branch of “${titleOf(item.startsFrom)}”` : 'The default branch'}{!!item.dependsOn.length && <span className="muted"> · after {item.dependsOn.map(titleOf).join(', ')}</span>}</dd></div>
        <div><dt>Done when</dt><dd>{item.doneWhen}</dd></div>
        {!!item.evidence.length && <div><dt>Relies on</dt><dd><ul className="plan-evidence">{item.evidence.map((entry, i) => <li key={i}>
          {/^H[a-f0-9]{24}$/.test(entry.ref) ? <a href={`/history/${entry.ref}`} target="_blank" rel="noopener noreferrer">earlier work</a> : <code>{entry.ref}</code>} <span className="muted">{entry.note}</span></li>)}</ul></dd></div>}
      </dl>
    </>}
    {mode === 'note' && <form className="inbox-reply" aria-label={`Note on “${item.title}”`} onSubmit={async event => { event.preventDefault(); if (await act('note', item.key, { text: note })()) { setMode(''); setNote(''); } }}>
      <textarea rows={3} aria-label="What should change" placeholder="What should change? Draken researches again from this plan and your note." value={note} required onChange={event => setNote(event.target.value)} />
      <div className="factory-run-actions"><button className="btn btn-primary" type="submit" disabled={busy || !note.trim()}>Revise</button><button className="btn btn-secondary" type="button" onClick={() => setMode('')}>Cancel</button></div>
    </form>}
    {mode === '' && <div className="factory-run-actions">
      {item.state === 'proposed' && <button className="btn btn-primary" type="button" disabled={busy} onClick={act('approve', item.key)}>Approve</button>}
      {item.state === 'blocked' && <button className="btn btn-primary" type="button" disabled={busy} title="Start its work again as it was approved, from the start. To continue from what it already changed, reply in its thread." onClick={act('restart', item.key)}>Start again</button>}
      {item.messageId !== null && <a className="btn btn-secondary" href={`/inbox/${item.messageId}`} onClick={event => linkClick(event, navigate, `/inbox/${item.messageId}`)}>Open its thread</a>}
      {open && !!item.workflowName && <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => setMode('edit')}>Change</button>}
      {canRevise && <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => setMode('note')}>Ask Draken to revise</button>}
      {canRevise && <button className="btn btn-secondary" type="button" disabled={busy} onClick={act('remove', item.key)}>Remove</button>}
      {open && up !== undefined && <button className="icon-button" type="button" aria-label="Move up" disabled={busy} onClick={act('move', item.key, { before: up })}><ArrowUp size={16} aria-hidden="true" /></button>}
      {open && down !== undefined && <button className="icon-button" type="button" aria-label="Move down" disabled={busy} onClick={act('move', item.key, down === null ? {} : { before: down })}><ArrowDown size={16} aria-hidden="true" /></button>}
    </div>}
  </li>;
}
