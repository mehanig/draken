import { getDb } from '../db/schema';
import { COMMIT_FACTS_PROMPT, FACT_MATCH_PROMPT, processFile, validateCommitFacts, validateFactMatches, type CommitInput } from '../workflow-learning';
import { preparationOperation, preparationOperationFailed } from '../sync/preparation-errors';
import { currentGraphs, markChecked } from './graph-store';
import { defaultBranch, git, gitSucceeds } from './git';

type Ask = (payload: unknown, system: string) => Promise<string>;
/** One cheap-model request reads at most this many commits or characters. */
const BATCH_COMMITS = 20, BATCH_CHARS = 40_000, DIFF_CHARS = 8_000, COMMIT_CHARS = 16_000, MATCH_CHARS = 40_000;

/** Repositories with saved workflow graphs; reading starts after the oldest current revision, so later changes are not missed. */
function repositories(): { path: string; since: string }[] {
  const oldest = new Map<string, string>();
  for (const g of currentGraphs()) if (!oldest.has(g.repository) || g.savedAt < oldest.get(g.repository)!) oldest.set(g.repository, g.savedAt);
  return [...oldest].map(([path, since]) => ({ path, since }));
}
/** New commits on the default branch, oldest first, not merges. */
function newCommits(repository: string, since: string): string[] {
  const branch = defaultBranch(repository); if (!branch) return [];
  const last = (getDb().prepare('SELECT last_commit FROM repository_reads WHERE repository=?').get(repository) as { last_commit: string } | undefined)?.last_commit;
  const continued = last && gitSucceeds(repository, ['merge-base', '--is-ancestor', last, branch]);
  const read = new Set((getDb().prepare('SELECT commit_id FROM repository_commits WHERE repository=?').all(repository) as { commit_id: string }[]).map(r => r.commit_id));
  // git's --since works in whole seconds; commit times are compared exactly so a commit from just before learning is not read.
  return git(repository, ['log', '--reverse', '--no-merges', '--format=%H %cI', ...(continued ? [`${last}..${branch}`] : [`--since=${since}`, branch])]).split('\n')
    .map(line => line.split(' ')).filter(([id, at]) => id && !read.has(id) && (continued || new Date(at) > new Date(since))).map(([id]) => id);
}

/** A commit as the cheap model reads it: message, changed files, and full diffs of process files only. */
function commitInput(repository: string, commit: string): CommitInput & { at: string } {
  const at = new Date(git(repository, ['log', '-1', '--format=%cI', commit]).trim()).toISOString();
  const message = git(repository, ['log', '-1', '--format=%B', commit]).trim().slice(0, 2000);
  const files = git(repository, ['show', '--format=', '--name-status', '--no-renames', commit]).split('\n').filter(Boolean)
    .map(line => { const [status, ...rest] = line.split('\t'); return { status, path: rest.join('\t') }; });
  const diffs: CommitInput['diffs'] = []; let used = 0;
  for (const file of files.filter(f => processFile(f.path))) {
    if (used >= COMMIT_CHARS) { diffs.push({ path: file.path, diff: '', cut: true }); continue; }
    const full = git(repository, ['show', '--format=', commit, '--', file.path]), room = Math.min(DIFF_CHARS, COMMIT_CHARS - used);
    diffs.push({ path: file.path, diff: full.slice(0, room), cut: full.length > room }); used += Math.min(full.length, room);
  }
  return { commit, at, message, files, diffs };
}

/** The first unread commit names a reading step: new commits arriving behind a failed batch do not make it a new (paid) attempt. */
const readKey = (repository: string, first: string) => `${repository}:read:${first}`;
export const pendingRepositoryChanges = () => repositories().some(r => { const next = newCommits(r.path, r.since)[0]; return !!next && !preparationOperationFailed('repository-commits', readKey(r.path, next)); });

/** Read new commits in batches with the cheap model and save their process facts. A failed batch waits for Retry; later commits wait behind it. */
export async function readRepositoryChanges(run: number, ask: Ask, signal: AbortSignal): Promise<void> {
  const db = getDb();
  for (const { path: repository, since } of repositories()) {
    const pending = newCommits(repository, since);
    while (pending.length) {
      signal.throwIfAborted();
      const key = readKey(repository, pending[0]), batch: (CommitInput & { at: string })[] = []; let size = 0;
      if (preparationOperationFailed('repository-commits', key)) break;
      while (pending.length && batch.length < BATCH_COMMITS) {
        const next = commitInput(repository, pending[0]), length = JSON.stringify(next).length;
        if (batch.length && size + length > BATCH_CHARS) break;
        batch.push(next); size += length; pending.shift();
      }
      const ids = batch.map(c => c.commit);
      const result = await preparationOperation(run, 'repository-commits', key, signal, async () => {
        const facts = validateCommitFacts(await ask({ task: 'read_commit_facts', stage: 'repository_changes', repository, commits: batch.map(({ at: _at, ...c }) => c) }, COMMIT_FACTS_PROMPT), ids);
        const at = new Date().toISOString();
        db.transaction(() => {
          // A commit without facts has nothing to match.
          for (const c of batch) db.prepare('INSERT OR IGNORE INTO repository_commits(repository,commit_id,committed_at,facts_json,run_id,read_at,matched_at) VALUES (?,?,?,?,?,?,?)')
            .run(repository, c.commit, c.at, JSON.stringify(facts[c.commit] || []), run, at, facts[c.commit] ? null : at);
          db.prepare('INSERT INTO repository_reads(repository,last_commit) VALUES (?,?) ON CONFLICT(repository) DO UPDATE SET last_commit=excluded.last_commit').run(repository, ids[ids.length - 1]);
        })();
      }, repository);
      if (!result.ok) break;
    }
  }
}

type Fact = { text: string; commit: string };
type Step = { graph: ReturnType<typeof currentGraphs>[number]; block: ReturnType<typeof currentGraphs>[number]['graph']['blocks'][number] };
/** What a repository still has to check: facts from commits not yet matched against all workflows, and workflow revisions not yet
 * checked against the repository's facts (a newly learned or relearned workflow may bring back a step a fact removed). */
function work(repository: string) {
  const db = getDb(), graphs = currentGraphs().filter(g => g.repository === repository);
  const commits = db.prepare("SELECT commit_id,facts_json,matched_at FROM repository_commits WHERE repository=? AND facts_json<>'[]' ORDER BY committed_at").all(repository) as { commit_id: string; facts_json: string; matched_at: string | null }[];
  const facts = (rows: typeof commits) => rows.flatMap(c => (JSON.parse(c.facts_json) as string[]).map(text => ({ text, commit: c.commit_id })));
  const checked = (g: typeof graphs[number]) => !!db.prepare('SELECT 1 FROM workflow_fact_checks WHERE workflow_id=? AND revision=?').get(g.workflowId, g.revision);
  // A workflow with open changes waits for its correction; checking it again would only repeat them.
  const open = (g: typeof graphs[number]) => !!db.prepare("SELECT 1 FROM workflow_changes WHERE workflow_id=? AND status='open'").get(g.workflowId);
  const unmatched = commits.filter(c => !c.matched_at), unchecked = graphs.filter(g => !checked(g) && !open(g));
  return { graphs, unchecked, newFacts: facts(unmatched), allFacts: facts(commits), unmatched: unmatched.map(c => c.commit_id),
    key: `${repository}:match:${unmatched[0]?.commit_id || ''}:${unchecked.map(g => g.revision.slice(0, 12)).join(',')}` };
}
const repositoriesWithFacts = () => (getDb().prepare("SELECT DISTINCT repository FROM repository_commits WHERE facts_json<>'[]'").all() as { repository: string }[]).map(r => r.repository);
export const pendingFactMatches = () => repositoriesWithFacts().some(repository => {
  const w = work(repository); return (w.newFacts.length || (w.unchecked.length && w.allFacts.length)) && !preparationOperationFailed('repository-match', w.key);
});
const steps = (graphs: Step['graph'][]): Step[] => graphs.flatMap(graph => graph.graph.blocks.map(block => ({ graph, block })));

/** The cheap model names the steps each fact really changes: new facts against every workflow, and every fact against workflow revisions
 * not checked yet. Steps are split over as many requests as they need. Confirmed ones are open changes of their workflow. */
export async function matchRepositoryChanges(run: number, ask: Ask, signal: AbortSignal): Promise<void> {
  const db = getDb();
  for (const repository of repositoriesWithFacts()) {
    signal.throwIfAborted();
    const w = work(repository), checkedGraphs = w.graphs.filter(g => !w.unchecked.includes(g));
    const rounds: [Fact[], Step[]][] = [[w.newFacts, steps(checkedGraphs)], [w.allFacts, steps(w.unchecked)]];
    if (!rounds.some(([facts, list]) => facts.length && list.length) && !w.unmatched.length) continue;
    await preparationOperation(run, 'repository-match', w.key, signal, async () => {
      const found: { fact: Fact; step: Step; reason: string }[] = [];
      for (const [facts, list] of rounds) if (facts.length && list.length) found.push(...await matchRound(facts, list, ask));
      const at = new Date().toISOString();
      db.transaction(() => {
        for (const f of found) db.prepare(`INSERT INTO workflow_changes(workflow_id,revision,repository,commit_id,fact,block_id,reason,status,created_at) VALUES (?,?,?,?,?,?,?,'open',?)`)
          .run(f.step.graph.workflowId, f.step.graph.revision, repository, f.fact.commit, f.fact.text, f.step.block.id, f.reason, at);
        for (const commit of w.unmatched) db.prepare('UPDATE repository_commits SET matched_at=? WHERE repository=? AND commit_id=?').run(at, repository, commit);
        // Checked means it fits the known facts: a revision with a confirmed change is not, and its correction will be.
        for (const g of w.graphs) if (!found.some(f => f.step.graph.workflowId === g.workflowId)) markChecked(g.workflowId, g.revision);
      })();
    }, repository);
  }
}
async function matchRound(facts: Fact[], list: Step[], ask: Ask) {
  const factRefs = facts.map((_, i) => `F${i + 1}`), listed = facts.map((f, i) => ({ ref: factRefs[i], fact: f.text }));
  const shown = list.map((s, i) => ({ ref: `S${i + 1}`, workflow: s.graph.purpose, step: s.block.label, instruction: s.block.instruction }));
  // As many steps per request as fit next to the facts.
  const chunks: typeof shown[] = [[]]; let size = JSON.stringify(listed).length;
  for (const s of shown) { const length = JSON.stringify(s).length; if (chunks.at(-1)!.length && size + length > MATCH_CHARS) { chunks.push([]); size = JSON.stringify(listed).length; } chunks.at(-1)!.push(s); size += length; }
  const found: { fact: Fact; step: Step; reason: string }[] = [];
  for (const chunk of chunks) {
    const refs = chunk.map(s => s.ref);
    for (const change of validateFactMatches(await ask({ task: 'match_repository_fact', stage: 'repository_changes', facts: listed, steps: chunk }, FACT_MATCH_PROMPT), factRefs, refs))
      found.push({ fact: facts[factRefs.indexOf(change.fact)], step: list[Number(change.step.slice(1)) - 1], reason: change.reason });
  }
  return found;
}
