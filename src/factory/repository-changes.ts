import { getDb } from '../db/schema';
import { COMMIT_FACTS_PROMPT, FACT_MATCH_PROMPT, processFile, validateCommitFacts, validateFactMatches, type CommitInput } from '../workflow-learning';
import { embedTexts } from '../memory/service';
import { HttpError } from '../errors';
import { preparationOperation } from '../sync/preparation-errors';
import { currentGraphs } from './graph-store';
import { defaultBranch, git, gitSucceeds } from './git';

type Ask = (payload: unknown, system: string) => Promise<string>;
/** One cheap-model request reads at most this many commits or characters. */
const BATCH_COMMITS = 20, BATCH_CHARS = 40_000, DIFF_CHARS = 8_000, COMMIT_CHARS = 16_000;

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

/** Each current revision's blocks as vectors; a new revision gets new ones, older ones are dropped. */
async function blockVectors(signal: AbortSignal) {
  const db = getDb(), graphs = currentGraphs(), blocks: { workflowId: string; revision: string; repository: string; purpose: string; savedAt: string; id: string; label: string; instruction: string; vector: Float32Array }[] = [];
  for (const g of graphs) {
    const saved = new Map((db.prepare('SELECT block_id,vector FROM workflow_block_vectors WHERE workflow_id=? AND revision=?').all(g.workflowId, g.revision) as { block_id: string; vector: Buffer }[])
      .map(r => [r.block_id, new Float32Array(r.vector.buffer, r.vector.byteOffset, r.vector.byteLength / 4)]));
    const missing = g.graph.blocks.filter(b => !saved.has(b.id));
    if (missing.length) {
      const vectors = await embedTexts(missing.map(blockText), false, signal);
      db.transaction(() => {
        db.prepare('DELETE FROM workflow_block_vectors WHERE workflow_id=? AND revision<>?').run(g.workflowId, g.revision);
        missing.forEach((b, i) => { const v = new Float32Array(vectors[i]); saved.set(b.id, v);
          db.prepare('INSERT OR REPLACE INTO workflow_block_vectors(workflow_id,revision,block_id,vector) VALUES (?,?,?,?)').run(g.workflowId, g.revision, b.id, Buffer.from(v.buffer)); });
      })();
    }
    for (const b of g.graph.blocks) blocks.push({ workflowId: g.workflowId, revision: g.revision, repository: g.repository, purpose: g.purpose, savedAt: g.savedAt, id: b.id, label: b.label, instruction: b.instruction, vector: saved.get(b.id)! });
  }
  return blocks;
}
const blockText = (b: { label: string; instruction: string }) => `${b.label}: ${b.instruction}`;
const words = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}._:-]*/gu) || []).filter(w => w.length > 2));
/** Blocks nearest to a fact: the local embedding's ranking combined with a ranking by shared rare words (release notes, CHANGELOG, test:ui),
 * as history search does; the small embedding model alone ranks the right block too low. */
function nearest<T extends { label: string; instruction: string; vector: Float32Array }>(fact: string, vector: Float32Array, blocks: T[], count: number): T[] {
  const sets = blocks.map(b => words(blockText(b))), df = new Map<string, number>();
  for (const set of sets) for (const w of set) df.set(w, (df.get(w) || 0) + 1);
  const factWords = [...words(fact)], score = new Map<number, number>();
  const add = (order: number[]) => order.forEach((j, rank) => score.set(j, (score.get(j) || 0) + 1 / (60 + rank)));
  add(blocks.map((b, j) => [j, cosine(vector, b.vector)]).sort((a, b) => b[1] - a[1]).map(x => x[0]));
  add(blocks.map((_, j) => [j, factWords.reduce((sum, w) => sum + (sets[j].has(w) ? Math.log(blocks.length / df.get(w)!) : 0), 0)]).sort((a, b) => b[1] - a[1]).map(x => x[0]));
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, count).map(([j]) => blocks[j]);
}
const cosine = (a: Float32Array, b: Float32Array) => { let dot = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return dot / (Math.sqrt(x * y) || 1); };
export const pendingFactMatches = () => !!getDb().prepare('SELECT 1 FROM repository_commits WHERE matched_at IS NULL LIMIT 1').get();

/** Match each new fact to the 6 nearest blocks of workflows learned before its commit, then let the cheap model confirm which really change.
 * Confirmed ones are open changes of their workflow. If history is busy embedding, matching waits for the next preparation. */
export async function matchRepositoryChanges(run: number, ask: Ask, signal: AbortSignal): Promise<void> {
  const db = getDb(), commits = db.prepare('SELECT repository,commit_id,committed_at,facts_json FROM repository_commits WHERE matched_at IS NULL ORDER BY committed_at').all() as { repository: string; commit_id: string; committed_at: string; facts_json: string }[];
  if (!commits.length) return;
  let blocks;
  try { blocks = await blockVectors(signal); } catch (error) { if (error instanceof HttpError && error.status === 409) return; throw error; }
  for (const commit of commits) {
    signal.throwIfAborted();
    const facts = JSON.parse(commit.facts_json) as string[], candidates = blocks.filter(b => b.repository === commit.repository && b.savedAt < commit.committed_at);
    let vectors: number[][];
    try { vectors = candidates.length ? await embedTexts(facts, false, signal) : []; } catch (error) { if (error instanceof HttpError && error.status === 409) return; throw error; }
    await preparationOperation(run, 'repository-match', `${commit.repository}:${commit.commit_id}`, signal, async () => {
      const found: { fact: string; block: typeof candidates[number]; reason: string }[] = [];
      for (const [i, fact] of facts.entries()) {
        if (!candidates.length) break;
        const close = nearest(fact, new Float32Array(vectors[i]), candidates, 6), refs = close.map((_, j) => `B${j + 1}`);
        const changes = validateFactMatches(await ask({ task: 'match_repository_fact', stage: 'repository_changes', fact,
          steps: close.map((b, j) => ({ ref: refs[j], workflow: b.purpose, step: b.label, instruction: b.instruction })) }, FACT_MATCH_PROMPT), refs);
        for (const change of changes) found.push({ fact, block: close[refs.indexOf(change.ref)], reason: change.reason });
      }
      const at = new Date().toISOString();
      db.transaction(() => {
        for (const f of found) db.prepare(`INSERT INTO workflow_changes(workflow_id,revision,repository,commit_id,fact,block_id,reason,status,created_at)
          VALUES (?,?,?,?,?,?,?,'open',?)`).run(f.block.workflowId, f.block.revision, commit.repository, commit.commit_id, f.fact, f.block.id, f.reason, at);
        db.prepare('UPDATE repository_commits SET matched_at=? WHERE repository=? AND commit_id=?').run(at, commit.repository, commit.commit_id);
      })();
    }, commit.repository);
  }
}
