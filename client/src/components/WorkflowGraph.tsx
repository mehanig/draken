import { useState } from 'react';
import { rebuildWorkflowGraph } from '../api';
import type { SavedGraph } from '../../../src/factory/types';

const seen = (count: number, tasks: number) => count ? `seen in ${count} of ${tasks} ${tasks === 1 ? 'task' : 'tasks'}` : 'not seen in past tasks';

/** Learned blocks in main-path order; optional arrows under the block they leave. */
export function WorkflowGraph({ id, saved }: { id: string; saved: Extract<SavedGraph, { status: 'ready' }> }) {
  const graph = saved.value, [requested, setRequested] = useState(false), [error, setError] = useState('');
  const label = (block: string) => block === 'done' ? 'Done' : graph.blocks.find(b => b.id === block)?.label || block;
  const others = graph.blocks.filter(block => !graph.mainPath.includes(block.id)).map(block => block.id);
  const item = (blockId: string) => {
    const block = graph.blocks.find(b => b.id === blockId)!, main = graph.edges.find(e => e.from === blockId && e.kind === 'main')!;
    const optional = graph.edges.filter(e => e.from === blockId && e.kind === 'optional');
    return <li key={blockId}>
      <strong>{block.label}</strong>{block.external && <span className="muted small"> · outside effect</span>}
      <p className="muted small">{block.call ? `Runs the saved workflow “${saved.calls[block.call]}”. ` : ''}{block.instruction}</p>
      {!graph.mainPath.includes(blockId) && <p className="small">Then {label(main.to)} <span className="muted">· {seen(main.support, graph.tasks)}</span></p>}
      {!!optional.length && <ul className="small">{optional.map(edge => <li key={edge.to}>Or {label(edge.to)}: {edge.when} <span className="muted">· {seen(edge.support, graph.tasks)}</span></li>)}</ul>}
    </li>;
  };
  return <section className="workflow-graph" aria-label="Workflow blocks">
    <h3>Blocks</h3>
    <ol>{graph.mainPath.map(item)}</ol>
    {!!others.length && <><p className="muted small">Reached only through optional arrows:</p><ul>{others.map(item)}</ul></>}
    {saved.problem && <p className="small" role="alert">Last update failed: {saved.problem}</p>}
    <p className="muted small factory-location-path">{saved.change ? `${saved.change} · ` : ''}{saved.path}</p>
    {saved.updating || requested ? <p className="muted small" role="status">Relearning at the next preparation.</p>
      : <button className="btn btn-secondary" type="button" onClick={async () => {
        try { await rebuildWorkflowGraph(id); setRequested(true); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not request relearning.'); }
      }}>Relearn blocks</button>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
