import type { SavedGraph } from '../../../src/factory/types';

const seen = (count: number, tasks: number) => count ? `seen in ${count} of ${tasks} ${tasks === 1 ? 'task' : 'tasks'}` : 'not seen in past tasks';

/** The graph as text: blocks in main-path order with their instructions; optional arrows under the block they leave. */
export function WorkflowGraph({ saved }: { saved: Extract<SavedGraph, { status: 'ready' }> }) {
  const graph = saved.value;
  const label = (block: string) => block === 'done' ? 'Done' : graph.blocks.find(b => b.id === block)?.label || block;
  const others = graph.blocks.filter(block => !graph.mainPath.includes(block.id)).map(block => block.id);
  const item = (blockId: string) => {
    const block = graph.blocks.find(b => b.id === blockId)!, main = graph.edges.find(e => e.from === blockId && e.kind === 'main')!;
    const optional = graph.edges.filter(e => e.from === blockId && e.kind === 'optional');
    return <li key={blockId}>
      <strong>{block.label}</strong>{block.external && <span className="muted small"> · outside effect</span>}{block.script && <span className="muted small"> · run by the script {block.script}</span>}{block.start && <span className="muted small"> · sends an Inbox message</span>}{block.ask && <span className="muted small"> · waits for a person’s approval</span>}{block.publish && <span className="muted small"> · hands over the website in {block.publish}/</span>}{!!block.skills?.length && <span className="muted small"> · uses skill {block.skills.join(', ')}</span>}
      <p className="muted small">{block.call ? `Runs the saved workflow “${saved.calls[block.call]}”. ` : ''}{block.instruction}</p>
      {!graph.mainPath.includes(blockId) && <p className="small">Then {label(main.to)} <span className="muted">· {seen(main.support, graph.tasks)}</span></p>}
      {!!optional.length && <ul className="small">{optional.map(edge => <li key={edge.to}>Or {label(edge.to)}: {edge.when} <span className="muted">· {seen(edge.support, graph.tasks)}</span></li>)}</ul>}
    </li>;
  };
  return <section className="workflow-graph" aria-label="Workflow blocks">
    <h3>Blocks</h3>
    <ol>{graph.mainPath.map(item)}</ol>
    {!!others.length && <><p className="muted small">Reached only through optional arrows:</p><ul>{others.map(item)}</ul></>}
  </section>;
}
