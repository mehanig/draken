import { getDb } from '../db/schema';
import { preparationOperation, preparationRetryRequested, isPreparationLimit, recordPreparationError } from '../sync/preparation-errors';
import { digest, cleanText } from '../sync/normalize';
import { workflowLocation } from './location';
import { recentSession } from '../sources/activity-window';
import { isBatchSummaryModel, LUNA_BATCH, promptTokens } from '../sync/summary-budget';
import { readProcessParent, readProcessParents, learningInputKey, LEARNING_FORMAT, type ProcessParent } from './process-store';
import { TASK_RECONSTRUCTION_PROMPT, reconstructTask, assembledTaskInput, reconstructionEvidence, type TaskFragment } from '../workflow-learning';
import type { WorkStatus } from '../db/statuses';

export interface EpisodeParent { episode: string; revision: number }
export type LearningParent = ProcessParent | EpisodeParent;
type Loaded = Awaited<ReturnType<typeof readProcessParent>>;
interface Group { episode?: string; parents: ProcessParent[] }
interface Receipt { source_dependencies_json: string; output_json: string; assembly_index?: number | null }
const FORMAT = 'task-reconstruction-v1';
const key = (p: ProcessParent) => JSON.stringify([p.extraction, p.fragment]);
/** Candidates carry 2 short excerpts (the new fragment keeps 12) and the request stays under ~32k tokens.
 * Replaying 20 past rebuilds this way gave the same decision in 19 at half the cost; full-size requests filled the 64k limit. */
const RECONSTRUCTION_TOKENS = 32_000;
const payload = (loaded: Loaded[], existingTasks: string[][] = []) => ({ task: 'reconstruct_task', stage: 'task_reconstruction', current: { fragment: 'F0', goal: loaded[0].fragment.goal, context: loaded[0].fragment.context }, existing_tasks: existingTasks, fragments: loaded.map((v, i): TaskFragment => ({ id: `F${i}`, process: v.fragment, ...(i === 0 ? reconstructionEvidence(v.fragment, v.records, 1000) : reconstructionEvidence(v.fragment, v.records, 400, 2)) })) });

function currentRoots(parents: ProcessParent[]) {
  return [...new Set(parents.flatMap(parent => {
    const row = getDb().prepare('SELECT episode_id FROM episode_memberships WHERE extraction_id=? AND fragment_key=?').get(parent.extraction, parent.fragment) as { episode_id: string } | undefined;
    return row ? [row.episode_id] : [];
  }))].sort();
}
const load = readProcessParents;
function verify(loaded: Loaded[], identities: string[], location: string) {
  if (JSON.stringify(loaded.map(v => v.identity)) !== JSON.stringify(identities) || loaded.some(v => v.location.kind === 'unavailable' || v.location.key !== location)) throw Error('Task reconstruction sources or location changed');
}
export async function readLearningParents(parents: LearningParent[], signal: AbortSignal) {
  const frames = parents.map(parent => {
    if ('extraction' in parent) return { parent, row: undefined, deps: { parents: [parent] } };
    const row = getDb().prepare(`SELECT r.*,v.assembly_index FROM episode_revisions v JOIN episode_reconstructions r ON r.id=v.reconstruction_id
      WHERE v.episode_id=? AND v.revision=? AND r.status='completed'`).get(parent.episode, parent.revision) as Receipt | undefined;
    if (!row) throw Error('Reconstructed task unavailable');
    const deps = JSON.parse(row.source_dependencies_json);
    if (![FORMAT, 'task-reconstruction-review-v1'].includes(deps.format) || !Array.isArray(deps.parents) || !deps.parents.length || deps.parents.length > 64) throw Error('Invalid task reconstruction receipt');
    return { parent, row, deps };
  });
  const unique = [...new Map(frames.flatMap(frame => frame.deps.parents as ProcessParent[]).map(parent => [key(parent), parent])).values()];
  const originals = await load(unique, signal, false), byParent = new Map(unique.map((parent, i) => [key(parent), originals[i]]));
  return frames.map(({ parent, row, deps }) => {
    if ('extraction' in parent) return byParent.get(key(parent))!;
    if (!row) throw Error('Reconstructed task unavailable');
    const loaded = (deps.parents as ProcessParent[]).map(p => byParent.get(key(p))!);
    const saved = JSON.parse(row.output_json);
    const result: ReturnType<typeof reconstructTask> = deps.format === 'task-reconstruction-review-v1' ? saved.tasks[row.assembly_index!] : saved;
    if (!result) throw Error('Reviewed task assembly unavailable');
    const selected = result.members.map(id => loaded[Number(id.slice(1))]);
    const roots = currentRoots(result.members.map(id => deps.parents[Number(id.slice(1))]));
    return { location: loaded[0].location, input: assembledTaskInput(result, selected.map(v => ({ fragment: v.fragment, limitations: v.input.limitations }))),
      identity: digest(JSON.stringify([{ episode: parent.episode, revision: parent.revision }, row.output_json, deps, loaded.map(v => v.identity), ...(roots.length > 1 ? [{ splitInto: roots }] : [])])), leaf: parent.episode,
      primary: [...new Set(selected.flatMap(v => v.primary))] };
  });
}
export async function readLearningParent(parent: LearningParent, signal: AbortSignal) {
  return (await readLearningParents([parent], signal))[0];
}
export function independentTasks(left: LearningParent, right: LearningParent): boolean {
  if (!('episode' in left) || !('episode' in right)) return true;
  const root = (id: string) => {
    const seen = new Set<string>();
    for (;;) {
      if (seen.has(id)) throw Error('Invalid task lineage'); seen.add(id);
      const row = getDb().prepare('SELECT superseded_by FROM work_episodes WHERE id=?').get(id) as { superseded_by: string | null } | undefined;
      if (!row) throw Error('Task identity unavailable');
      if (!row.superseded_by) return id;
      id = row.superseded_by;
    }
  };
  if (root(left.episode) === root(right.episode)) return false;
  const snapshot = (parent: EpisodeParent) => {
    const row = getDb().prepare(`SELECT r.source_dependencies_json,r.output_json,v.assembly_index FROM episode_revisions v
      JOIN episode_reconstructions r ON r.id=v.reconstruction_id WHERE v.episode_id=? AND v.revision=? AND r.status='completed'`)
      .get(parent.episode, parent.revision) as Pick<Receipt, 'source_dependencies_json' | 'output_json' | 'assembly_index'> | undefined;
    if (!row) throw Error('Task identity proof unavailable');
    const deps = JSON.parse(row.source_dependencies_json), review = deps.format === 'task-reconstruction-review-v1';
    const parents: ProcessParent[] = deps.parents, output = JSON.parse(row.output_json), members: string[] = review ? output.tasks[row.assembly_index!].members : output.members;
    const selected = members.map(id => parents[Number(id.slice(1))]);
    return { considered: new Set((review ? parents.slice(0, deps.visible) : parents).map(key)), selected: new Set(selected.map(key)), split: currentRoots(selected).length > 1 };
  };
  const a = snapshot(left), b = snapshot(right);
  if (a.split || b.split || !a.selected.size || !b.selected.size || [...a.selected].some(id => b.selected.has(id))) return false;
  return [...b.selected].every(id => a.considered.has(id)) || [...a.selected].every(id => b.considered.has(id));
}

export async function reconstructPendingTasks(run: number, model: string, ask: (payload: unknown, system: string) => Promise<string>, signal: AbortSignal): Promise<void> {
  const db = getDb();
  const pending = db.prepare(`SELECT e.id,l.extraction_id extraction,l.fragment_key fragment FROM work_episodes e
    JOIN episode_extractions l ON l.episode_id=e.id JOIN process_extractions p ON p.id=l.extraction_id
    WHERE e.assembly='fragment' AND e.learning_status='pending' AND p.status='completed'
      AND json_extract(p.source_dependencies_json,'$.format')=? ORDER BY e.rowid`).all(LEARNING_FORMAT) as (ProcessParent & { id: string })[];
  const prepareTask = async (current: (typeof pending)[number]) => {
    signal.throwIfAborted();
    if (!(db.prepare("SELECT 1 FROM work_episodes WHERE id=? AND learning_status='pending'").get(current.id))) return;
    // A fragment already in a current saved task needs no new reconstruction: its content does not change,
    // and later fragments can still join that task when they are reconstructed.
    if (db.prepare(`SELECT 1 FROM episode_memberships m JOIN work_episodes e ON e.id=m.episode_id
      WHERE m.extraction_id=? AND m.fragment_key=? AND e.superseded_by IS NULL`).get(current.extraction, current.fragment)) {
      db.prepare("UPDATE work_episodes SET learning_status='completed' WHERE id=?").run(current.id); return;
    }
    const first = await readProcessParent(current, signal);
    if (first.location.kind === 'unavailable') throw Error('Task location is unavailable');
    const groups: Group[] = [], parents: ProcessParent[] = [{ extraction: current.extraction, fragment: current.fragment }], loaded = [first];
    // Saved tasks are shown to the model as fragment ID lists, so it does not select only part of one.
    const existingTasks = (gs: Group[], ps: ProcessParent[]) => {
      const position = new Map(ps.map((p, i) => [key(p), `F${i}`]));
      return gs.filter(g => g.episode).map(g => g.parents.map(p => position.get(key(p))!));
    };
    // Measure the exact request that will be sent, including existing_tasks.
    const fits = (values: Loaded[], gs = groups, ps = parents) => {
      const input = JSON.stringify(payload(values, existingTasks(gs, ps)));
      return Buffer.byteLength(input) <= LUNA_BATCH.requestBytes && promptTokens(input, TASK_RECONSTRUCTION_PROMPT) <= Math.min(RECONSTRUCTION_TOKENS, isBatchSummaryModel(model) ? LUNA_BATCH.plannedRequestTokens : LUNA_BATCH.finalTokens);
    };
    if (!fits(loaded)) throw Error('Task fragment exceeds the reconstruction input budget');
    const seen = new Set([key(current)]);
    const candidates = db.prepare(`SELECT e.id,e.assembly FROM work_episodes e WHERE e.id<>? AND e.superseded_by IS NULL AND (
      e.assembly='reconciled' OR (e.assembly='fragment' AND (e.learning_status='pending' OR EXISTS (
        SELECT 1 FROM episode_extractions l JOIN episode_reconstructions r ON r.current_extraction=l.extraction_id AND r.current_fragment=l.fragment_key
        WHERE l.episode_id=e.id AND r.status='completed' AND json_extract(r.output_json,'$.status')='uncertain'))
        AND NOT EXISTS (SELECT 1 FROM episode_extractions l JOIN episode_memberships m ON m.extraction_id=l.extraction_id AND m.fragment_key=l.fragment_key WHERE l.episode_id=e.id)))
      ORDER BY e.rowid DESC`).all(current.id) as { id: string; assembly: string }[];
    let scanned = 0;
    // Candidates are read in full first (a few thousand ids): a read cursor kept open across the waits below would make every other
    // query on this connection fail with "connection is busy".
    const contextErrors: { id: string; error: unknown }[] = [];
    try { for (const candidate of candidates) {
      if (groups.length === 24 || parents.length === 64) break;
      if (++scanned % 32 === 0) { await new Promise<void>(resolve => setImmediate(resolve)); signal.throwIfAborted(); }
      // Fragments from sessions outside the activity window are not permitted context; skip them without loading.
      const members = db.prepare(`SELECT l.extraction_id extraction,l.fragment_key fragment,json_extract(p.source_dependencies_json,'$.input.workspace') workspace,
        EXISTS(SELECT 1 FROM agent_sessions s WHERE s.id=json_extract(p.source_dependencies_json,'$.input.session') AND ${recentSession('s')}) recent
        FROM ${candidate.assembly === 'reconciled' ? 'episode_memberships' : 'episode_extractions'} l JOIN process_extractions p ON p.id=l.extraction_id WHERE l.episode_id=? ORDER BY p.rowid,l.fragment_key`).all(candidate.id) as (ProcessParent & { workspace: string; recent: number })[];
      if (!members.length || parents.length + members.length > 64 || members.some(p => !p.recent || workflowLocation(p.workspace).key !== first.location.key || seen.has(key(p)))) continue;
      const added = members.map(({ extraction, fragment }) => ({ extraction, fragment }));
      const group = { ...(candidate.assembly === 'reconciled' ? { episode: candidate.id } : {}), parents: added };
      let values: Loaded[];
      try { values = await load(added, signal); }
      catch (error) { signal.throwIfAborted(); contextErrors.push({ id: candidate.id, error }); continue; }
      if (values.some(v => v.location.key !== first.location.key) || !fits([...loaded, ...values], [...groups, group], [...parents, ...added])) continue;
      groups.push(group); for (const p of added) seen.add(key(p)); parents.push(...added); loaded.push(...values);
    }
    } finally { for (const { id, error } of contextErrors) recordPreparationError(run, 'reconstruction-context', id, error, undefined, {}, 2); }
    const identities = loaded.map(v => v.identity), deps = { format: FORMAT, projection: 'task-excerpts-v2', prompt: TASK_RECONSTRUCTION_PROMPT, parents, identities, location: first.location.key };
    const input = payload(loaded, existingTasks(groups, parents)), inputKey = learningInputKey(deps, input, model), recipe = digest(TASK_RECONSTRUCTION_PROMPT);
    const previous = db.prepare('SELECT status,input_key,error FROM episode_reconstructions WHERE current_extraction=? AND current_fragment=? AND model=? ORDER BY rowid DESC LIMIT 1').get(current.extraction, current.fragment, model) as { status: WorkStatus; input_key: string; error?: string } | undefined;
    if (previous?.status === 'failed' && !preparationRetryRequested('reconstruction', `${model}:${current.extraction}:${current.fragment}`)) throw Error(previous.error || 'Previously failed task reconstruction retained without automatic retry');
    if (previous?.status === 'running') throw Error('Task reconstruction still has a running owner');
    if (previous?.status === 'completed' && previous.input_key === inputKey) { db.prepare("UPDATE work_episodes SET learning_status='completed' WHERE id=?").run(current.id); return; }
    const id = digest(JSON.stringify([inputKey, recipe, run, db.prepare('SELECT COUNT(*) n FROM episode_reconstructions WHERE input_key=?').get(inputKey)]));
    db.prepare(`INSERT INTO episode_reconstructions(id,input_key,recipe_version,model,current_extraction,current_fragment,run_id,status,source_dependencies_json,created_at)
      VALUES (?,?,?,?,?,?,?,'running',?,?)`).run(id, inputKey, recipe, model, current.extraction, current.fragment, run, JSON.stringify(deps), new Date().toISOString());
    try {
      verify(await load(parents, signal, false), identities, first.location.key);
      const raw = await ask(input, TASK_RECONSTRUCTION_PROMPT);
      db.prepare('UPDATE episode_reconstructions SET raw_output=? WHERE id=?').run(raw, id);
      signal.throwIfAborted();
      const result = reconstructTask(raw, input.fragments);
      const members = result.members.map(id => parents[Number(id.slice(1))]), selected = new Set(members.map(key));
      const merged = groups.filter(g => g.episode && g.parents.some(p => selected.has(key(p))));
      if (merged.some(g => g.parents.some(p => !selected.has(key(p))))) throw Error('Task reconstruction split an existing task; review is required');
      verify(await load(parents, signal, false), identities, first.location.key); signal.throwIfAborted();
      db.transaction(() => {
        if (result.status === 'task') {
          const ids = merged.map(g => g.episode!);
          const existing = ids.length ? db.prepare(`SELECT id,revision FROM work_episodes WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY rowid LIMIT 1`).get(...ids) as { id: string; revision: number } : undefined;
          const episode = existing?.id || digest(JSON.stringify([FORMAT, current.extraction, current.fragment])), revision = existing ? existing.revision + 1 : 1;
          const state = result.coverage.triggerRefs.length && result.coverage.outcomeRefs.length && !result.coverage.gaps.length ? 'completed' : 'partial';
          if (existing) db.prepare("UPDATE work_episodes SET revision=?,state=?,description_json=?,learning_status='pending' WHERE id=?").run(revision, state, JSON.stringify(result), episode);
          else db.prepare("INSERT INTO work_episodes(id,revision,state,description_json,assembly,learning_status) VALUES (?,?,?,?,'reconciled','pending')").run(episode, revision, state, JSON.stringify(result));
          db.prepare('INSERT INTO episode_revisions(episode_id,revision,reconstruction_id) VALUES (?,?,?)').run(episode, revision, id);
          for (const parent of members) {
            db.prepare('INSERT OR REPLACE INTO episode_memberships VALUES (?,?,?)').run(parent.extraction, parent.fragment, episode);
            db.prepare('INSERT OR IGNORE INTO episode_extractions VALUES (?,?,?)').run(episode, parent.extraction, parent.fragment);
            db.prepare("UPDATE work_episodes SET learning_status='completed' WHERE assembly='fragment' AND id IN (SELECT episode_id FROM episode_extractions WHERE extraction_id=? AND fragment_key=?)").run(parent.extraction, parent.fragment);
          }
          for (const old of ids.filter(value => value !== episode)) db.prepare("UPDATE work_episodes SET superseded_by=?,learning_status='completed' WHERE id=?").run(episode, old);
        } else db.prepare("UPDATE work_episodes SET learning_status='completed' WHERE id=?").run(current.id);
        db.prepare("UPDATE episode_reconstructions SET status='completed',output_json=?,completed_at=? WHERE id=?").run(JSON.stringify(result), new Date().toISOString(), id);
      })();
    } catch (error) {
      db.prepare('UPDATE episode_reconstructions SET status=?,error=?,completed_at=? WHERE id=?').run(signal.aborted || isPreparationLimit(error) ? 'cancelled' : 'failed', cleanText(error instanceof Error ? error.message : 'Task reconstruction failed', 1500), new Date().toISOString(), id);
      throw error;
    }
  };
  for (const current of pending) await preparationOperation(run, 'reconstruction', `${model}:${current.extraction}:${current.fragment}`, signal, () => prepareTask(current), current.id);
}
