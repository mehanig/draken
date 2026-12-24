import { statusClass } from '../status';
import { useCallback, useEffect, useRef, useState } from 'react';
import { factoryRuns } from '../api';
import { RunView } from './RunView';
import type { ListedRun } from '../../../src/factory/workspace-types';

import { when } from '../when';

/** A run that another run started stands right under that run, when both are in the list. */
function nested(runs: ListedRun[]): ListedRun[] {
  const listed = new Set(runs.map(run => run.id)), under = (id: string): ListedRun[] => runs.filter(run => run.parent?.run === id).reverse().flatMap(run => [run, ...under(run.id)]);
  return runs.filter(run => !run.parent || !listed.has(run.parent.run)).flatMap(run => [run, ...under(run.id)]);
}
/** Every run, newest first. A row opens to show what each block did. Runs name their repository when Factory runs in several. */
export function FactoryRuns({ openWorkflow, severalRepositories }: { openWorkflow: (id: string) => void; severalRepositories: boolean }) {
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
    <ol className="factory-run-list">{nested(runs).map(run => <li key={run.id} className={`${open === run.id ? 'is-open' : ''}${run.parent ? ' is-child' : ''}`}>
      <button type="button" className="factory-run-row" aria-expanded={open === run.id} onClick={() => setOpen(current => current === run.id ? null : run.id)}>
        <span className={statusClass(run.status)}>{run.status}</span>
        <span className="factory-run-name">{run.parent && <span className="muted" title="Started by the run above, at a call block">↳ </span>}{run.workflowName}{(severalRepositories || run.parent) && run.repository && <span className="muted small"> · {run.repository.split('/').pop()}</span>}</span>
        <span className="factory-run-ref muted small">{run.ref}{run.commit ? ` · ${run.commit.slice(0, 7)}` : ''}</span>
        <time className="muted small" dateTime={run.createdAt}>{when(run.createdAt)}</time>
      </button>
      {open === run.id && <RunView id={run.id} openWorkflow={openWorkflow} onChange={() => void load()} answerInInbox />}
    </li>)}</ol>
    {next && <button className="btn btn-secondary" type="button" onClick={() => void load(next)}>Load older runs</button>}
  </section>;
}
