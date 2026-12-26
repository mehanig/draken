import { useState } from 'react';
import { GraphCanvas, BlockPanel, ScriptText, DOT_HEADER, INK, labelDot, quoteDot, blockLink, shortName } from './GraphCanvas';
import { rebuildWorkflowGraph, workflowScript } from '../api';
import type { SavedGraph } from '../../../src/factory/types';

type Ready = Extract<SavedGraph, { status: 'ready' }>;

/** Optional arrows taken by at most one past task are hidden unless asked for; they stay in the workflow. */
const rare = (edge: Ready['value']['edges'][number]) => edge.kind === 'optional' && edge.support <= 1;

/** Display-only DOT: the saved graph with evidence counts and colours. The workflow file itself stays unchanged. */
function displayDot(saved: Ready, all: boolean): string {
  const graph = saved.value, id = (block: string) => block === 'done' ? 'done' : `b${graph.blocks.findIndex(b => b.id === block)}`;
  const lines = ['digraph workflow {', ...DOT_HEADER,
    `  start [shape=Mdiamond, label="Start", fillcolor="${INK.end}", fontcolor="${INK.endText}", tooltip="Start"]`,
    `  done [shape=Msquare, label="Done", fillcolor="${INK.end}", fontcolor="${INK.endText}", tooltip="Done"]`];
  for (const block of graph.blocks) {
    // Changed since the latest run: marked until a run uses this version.
    const added = saved.notRun?.added.includes(block.id), before = saved.notRun?.updated.find(u => u.id === block.id)?.before, mark = added ? 'new' : before !== undefined ? 'updated' : '';
    const called = block.call ? saved.calls[block.call] || 'a saved workflow' : '';
    const tip = (block.call ? `Runs “${called}”. Click to open it. ${block.instruction}` : block.script ? `Run by the script ${block.script}, not by the model. ${block.instruction}` : block.instruction) + (before !== undefined ? ` (Before: ${before})` : '');
    const extra = [...(block.call ? [`→ ${shortName(called)}`] : []), ...(block.skills || []).map(name => `skill: ${name}`), ...(block.script ? [`script: ${block.script}`] : []), ...(block.start ? ['sends an Inbox message'] : []), ...(block.ask ? ['asks a person'] : []), ...(block.publish ? ['hands over a website'] : []), ...(mark ? [mark] : [])];
    lines.push(`  ${id(block.id)} [label=${labelDot(block.label, extra)}, tooltip=${quoteDot(tip)}${block.script ? ', shape=component' : ''}${block.start ? ', shape=cds, margin="0.3,0.12"' : ''}${block.ask ? ', shape=hexagon, margin="0.2,0.1"' : ''}${block.call ? '' : `, ${blockLink(block.id)}`}${block.external ? `, fillcolor="${INK.outside}"` : ''}${block.call ? `, fillcolor="${INK.call}", style="filled,dashed", href=${quoteDot(`#workflow-${block.call}`)}, target="_self"` : ''}${mark ? `, fillcolor="${INK.changed}", penwidth=2.6` : ''}]`);
  }
  lines.push(`  start -> ${id(graph.start)} [penwidth=2.4, color="${INK.line}", weight=10]`);
  for (const edge of graph.edges.filter(edge => all || !rare(edge))) {
    // A workflow written by hand has no past tasks, so its arrows carry no counts and none is marked as not seen.
    const main = edge.kind === 'main', counted = graph.tasks > 0, colour = counted && !edge.support ? INK.alarm : main ? INK.line : INK.optional;
    const tip = main ? 'Main path' : edge.when;
    lines.push(`  ${id(edge.from)} -> ${id(edge.to)} [${main ? 'penwidth=2.4, weight=10' : 'style=dashed, penwidth=1.1, weight=1, constraint=false'}, color="${colour}", fontcolor="${edge.support ? INK.note : INK.alarm}"${counted ? `, xlabel=${quoteDot(edge.support ? `${edge.support}/${graph.tasks}` : 'not seen')}` : ''}, tooltip=${quoteDot(tip)}]`);
  }
  lines.push('}');
  return lines.join('\n');
}

/** The workflow's graph as a picture. Graphviz loads only when a graph is first shown. */
export function WorkflowGraphDrawing({ id, saved }: { id: string; saved: Ready }) {
  const [error, setError] = useState(''), [requested, setRequested] = useState(false), [all, setAll] = useState(false), [open, setOpen] = useState('');
  const shown = saved.value.blocks.find(block => block.id === open);
  const hidden = saved.value.edges.filter(rare).length;
  return <figure className="workflow-graph-drawing">
    <GraphCanvas onBlock={setOpen} selected={open} panel={shown && <BlockPanel title={shown.label} onClose={() => setOpen('')}>
      <p className="muted small">{[shown.script ? `Run by the script ${shown.script}, not by the model` : shown.start ? 'Sends an Inbox message that Factory picks up as its own piece of work; no model is asked' : shown.ask ? 'The run waits here until a person approves or rejects it in the Inbox; no model is asked' : shown.publish ? `Draken takes the website in ${shown.publish}/ for you to publish; no model is asked` : 'Done by the model', ...(shown.external ? ['outside action: runs only when a request allows it'] : []), ...(shown.skills || []).map(name => `uses skill ${name}`)].join(' · ')}</p>
      <p>{shown.instruction}</p>
      {shown.start && <><p className="muted small">The message it sends:</p><pre className="graph-block-message">{shown.start}</pre></>}
      {shown.ask && <><p className="muted small">The question it asks:</p><pre className="graph-block-message">{shown.ask}</pre></>}
      {shown.script && <ScriptText name={shown.script} load={() => workflowScript(id, shown.script!)} />}
    </BlockPanel>} dot={displayDot(saved, all)} label={`Workflow graph: ${saved.value.mainPath.map(b => saved.value.blocks.find(x => x.id === b)?.label).join(', then ')}`}
      failure="The graph could not be drawn. Its blocks are listed under Steps and guidance.">
      <div className="workflow-graph-notes">
      <div className="workflow-graph-legend small muted" aria-hidden="true">
      <span><i className="legend-line" />main path</span><span><i className="legend-line optional" />optional</span>{saved.value.tasks > 0 && <span><i className="legend-line unseen" />not seen in past tasks</span>}
      <span><i className="legend-box outside" />outside action</span><span><i className="legend-box call" />runs another workflow (click to open)</span>
      {saved.value.blocks.some(block => block.script) && <span><i className="legend-box script" />run by a script, not the model</span>}{saved.value.blocks.some(block => block.start) && <span><i className="legend-box start" />sends an Inbox message</span>}{saved.value.blocks.some(block => block.ask) && <span><i className="legend-box ask" />waits for a person’s approval</span>}{saved.value.tasks > 0 && <span>n/N: past tasks that took the arrow</span>}<span>click a block for its details</span>
      {saved.notRun && <span><i className="legend-box changed" />new or updated, not run yet</span>}
      </div>
      {saved.notRun && <p className="small workflow-graph-not-run" role="status">Changed since its last run: {[
        saved.notRun.added.length ? `${saved.notRun.added.length} new` : '', saved.notRun.updated.length ? `${saved.notRun.updated.length} updated` : '',
        saved.notRun.removed.length ? `removed: ${saved.notRun.removed.join(', ')}` : ''].filter(Boolean).join(' · ')}.</p>}
      </div>
    </GraphCanvas>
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
