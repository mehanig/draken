import { getDb } from '../db/schema';
import { COMMIT_FACTS_PROMPT, FACT_MATCH_PROMPT, processFile, validateCommitFacts, validateFactMatches, type CommitInput } from '../workflow-learning';
import { preparationOperation } from '../sync/preparation-errors';
import { currentGraphs } from './graph-store';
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
export const pendingRepositoryChanges = () => repositories().some(r => newCommits(r.path, r.since).length > 0);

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

/** Read new commits in batches with the cheap model and save their process facts. A failed batch waits for Retry; later commits wait behind it. */
export async function readRepositoryChanges(run: number, ask: Ask, signal: AbortSignal): Promise<void> {
  const db = getDb();
  for (const { path: repository, since } of repositories()) {
    const pending = newCommits(repository, since);
    while (pending.length) {
      signal.throwIfAborted();
      const batch: (CommitInput & { at: string })[] = []; let size = 0;
      while (pending.length && batch.length < BATCH_COMMITS) {
        const next = commitInput(repository, pending[0]), length = JSON.stringify(next).length;
        if (batch.length && size + length > BATCH_CHARS) break;
        batch.push(next); size += length; pending.shift();
      }
      const ids = batch.map(c => c.commit), key = `${repository}:${ids[0]}..${ids[ids.length - 1]}`;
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

export const pendingFactMatches = () => !!getDb().prepare('SELECT 1 FROM repository_commits WHERE matched_at IS NULL LIMIT 1').get();

/** The cheap model reads all new facts of a repository against all steps of its workflows (in as many requests as the steps need) and
 * names the steps each fact really changes. Confirmed ones are open changes of their workflow. Facts are rare: most commits have none. */
export async function matchRepositoryChanges(run: number, ask: Ask, signal: AbortSignal): Promise<void> {
  const db = getDb(), graphs = currentGraphs();
  const unmatched = db.prepare('SELECT repository,commit_id,committed_at,facts_json FROM repository_commits WHERE matched_at IS NULL ORDER BY committed_at').all() as { repository: string; commit_id: string; committed_at: string; facts_json: string }[];
  for (const repository of [...new Set(unmatched.map(c => c.repository))]) {
    signal.throwIfAborted();
    const commits = unmatched.filter(c => c.repository === repository);
    const facts = commits.flatMap(c => (JSON.parse(c.facts_json) as string[]).map(text => ({ text, commit: c })));
    const steps = graphs.filter(g => g.repository === repository).flatMap(g => g.graph.blocks.map(b => ({ graph: g, block: b })));
    const factRefs = facts.map((_, i) => `F${i + 1}`), stepRefs = steps.map((_, i) => `S${i + 1}`);
    const listed = facts.map((f, i) => ({ ref: factRefs[i], fact: f.text }));
    const step = (i: number) => ({ ref: stepRefs[i], workflow: steps[i].graph.purpose, step: steps[i].block.label, instruction: steps[i].block.instruction });
    // As many steps per request as fit next to the facts.
    const chunks: number[][] = [[]]; let size = JSON.stringify(listed).length;
    steps.forEach((_, i) => { const length = JSON.stringify(step(i)).length; if (chunks.at(-1)!.length && size + length > MATCH_CHARS) { chunks.push([]); size = JSON.stringify(listed).length; } chunks.at(-1)!.push(i); size += length; });
    await preparationOperation(run, 'repository-match', `${repository}:${commits[0].commit_id}..${commits.at(-1)!.commit_id}`, signal, async () => {
      const found: { fact: typeof facts[number]; step: typeof steps[number]; reason: string }[] = [];
      for (const chunk of steps.length ? chunks : []) {
        const refs = chunk.map(i => stepRefs[i]);
        for (const change of validateFactMatches(await ask({ task: 'match_repository_fact', stage: 'repository_changes', facts: listed, steps: chunk.map(step) }, FACT_MATCH_PROMPT), factRefs, refs)) {
          const fact = facts[factRefs.indexOf(change.fact)], target = steps[stepRefs.indexOf(change.step)];
          // A workflow learned after the commit already reflects it.
          if (target.graph.savedAt < fact.commit.committed_at) found.push({ fact, step: target, reason: change.reason });
        }
      }
      const at = new Date().toISOString();
      db.transaction(() => {
        for (const f of found) db.prepare(`INSERT INTO workflow_changes(workflow_id,revision,repository,commit_id,fact,block_id,reason,status,created_at) VALUES (?,?,?,?,?,?,?,'open',?)`)
          .run(f.step.graph.workflowId, f.step.graph.revision, repository, f.fact.commit.commit_id, f.fact.text, f.step.block.id, f.reason, at);
        for (const c of commits) db.prepare('UPDATE repository_commits SET matched_at=? WHERE repository=? AND commit_id=?').run(at, repository, c.commit_id);
      })();
    }, repository);
  }
}
