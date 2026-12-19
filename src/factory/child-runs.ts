import type { WorkflowGraph } from '../workflow-learning';
import type { RunDetail } from './workspace-types';

type Shown = Pick<RunDetail, 'graph' | 'blocks' | 'current'>;
/** A run with the runs it started at call blocks, as one drawing and one list: on the graph with every call resolved, each such
 * run's blocks stand where its call block stood, named <call block>__<block> as the blocks of any call are. `numbers` are the
 * visit numbers of the run's own block reports. Without that graph (runs it was not saved for) the run is shown as it is. */
export function withChildRuns(own: Shown & { graph: WorkflowGraph; numbers: number[] }, whole: WorkflowGraph | undefined, started: { record: { visit: number }; run: Shown }[]): Shown {
  if (!whole) return { graph: own.graph, blocks: own.blocks, current: own.current };
  const isCall = (id: string) => own.graph.blocks.some(block => block.id === id && block.call);
  // Where a call block's run starts on the whole graph: the block that an arrow from outside the called workflow leads to.
  const entry = (call: string) => whole.start.startsWith(`${call}__`) ? whole.start : whole.edges.find(edge => edge.to.startsWith(`${call}__`) && !edge.from.startsWith(`${call}__`))?.to || call;
  const place = (id: string) => isCall(id) ? entry(id) : id;
  const label = (id: string) => id === 'done' ? 'Done' : id === 'stop' ? 'Stop and report' : whole.blocks.find(block => block.id === id)?.label || id;
  const blocks: RunDetail['blocks'] = [];
  own.blocks.forEach((block, i) => {
    const next = place(block.nextId), child = isCall(block.id) ? started.find(s => s.record.visit === own.numbers[i])?.run : undefined;
    // A call block whose run has no blocks to show (it did not start) is shown where that run would have started.
    if (!child?.blocks.length) { blocks.push({ ...block, id: place(block.id), nextId: next, next: label(next) }); return; }
    const prefix = `${block.id}__`;
    child.blocks.forEach(inner => {
      // The block that ends the other run leads to where this run went after the call block.
      const to = ['done', 'stop'].includes(inner.nextId) ? next : prefix + inner.nextId;
      blocks.push({ ...inner, id: prefix + inner.id, label: label(prefix + inner.id), nextId: to, next: label(to) });
    });
  });
  let current = own.current;
  // One block at a time: the run that is at a block now is the one this run waits for.
  const going = current && isCall(current.id) ? started.map(s => s.run.current).find(Boolean) : undefined;
  if (current && going) current = { ...going, id: `${current.id}__${going.id}`, label: label(`${current.id}__${going.id}`) };
  else if (current && isCall(current.id)) current = { ...current, id: entry(current.id) };
  return { graph: whole, blocks, current };
}
