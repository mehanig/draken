import { useEffect, useRef, useState } from 'react';
import { rebuildWorkflowGraph } from '../api';
import type { SavedGraph } from '../../../src/factory/types';

type Ready = Extract<SavedGraph, { status: 'ready' }>;
const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
const quote = (value: string) => `"${escape(value)}"`;
/** Wrap a label at word boundaries so wide boxes stay readable; each line is escaped, then joined with DOT line breaks. */
const label = (text: string, width = 26) => `"${text.split(/\s+/).reduce<string[]>((lines, word) => {
  const last = lines[lines.length - 1];
  if (last !== undefined && (last + ' ' + word).length <= width) lines[lines.length - 1] = last + ' ' + word; else lines.push(word);
  return lines;
}, []).map(escape).join('\\n')}"`;

/** Optional arrows taken by at most one past task are hidden unless asked for; they stay in the workflow. */
const rare = (edge: Ready['value']['edges'][number]) => edge.kind === 'optional' && edge.support <= 1;

/** Display-only DOT: the saved graph with evidence counts and colours. The workflow file itself stays unchanged. */
function displayDot(saved: Ready, all: boolean): string {
  const graph = saved.value, id = (block: string) => block === 'done' ? 'done' : `b${graph.blocks.findIndex(b => b.id === block)}`;
  const lines = ['digraph workflow {', '  bgcolor="transparent"; rankdir=TB; nodesep=0.35; ranksep=0.45',
    '  node [shape=box, fontname="Helvetica", fontsize=11, style="filled", fillcolor="#f2f0e9", color="#111111", fontcolor="#111111", penwidth=1.4, margin="0.15,0.08"]',
    '  edge [fontname="Helvetica", fontsize=9, arrowsize=0.7]',
    '  start [shape=Mdiamond, label="Start", fillcolor="#111111", fontcolor="white", tooltip="Start"]',
    '  done [shape=Msquare, label="Done", fillcolor="#111111", fontcolor="white", tooltip="Done"]'];
  for (const block of graph.blocks) {
    const text = block.call ? `${block.label} (runs a saved workflow)` : block.label, tip = block.call ? `Runs “${saved.calls[block.call]}”. ${block.instruction}` : block.instruction;
    const skills = block.skills?.length ? `\\n${block.skills.map(name => `skill: ${escape(name)}`).join('\\n')}` : '';
    lines.push(`  ${id(block.id)} [label=${label(text).slice(0, -1)}${skills}", tooltip=${quote(tip)}${block.external ? ', fillcolor="#d9e4f7"' : ''}${block.call ? ', fillcolor="#e6d6f5", style="filled,dashed"' : ''}]`);
  }
  lines.push(`  start -> ${id(graph.start)} [penwidth=2.4, color="#111111", weight=10]`);
  for (const edge of graph.edges.filter(edge => all || !rare(edge))) {
    const main = edge.kind === 'main', colour = !edge.support ? '#c0392b' : main ? '#111111' : '#9136d8';
    const tip = main ? 'Main path' : edge.when;
    lines.push(`  ${id(edge.from)} -> ${id(edge.to)} [${main ? 'penwidth=2.4, weight=10' : 'style=dashed, penwidth=1.1, weight=1, constraint=false'}, color="${colour}", fontcolor="${edge.support ? '#6b6962' : '#c0392b'}", xlabel=${quote(edge.support ? `${edge.support}/${graph.tasks}` : 'not seen')}, tooltip=${quote(tip)}]`);
  }
  lines.push('}');
  return lines.join('\n');
}

let renderer: Promise<{ renderSVGElement(dot: string): SVGSVGElement }> | undefined;
/** The workflow's graph as a picture. Graphviz loads only when a graph is first shown. */
export function WorkflowGraphDrawing({ id, saved }: { id: string; saved: Ready }) {
  const box = useRef<HTMLDivElement>(null), [error, setError] = useState(''), [requested, setRequested] = useState(false), [all, setAll] = useState(false);
  const hidden = saved.value.edges.filter(rare).length;
  useEffect(() => {
    let live = true;
    (renderer ||= import('@viz-js/viz').then(module => module.instance())).then(viz => {
      if (!live || !box.current) return;
      const svg = viz.renderSVGElement(displayDot(saved, all));
      svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `Workflow graph: ${saved.value.mainPath.map(b => saved.value.blocks.find(x => x.id === b)?.label).join(', then ')}`);
      box.current.replaceChildren(svg); setError('');
    }).catch(() => { if (live) setError('The graph could not be drawn. Its blocks are listed under Steps and guidance.'); });
    return () => { live = false; };
  }, [saved, all]);
  return <figure className="workflow-graph-drawing">
    <div className="workflow-graph-legend small muted" aria-hidden="true">
      <span><i className="legend-line" />main path</span><span><i className="legend-line optional" />optional</span><span><i className="legend-line unseen" />not seen in past tasks</span>
      <span><i className="legend-box outside" />outside action</span><span><i className="legend-box call" />runs another workflow</span><span>n/N: past tasks that took the arrow</span>
    </div>
    <div className="workflow-graph-canvas" ref={box} />
    {!!hidden && <button className="btn btn-secondary" type="button" aria-pressed={all} onClick={() => setAll(value => !value)}>{all ? 'Hide rare arrows' : `Show all arrows (${hidden} taken by at most one task)`}</button>}
    {error && <p role="alert">{error}</p>}
    {saved.problem && <p className="small" role="alert">Last update failed: {saved.problem}</p>}
    <figcaption className="muted small factory-location-path">{saved.change ? `${saved.change} · ` : ''}{saved.path}</figcaption>
    {saved.updating || requested ? <p className="muted small" role="status">Relearning at the next preparation.</p>
      : <button className="btn btn-secondary" type="button" onClick={async () => {
        try { await rebuildWorkflowGraph(id); setRequested(true); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not request relearning.'); }
      }}>Relearn blocks</button>}
  </figure>;
}
