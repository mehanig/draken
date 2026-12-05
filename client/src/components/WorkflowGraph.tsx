import type { WorkflowGraph as Graph } from '../../../src/workflow-learning';

const seen = (count: number, tasks: number) => count ? `seen in ${count} of ${tasks} ${tasks === 1 ? 'task' : 'tasks'}` : 'not seen in past tasks';

/** Learned blocks in main-path order; optional arrows under the block they leave. */
export function WorkflowGraph({ graph, path }: { graph: Graph; path: string }) {
  const label = (id: string) => id === 'done' ? 'Done' : graph.blocks.find(block => block.id === id)?.label || id;
  const others = graph.blocks.filter(block => !graph.mainPath.includes(block.id)).map(block => block.id);
  const item = (id: string) => {
    const block = graph.blocks.find(b => b.id === id)!, main = graph.edges.find(e => e.from === id && e.kind === 'main')!;
    const optional = graph.edges.filter(e => e.from === id && e.kind === 'optional');
    return <li key={id}>
      <strong>{block.label}</strong>{block.external && <span className="muted small"> · outside effect</span>}
      <p className="muted small">{block.instruction}</p>
      {!graph.mainPath.includes(id) && <p className="small">Then {label(main.to)} <span className="muted">· {seen(main.support, graph.tasks)}</span></p>}
      {!!optional.length && <ul className="small">{optional.map(edge => <li key={edge.to}>Or {label(edge.to)}: {edge.when} <span className="muted">· {seen(edge.support, graph.tasks)}</span></li>)}</ul>}
    </li>;
  };
  return <section className="workflow-graph" aria-label="Workflow blocks">
    <h3>Blocks</h3>
    <ol>{graph.mainPath.map(item)}</ol>
    {!!others.length && <><p className="muted small">Reached only through optional arrows:</p><ul>{others.map(item)}</ul></>}
    <p className="muted small factory-location-path">{path}</p>
  </section>;
}
