import { statusClass } from '../status';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, Factory, Inbox as InboxIcon, PenLine, Plus, Repeat, Settings, User } from 'lucide-react';
import { cancelInbox, inbox, inboxThread, periodicMessages, replyInbox, answerInbox, resumePeriodic, retryInbox, sendManualMessage, sendPeriodicMessage, stopPeriodic } from '../api';
import { RunView } from '../components/RunView';
import { requestId } from '../request-id';
import { when } from '../when';
import { linkClick } from '../navigation';
import { INBOX_FILTERS, PERIODIC_INTERVALS, type InboxFilter } from '../../../src/inbox/types';
import type { InboxEvent, InboxItem, InboxStatus, InboxThread, Periodic, PeriodicSchedule } from '../../../src/inbox/types';
import '../styles/factory.css';
import '../styles/inbox.css';

const ACTIVE: InboxStatus[] = ['new', 'selecting', 'queued', 'running'];
const RETRY: InboxStatus[] = ['needs_workflow', 'cannot_start', 'interrupted', 'failed'];
const LABEL: Record<InboxStatus, string> = { new: 'New', selecting: 'Choosing workflow', needs_reply: 'Needs reply', needs_workflow: 'Needs workflow',
  cannot_start: 'Can’t start', declined: 'Declined', queued: 'Queued', running: 'Running', completed: 'Completed', blocked: 'Blocked', failed: 'Failed',
  cancelled: 'Cancelled', interrupted: 'Interrupted' };
const FILTER_LABEL: Record<InboxFilter, string> = { needs_you: 'Needs you', working: 'Working', stopped: 'Stopped', done: 'Done', periodic: 'Periodic' };
const TONE: Partial<Record<InboxStatus, string>> = { needs_reply: 'asking', needs_workflow: 'asking', cannot_start: 'failed', interrupted: 'failed', failed: 'failed',
  completed: 'completed', selecting: 'running', queued: 'running', running: 'running', new: 'running', blocked: 'blocked', declined: 'cancelled', cancelled: 'cancelled' };
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const ConnectorIcon = ({ id }: { id: string }) => id === 'inboxManual' ? <PenLine size={14} aria-hidden="true" />
  : id === 'inboxPeriodic' ? <Repeat size={14} aria-hidden="true" /> : <InboxIcon size={14} aria-hidden="true" />;
/** "every 10 minutes", "every hour", "every 6 hours", "every day", "every week". */
const every = (minutes: number) => {
  const [count, unit] = minutes % 10080 === 0 ? [minutes / 10080, 'week'] : minutes % 1440 === 0 ? [minutes / 1440, 'day'] : minutes % 60 === 0 ? [minutes / 60, 'hour'] : [minutes, 'minute'];
  return count === 1 ? `every ${unit}` : `every ${count} ${unit}s`;
};

/** How a repeating message stands, with the button to stop it or to repeat it again. Used in the opened message and in the Periodic list. */
function Repeating({ periodic, onChange }: { periodic: Periodic; onChange: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const act = (operation: (id: number) => Promise<void>) => async () => {
    setBusy(true);
    try { await operation(periodic.id); setError(''); onChange(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work.'); }
    finally { setBusy(false); }
  };
  return <p className="inbox-periodic small">
    <Repeat size={14} aria-hidden="true" />
    <span>{periodic.active ? <>Repeats {every(periodic.everyMinutes)} · next <time dateTime={periodic.nextAt}>{when(periodic.nextAt)}</time>{periodic.waiting ? ', skipped while the latest one is open' : ''}</>
      : <>Repeated {every(periodic.everyMinutes)} · stopped</>}</span>
    {periodic.active ? <button className="btn btn-secondary" type="button" disabled={busy} onClick={act(stopPeriodic)}>Stop repeating</button>
      : <button className="btn btn-secondary" type="button" disabled={busy} onClick={act(resumePeriodic)}>Repeat again</button>}
    {error && <span role="alert">{error}</span>}
  </p>;
}

function Status({ item }: { item: Pick<InboxItem, 'status' | 'place'> }) {
  return <span className={`${statusClass(TONE[item.status] || '')} inbox-status`}>
    {item.status === 'selecting' && <span className="spinner inbox-spinner" aria-hidden="true" />}
    {LABEL[item.status]}{item.status === 'queued' && item.place ? ` · ${ordinal(item.place)}` : ''}</span>;
}

/** Work requests from connectors, each with what Factory decided and did. The list alone, or on the left with the open message on the right. */
export function Inbox({ selected, navigate }: { selected: number | 'new' | null; navigate: (to: string) => void }) {
  const [filter, setFilter] = useState<InboxFilter | undefined>();
  const [items, setItems] = useState<InboxItem[]>([]), [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const [schedules, setSchedules] = useState<PeriodicSchedule[]>([]);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (before?: string) => {
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    try {
      const [page, repeating] = await Promise.all([inbox(before, controller.signal, filter), filter === 'periodic' ? periodicMessages(controller.signal) : []]);
      if (controller.signal.aborted) return;
      setSchedules(repeating.filter(schedule => schedule.active));
      setItems(previous => before ? [...previous, ...page.items] : page.items); setNext(page.next); setError('');
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'The Inbox is unavailable.'); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, [filter]);
  useEffect(() => { setItems([]); setNext(null); setLoading(true); void load(); return () => request.current?.abort(); }, [load]);
  const working = filter !== undefined || items.some(item => ACTIVE.includes(item.status));
  useEffect(() => { if (!working) return; const timer = setInterval(() => void load(), 3000); return () => clearInterval(timer); }, [working, load]);
  const go = (to: string) => (event: React.MouseEvent) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return; event.preventDefault(); navigate(to); };
  return <main className={`inbox-page${selected === null ? '' : ' has-selection'}`} aria-label="Inbox">
    <section className="inbox-list" aria-label="Messages">
      <div className="factory-heading inbox-heading"><h1>Inbox</h1>
        <a className="btn btn-primary" href="/inbox/new" onClick={go('/inbox/new')}><Plus size={16} aria-hidden="true" />New message</a></div>
      <select className="inbox-filter" aria-label="Show" value={filter ?? ''} onChange={event => setFilter((event.target.value || undefined) as InboxFilter | undefined)}>
        <option value="">All</option>
        {INBOX_FILTERS.map(value => <option key={value} value={value}>{FILTER_LABEL[value]}</option>)}
      </select>
      {error && <p role="alert">{error}</p>}
      {filter === 'periodic' && !!schedules.length && <ul className="inbox-schedules" aria-label="Repeating messages">{schedules.map(schedule => <li key={schedule.id}>
        {schedule.lastMessageId ? <a className="inbox-row-title" href={`/inbox/${schedule.lastMessageId}`} onClick={go(`/inbox/${schedule.lastMessageId}`)}>{schedule.title || schedule.preview}</a>
          : <span className="inbox-row-title">{schedule.title || schedule.preview}</span>}
        <Repeating periodic={schedule} onChange={() => void load()} />
      </li>)}</ul>}
      {loading ? <p role="status">Loading…</p> : !items.length && <p className="muted">{filter ? 'No messages here.' : 'No messages yet.'}</p>}
      <ol>{items.map(item => <li key={item.id}>
        <a href={`/inbox/${item.id}`} onClick={go(`/inbox/${item.id}`)} className="inbox-row" aria-current={selected === item.id ? 'true' : undefined}>
          <span className="inbox-row-title">{item.title || item.preview}</span>
          <span className="inbox-row-meta">{item.repository && <><span className="inbox-repository">{item.repository}</span>{' '}</>}
            <span className="inbox-source"><ConnectorIcon id={item.connector.id} />{item.connector.name}</span>
            {item.workflowName && <>{' '}<span className="inbox-workflow">{item.workflowName}</span></>}</span>
          <span className="inbox-row-foot"><Status item={item} /><time dateTime={item.updatedAt}>{when(item.updatedAt)}</time></span>
        </a></li>)}</ol>
      {next && <button className="btn btn-secondary" type="button" onClick={() => void load(next)}>Load older messages</button>}
    </section>
    {selected !== null && <section className="inbox-detail" aria-label={selected === 'new' ? 'New message' : 'Message'}>
      <a className="inbox-back" href="/inbox" onClick={go('/inbox')}><ArrowLeft size={16} aria-hidden="true" />All messages</a>
      {selected === 'new' ? <NewMessage onSent={id => { void load(); navigate(`/inbox/${id}`); }} />
        : <Thread key={selected} id={selected} onChange={() => void load()} navigate={navigate} />}
    </section>}
  </main>;
}

function NewMessage({ onSent }: { onSent: (id: number) => void }) {
  const [id] = useState(requestId), [title, setTitle] = useState(''), [body, setBody] = useState(''), [sending, setSending] = useState(false), [error, setError] = useState('');
  const [options, setOptions] = useState(false), [repeat, setRepeat] = useState<number | null>(null);
  return <form className="inbox-form" onSubmit={async event => {
    event.preventDefault(); setSending(true);
    try {
      onSent(repeat === null ? (await sendManualMessage(id, title.trim() || undefined, body)).id : (await sendPeriodicMessage(id, title.trim() || undefined, body, repeat)).messageId);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not send.'); setSending(false); }
  }}>
    <div className="inbox-form-head">
      <h2>New message{repeat !== null && <span className="inbox-form-repeat"> · repeats {every(repeat)}</span>}</h2>
      <div className="inbox-options">
        <button className="icon-button" type="button" aria-label="Message options" aria-haspopup="true" aria-expanded={options} onClick={() => setOptions(open => !open)}><Settings size={18} aria-hidden="true" /></button>
        {options && <div className="inbox-options-menu">
          <button className="btn btn-secondary" type="button" aria-pressed={repeat !== null} onClick={() => setRepeat(value => value === null ? 60 : null)}><Repeat size={16} aria-hidden="true" />Periodic</button>
          {repeat !== null && <label>Repeat<select value={repeat} onChange={event => setRepeat(Number(event.target.value))}>
            {PERIODIC_INTERVALS.map(minutes => <option key={minutes} value={minutes}>{every(minutes)}</option>)}</select></label>}
        </div>}
      </div>
    </div>
    <label>Title (optional)<input className="input" value={title} maxLength={200} onChange={event => setTitle(event.target.value)} /></label>
    <label>Request<textarea rows={8} value={body} required onChange={event => setBody(event.target.value)} /></label>
    {error && <p role="alert">{error}</p>}
    <button className="btn btn-primary" type="submit" disabled={sending || !body.trim()}>{sending ? 'Sending…' : repeat === null ? 'Send' : 'Send and repeat'}</button>
  </form>;
}

function Thread({ id, onChange, navigate }: { id: number; onChange: () => void; navigate: (to: string) => void }) {
  const [thread, setThread] = useState<InboxThread | null>(null), [error, setError] = useState(''), [reply, setReply] = useState(''), [busy, setBusy] = useState(false);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try { const value = await inboxThread(id, signal); if (!signal?.aborted) { setThread(value); setError(''); } }
    catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'The message is unavailable.'); }
  }, [id]);
  useEffect(() => { const controller = new AbortController(); void refresh(controller.signal); return () => controller.abort(); }, [refresh]);
  const active = !!thread && ACTIVE.includes(thread.status);
  useEffect(() => { if (!active) return; const timer = setInterval(() => void refresh(), 3000); return () => clearInterval(timer); }, [active, refresh]);
  const act = (operation: () => Promise<void>) => async () => {
    setBusy(true);
    try { await operation(); await refresh(); onChange(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work.'); }
    finally { setBusy(false); }
  };
  const openWorkflow = (workflow: string) => { navigate('/factory'); setTimeout(() => { window.location.hash = `workflow-${workflow}`; }, 0); };
  // A thread opens at its latest entry and stays there while entries arrive or grow, until the reader scrolls up. Then a button
  // leads back down.
  const article = useRef<HTMLElement>(null), following = useRef(true), [away, setAway] = useState(false), loaded = !!thread;
  const toLatest = useCallback((smooth = false) => { following.current = true; setAway(false); article.current?.scrollIntoView({ block: 'end', behavior: smooth ? 'smooth' : 'auto' }); }, []);
  useEffect(() => {
    if (!loaded || !article.current) return;
    // The end of the thread, not of the page: the list beside it can be longer.
    const atLatest = () => article.current!.getBoundingClientRect().bottom - window.innerHeight < 120;
    // Only the reader moving up stops the following. A scroll event can arrive after the thread has grown and before it is
    // scrolled again, so being away from the end is not a sign of that.
    let last = window.scrollY;
    const onScroll = () => { const y = window.scrollY; if (y < last - 4) following.current = false; else if (atLatest()) following.current = true; last = y; setAway(!following.current); };
    const grown = new ResizeObserver(() => { if (following.current) toLatest(); });
    grown.observe(article.current); toLatest();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { grown.disconnect(); window.removeEventListener('scroll', onScroll); };
  }, [loaded, toLatest]);
  if (!thread) return error ? <p role="alert">{error}</p> : <p role="status" className="muted">Loading…</p>;
  // A run that the message's run started in another repository is shown inside that run, not as a run of its own here.
  const lastStartedIndex = thread.events.map(event => event.kind === 'started' && !event.data.firstRun).lastIndexOf(true);
  return <article className="inbox-thread" ref={article}>
    {away && <button type="button" className="icon-button inbox-to-latest" aria-label="Scroll to the latest entry" onClick={() => toLatest(true)}><ArrowDown size={20} /></button>}
    <header className="inbox-thread-head">
      <div className="factory-line"><h2>{thread.title || 'Message'}</h2><Status item={thread} /></div>
      <p className="inbox-thread-meta">{thread.repository && <><span className="inbox-repository">{thread.repository}</span>{' '}</>}
        <span className="inbox-source"><ConnectorIcon id={thread.connector.id} />{thread.connector.name}</span>{' '}<span>{thread.sender}</span>{' '}<time dateTime={thread.createdAt}>{when(thread.createdAt)}</time></p>
    </header>
    {thread.plan && <p className="small"><a href={`/plans/${thread.plan.id}`} onClick={event => linkClick(event, navigate, `/plans/${thread.plan!.id}`)}>An item of plan {thread.plan.id}</a></p>}
    {thread.periodic && <Repeating periodic={thread.periodic} onChange={() => { void refresh(); onChange(); }} />}
    <p className="inbox-request">{thread.request}</p>
    {thread.context && <p className="inbox-context muted small">{thread.context}</p>}
    <ol className="inbox-events">{thread.events.map((event, index) => <Entry key={event.id} event={event} showOutsideActions={index > lastStartedIndex} openWorkflow={openWorkflow} />)}</ol>
    {thread.status === 'queued' && thread.waitingFor && <p className="inbox-waiting small" role="status">
      Waiting for a free run place ({thread.waitingFor.runs.length} of {thread.waitingFor.places} in use{thread.waitingFor.runs.length ? `: ${thread.waitingFor.runs.map(r => r.workflowName).join(', ')}` : ''}). Starts automatically when one is free.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="factory-run-actions">
      {RETRY.includes(thread.status) && <button className="btn btn-primary" type="button" disabled={busy} onClick={act(() => retryInbox(id))}>Retry</button>}
      {['selecting', 'queued'].includes(thread.status) && <button className="btn btn-secondary" type="button" disabled={busy} onClick={act(() => cancelInbox(id))}>Cancel</button>}
    </div>
    {thread.ask && <form className="inbox-reply" aria-label={`Answer “${thread.ask.label}”`} onSubmit={event => event.preventDefault()}>
      <textarea rows={3} aria-label="Note to the run" placeholder="Note to the run (optional)" value={reply} onChange={event => setReply(event.target.value)} />
      <div className="factory-run-actions">
        <button className="btn btn-primary" type="button" disabled={busy} onClick={act(async () => { await answerInbox(id, true, reply); setReply(''); })}>Approve</button>
        <button className="btn btn-secondary" type="button" disabled={busy} onClick={act(async () => { await answerInbox(id, false, reply); setReply(''); })}>Reject</button>
      </div>
    </form>}
    {!active && !thread.ask && <form className="inbox-reply" onSubmit={event => { event.preventDefault(); void act(async () => { await replyInbox(id, reply); setReply(''); })(); }}>
      <textarea rows={3} aria-label="Reply" placeholder="Reply" value={reply} onChange={event => setReply(event.target.value)} />
      <button className="btn btn-primary" type="submit" disabled={busy || !reply.trim()}>Send</button>
    </form>}
  </article>;
}

function Entry({ event, showOutsideActions, openWorkflow }: { event: InboxEvent; showOutsideActions: boolean; openWorkflow: (id: string) => void }) {
  const data = event.data, user = event.author === 'user';
  return <li className={`inbox-event is-${event.kind}${user ? ' is-user' : ''}`}>
    <span className="inbox-event-icon" aria-label={user ? 'You' : 'Factory'}>{user ? <User size={16} /> : <Factory size={16} />}</span>
    <div className="inbox-event-body">
      <p className="inbox-event-text">{event.text}</p>
      {event.kind === 'selected' && <>
        {showOutsideActions && <p className="muted small">{data.allow?.length ? `Allowed: ${data.allow.join(', ')}` : 'No outside actions allowed'}</p>}
        {data.inputs && !!Object.keys(data.inputs).length && <dl className="factory-run-inputs">{Object.entries(data.inputs).map(([name, value]) => <div key={name}><dt>{name.replace(/_/g, ' ')}</dt><dd>{value}</dd></div>)}</dl>}
      </>}
      {event.kind === 'started' && data.firstRun && data.inputs && !!Object.keys(data.inputs).length && <dl className="factory-run-inputs">{Object.entries(data.inputs).map(([name, value]) => <div key={name}><dt>{name.replace(/_/g, ' ')}</dt><dd>{value}</dd></div>)}</dl>}
      {event.kind === 'no_workflow' && (data.closest?.length || data.workflowId) && <p className="small">{data.workflowId ? <button className="text-button" type="button" onClick={() => openWorkflow(data.workflowId!)}>Open workflow</button>
        : <>Closest: {data.closest!.map((workflow, i) => <span key={workflow.id}>{i ? '; ' : ''}<button className="text-button" type="button" onClick={() => openWorkflow(workflow.id)}>{workflow.name}</button></span>)}</>}</p>}
      {event.kind === 'started' && data.runId && !data.firstRun && <RunView id={data.runId} openWorkflow={openWorkflow} />}
      <p className="inbox-event-time">{when(event.createdAt)}{event.costUsd !== null ? ` · $${event.costUsd.toFixed(2)}` : ''}</p>
    </div>
  </li>;
}
