import { GraphCanvas, DOT_HEADER, labelDot, quoteDot, shortName } from './GraphCanvas';
import type { RunDetail } from '../../../src/factory/workspace-types';

const STATUS_FILL: Record<string, string> = { success: '#dfeee4', fail: '#fbe0dc' };
/** The graph a run used, with its route: visited blocks by result, arrows taken in order, untouched parts greyed out. */
function runDot(run: RunDetail): string {
  const graph = run.graph!, id = (block: string) => ['start', 'done'].includes(block) ? block : block === 'stop' ? 'stopped' : `b${graph.blocks.findIndex(b => b.id === block)}`;
  const visits = new Map<string, { status: string; count: number }>(), steps = new Map<string, number[]>();
  run.blocks.forEach((block, i) => {
    visits.set(block.id, { status: block.status, count: (visits.get(block.id)?.count || 0) + 1 });
    const key = `${block.id}>${block.nextId}`; steps.set(key, [...(steps.get(key) || []), i + 2]);
  });
  if (run.blocks.length) steps.set(`start>${graph.start}`, [1]);
  const last = run.blocks[run.blocks.length - 1], current = run.status === 'running' ? (last ? last.nextId : graph.start) : undefined;
  const reached = (block: string) => run.blocks.some(b => b.nextId === block);
  const lines = ['digraph run {', ...DOT_HEADER,
    `  start [shape=Mdiamond, label="Start", fillcolor="#111111", fontcolor="white"]`,
    `  done [shape=Msquare, label="Done", ${reached('done') ? 'fillcolor="#111111", fontcolor="white"' : 'fillcolor="#e5e4de", fontcolor="#8a887f", color="#a9a79f"'}]`];
  if (reached('stop')) lines.push('  stopped [shape=octagon, label="Stopped", fillcolor="#fbe0dc", color="#e33b2e", penwidth=2]');
  const nodes = new Map<string, string>();
  for (const block of graph.blocks) {
    const visit = visits.get(block.id), now = current === block.id;
    const style = now ? 'fillcolor="#fff0b8", penwidth=2.6' : visit ? `fillcolor="${STATUS_FILL[visit.status] || '#f2f0e9'}", penwidth=2.2` : 'fillcolor="#e5e4de", fontcolor="#8a887f", color="#a9a79f"';
    const extra = [...(visit && visit.count > 1 ? [`×${visit.count}`] : []), ...(now ? ['running'] : [])];
    nodes.set(block.id, `${id(block.id)} [label=${labelDot(block.label, extra)}, tooltip=${quoteDot(block.instruction)}, ${style}]`);
  }
  // Blocks that came from a called workflow sit in a frame named after it; nested calls nest.
  const groups = [...run.calls].sort((a, b) => a.prefix.length - b.prefix.length);
  const inside = (prefix: string) => groups.filter(g => g.prefix !== prefix && g.prefix.startsWith(prefix)
    && !groups.some(h => h.prefix !== prefix && h.prefix !== g.prefix && h.prefix.startsWith(prefix) && g.prefix.startsWith(h.prefix)));
  const emit = (prefix: string, depth: number) => {
    const pad = '  '.repeat(depth + 1), children = inside(prefix);
    for (const [block, line] of nodes) if (block.startsWith(prefix) && !children.some(g => block.startsWith(g.prefix))) lines.push(pad + line);
    for (const group of children) {
      // A few short left-aligned lines keep the name clear of the arrows through the middle of the frame.
      const name = labelDot(`→ ${shortName(group.name, 40)}`, [], 18).replace(/\\n/g, '\\l').replace(/"$/, '\\l"');
      lines.push(`${pad}subgraph cluster_${groups.indexOf(group)} { label=${name}; tooltip=${quoteDot(group.name)}; style="dashed"; color="#9136d8"; fontcolor="#9136d8"; fontname="Helvetica"; fontsize=10; labeljust="l"; margin=40`);
      emit(group.prefix, depth + 1); lines.push(`${pad}}`);
    }
  };
  emit('', 0);
  const edges = [{ from: 'start', to: graph.start, kind: 'main' }, ...graph.edges];
  if (reached('stop')) for (const block of run.blocks.filter(b => b.nextId === 'stop')) edges.push({ from: block.id, to: 'stop', kind: 'stop' });
  for (const edge of edges) {
    const order = steps.get(`${edge.from}>${edge.to}`);
    const look = order ? `color="#9136d8", penwidth=3, fontcolor="#9136d8", xlabel=${quoteDot(order.join(', '))}` : `color="#b9b7af", ${edge.kind === 'main' ? 'penwidth=1.2' : 'style=dashed, penwidth=1'}`;
    lines.push(`  ${id(edge.from)} -> ${id(edge.to)} [${look}${edge.kind === 'main' ? ', weight=10' : ', weight=1, constraint=false'}]`);
  }
  lines.push('}');
  return lines.join('\n');
}

export function RunGraph({ run }: { run: RunDetail }) {
  if (!run.graph) return null;
  const route = run.blocks.map(b => b.label).join(', then ') || 'not started';
  return <figure className="workflow-graph-drawing run-graph">
    <div className="workflow-graph-legend small muted" aria-hidden="true">
      <span><i className="legend-line taken" />taken, in order</span><span><i className="legend-box done" />succeeded</span><span><i className="legend-box failed" />failed</span><span><i className="legend-box unused" />not used</span>{!!run.calls.length && <span><i className="legend-box frame" />from a called workflow</span>}
    </div>
    <GraphCanvas dot={runDot(run)} label={`Run route: ${route}`} failure="The run's graph could not be drawn. Its blocks are listed below." />
  </figure>;
}
