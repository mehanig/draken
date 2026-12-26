import { useState } from 'react';
import { GraphCanvas, BlockPanel, ScriptText, DOT_HEADER, INK, labelDot, quoteDot, blockLink, shortName } from './GraphCanvas';
import { runScript } from '../api';
import type { RunDetail } from '../../../src/factory/workspace-types';

const STATUS_FILL: Record<string, string> = { success: INK.success, fail: INK.fail };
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
    `  start [shape=Mdiamond, label="Start", fillcolor="${INK.end}", fontcolor="${INK.endText}"]`,
    `  done [shape=Msquare, label="Done", ${reached('done') ? `fillcolor="${INK.end}", fontcolor="${INK.endText}"` : `fillcolor="${INK.unused}", fontcolor="${INK.unusedText}", color="${INK.unusedLine}"`}]`];
  if (reached('stop')) lines.push(`  stopped [shape=octagon, label="Stopped", fillcolor="${INK.fail}", color="${INK.alarm}", penwidth=2]`);
  // A called workflow the run never entered is one box; only workflows the run went into show their blocks.
  const groups = [...run.calls].sort((a, b) => a.prefix.length - b.prefix.length);
  const entered = (prefix: string) => run.blocks.some(b => b.id.startsWith(prefix)) || !!current?.startsWith(prefix);
  const closed = groups.filter(g => !entered(g.prefix) && !groups.some(h => h !== g && g.prefix.startsWith(h.prefix) && !entered(h.prefix)));
  const owner = (block: string) => closed.find(g => block.startsWith(g.prefix));
  const node = (block: string) => { const g = owner(block); return g ? `c${groups.indexOf(g)}` : id(block); };
  const nodes = new Map<string, string>();
  for (const group of closed) nodes.set(group.prefix, `c${groups.indexOf(group)} [label=${labelDot(`→ ${shortName(group.name)}`)}, tooltip=${quoteDot(`Runs “${group.name}”. Not entered in this run.`)}, style="filled,dashed", fillcolor="${INK.unused}", fontcolor="${INK.unusedText}", color="${INK.optional}"]`);
  for (const block of graph.blocks.filter(b => !owner(b.id))) {
    const visit = visits.get(block.id), now = current === block.id;
    const style = now ? `fillcolor="${INK.changed}", penwidth=2.6` : visit ? `fillcolor="${STATUS_FILL[visit.status] || INK.block}", penwidth=2.2` : `fillcolor="${INK.unused}", fontcolor="${INK.unusedText}", color="${INK.unusedLine}"`;
    const extra = [...(block.script ? [`script: ${block.script.split('/').pop()}`] : []), ...(visit && visit.count > 1 ? [`×${visit.count}`] : []), ...(now ? [run.current?.asking ? 'waiting for you' : 'running'] : [])];
    nodes.set(block.id, `${id(block.id)} [label=${labelDot(block.label, extra)}, tooltip=${quoteDot(block.instruction)}, ${block.script ? 'shape=component, ' : ''}${block.start ? 'shape=cds, margin="0.3,0.12", ' : ''}${block.ask ? 'shape=hexagon, margin="0.2,0.1", ' : ''}${blockLink(block.id)}, ${style}]`);
  }
  // Blocks of a called workflow the run went into sit in a frame named after it; nested calls nest.
  const framed = groups.filter(g => entered(g.prefix));
  const inside = (prefix: string) => framed.filter(g => g.prefix !== prefix && g.prefix.startsWith(prefix)
    && !framed.some(h => h.prefix !== prefix && h.prefix !== g.prefix && h.prefix.startsWith(prefix) && g.prefix.startsWith(h.prefix)));
  const emit = (prefix: string, depth: number) => {
    const pad = '  '.repeat(depth + 1), children = inside(prefix);
    for (const [block, line] of nodes) if (block.startsWith(prefix) && !children.some(g => block.startsWith(g.prefix))) lines.push(pad + line);
    for (const group of children) {
      // A few short left-aligned lines keep the name clear of the arrows through the middle of the frame.
      const name = labelDot(`→ ${shortName(group.name, 40)}`, [], 18).replace(/\\n/g, '\\l').replace(/"$/, '\\l"');
      lines.push(`${pad}subgraph cluster_${groups.indexOf(group)} { label=${name}; tooltip=${quoteDot(group.name)}; style="dashed"; color="${INK.optional}"; fontcolor="${INK.optional}"; fontname="Helvetica"; fontsize=10; labeljust="l"; margin=40`);
      emit(group.prefix, depth + 1); lines.push(`${pad}}`);
    }
  };
  emit('', 0);
  const edges = [{ from: 'start', to: graph.start, kind: 'main' }, ...graph.edges];
  if (reached('stop')) for (const block of run.blocks.filter(b => b.nextId === 'stop' && graph.blocks.some(known => known.id === b.id))) edges.push({ from: block.id, to: 'stop', kind: 'stop' });
  // Arrows that merge into one when a workflow is folded keep the most telling look: taken, then main, then optional.
  const rank = (edge: { from: string; to: string; kind: string }) => steps.has(`${edge.from}>${edge.to}`) ? 0 : edge.kind === 'main' ? 1 : 2;
  const drawn = new Set<string>();
  for (const edge of [...edges].sort((a, b) => rank(a) - rank(b))) {
    const from = node(edge.from), to = node(edge.to), key = `${from}>${to}`;
    if ((from === to && owner(edge.from)) || drawn.has(key)) continue;
    drawn.add(key);
    const order = steps.get(`${edge.from}>${edge.to}`);
    const look = order ? `color="${INK.optional}", penwidth=3, fontcolor="${INK.optional}", xlabel=${quoteDot(order.join(', '))}` : `color="${INK.unusedLine}", ${edge.kind === 'main' ? 'penwidth=1.2' : 'style=dashed, penwidth=1'}`;
    lines.push(`  ${from} -> ${to} [${look}${edge.kind === 'main' ? ', weight=10' : ', weight=1, constraint=false'}]`);
  }
  lines.push('}');
  return lines.join('\n');
}

export function RunGraph({ run }: { run: RunDetail }) {
  const [open, setOpen] = useState('');
  if (!run.graph) return null;
  const route = run.blocks.map(b => b.label).join(', then ') || 'not started';
  const shown = run.graph.blocks.find(block => block.id === open), results = run.blocks.filter(block => block.id === open);
  return <figure className="workflow-graph-drawing run-graph">
    <GraphCanvas onBlock={setOpen} selected={open} panel={shown && <BlockPanel title={shown.label} onClose={() => setOpen('')}>
      <p className="muted small">{shown.call ? 'Runs another workflow in its own repository and waits for its report' : shown.script ? `Run by the script ${shown.script.split('/').pop()}, not by the model` : shown.start ? 'Sends an Inbox message; no model is asked' : shown.ask ? 'Waits for a person’s approval in the Inbox; no model is asked' : shown.publish ? `Draken takes the website in ${shown.publish}/ for you to publish; no model is asked` : 'Done by the model'}{shown.external ? ' · outside action' : ''}</p>
      <p>{shown.instruction}</p>
      {results.length ? results.map((result, i) => <div className="graph-block-result" key={i}>
        <p className="small"><strong>{result.status === 'success' ? 'Succeeded' : 'Failed'}</strong>{results.length > 1 ? ` (time ${i + 1} of ${results.length})` : ''}, then {result.next}{result.why ? `: ${result.why}` : ''}</p>
        <pre>{result.summary}</pre>
      </div>) : <p className="muted small">Not used in this run.</p>}
      {shown.start && <><p className="muted small">The message it sends:</p><pre className="graph-block-message">{shown.start}</pre></>}
      {shown.ask && <><p className="muted small">The question it asks:</p><pre className="graph-block-message">{shown.ask}</pre></>}
      {shown.script && <ScriptText name={shown.script} load={() => runScript(run.id, shown.script!)} />}
    </BlockPanel>} dot={runDot(run)} label={`Run route: ${route}`} failure="The run's graph could not be drawn. Its blocks are listed below.">
      <div className="workflow-graph-legend small muted" aria-hidden="true">
      <span><i className="legend-line taken" />taken, in order</span><span><i className="legend-box done" />succeeded</span><span><i className="legend-box failed" />failed</span><span><i className="legend-box unused" />not used</span><span>click a block for its details</span>{!!run.calls.length && <span><i className="legend-box frame" />another workflow</span>}{run.graph!.blocks.some(block => block.script) && <span><i className="legend-box script" />run by a script</span>}
      </div>
    </GraphCanvas>
  </figure>;
}
