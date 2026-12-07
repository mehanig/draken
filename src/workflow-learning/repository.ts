/** Reading a repository's commits for changes to how work is done there. Prompts and output checks only; the host reads git. */

/** Files that usually describe how work is done: they get their full diff; other changed files are named only. */
export function processFile(path: string): boolean {
  const name = path.split('/').pop() || '';
  return /^(AGENTS|CLAUDE|GEMINI|CONTRIBUTING|README)(\.[a-z]+)?$/i.test(name) || name === '.cursorrules' || path.startsWith('.cursor/rules/')
    || path.startsWith('.github/workflows/') || path === '.gitlab-ci.yml' || path.startsWith('.circleci/') || path.startsWith('.draken/')
    || /^(package\.json|Cargo\.toml|pyproject\.toml|setup\.py|go\.mod|Gemfile|composer\.json|pom\.xml|build\.gradle(\.kts)?|Makefile|justfile|Justfile|Taskfile\.ya?ml)$/.test(name)
    || /^(Dockerfile|docker-compose|compose)([.-].*)?$/i.test(name) || /\.config\.(js|cjs|mjs|ts)$/.test(name)
    || (/(^|\/)scripts?\//.test(path) && /(build|release|deploy|publish|ci)/i.test(name));
}

export interface CommitInput {
  commit: string; message: string;
  files: { path: string; status: string }[];
  /** Full diffs of process files; `cut` when a diff was shortened to fit. */
  diffs: { path: string; diff: string; cut: boolean }[];
}

export const COMMIT_FACTS_PROMPT = `You read a repository's new commits to notice changes to HOW work is done in it, so saved workflows (procedures an agent follows: build, test, review, release, deploy, documentation duties) can be kept current. Do not describe product features or ordinary code changes.
A process fact is one sentence on what is now done differently, no longer done, or newly required, naming the concrete thing: a tool, command, script, CI job, build or release step, test framework, dependency that changes a step, or a rule in an instruction file (AGENTS.md, CLAUDE.md and similar). Include what was removed when something replaced it. Examples: "Releases no longer build or attach Rust binaries; the library is installed from npm (Cargo.toml and the build-binaries CI job were removed)." "AGENTS.md no longer requires writing release notes." "Browser tests now run with npm run test:e2e (Cypress) instead of Playwright."
Most commits have no process fact; then leave them out. Version bumps, dependency updates that change no step, refactors, fixes, tests and documentation of features are not process facts. Use only what the commit shows; a cut diff is incomplete, so do not guess what the cut part contains.
Return ONLY JSON {"commits":[{"commit":"<commit id as given>","facts":["..."]}]}; {"commits":[]} when no commit changes how work is done.`;

/** Checked facts by commit; commits without facts are absent. */
export function validateCommitFacts(raw: string, commits: readonly string[]): Record<string, string[]> {
  const value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, ''));
  if (!value || typeof value !== 'object' || Object.keys(value).join() !== 'commits' || !Array.isArray(value.commits)) throw Error('Commit facts must be {"commits":[...]}');
  const facts: Record<string, string[]> = {};
  for (const entry of value.commits) {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).sort().join() !== 'commit,facts' || !commits.includes(entry.commit)) throw Error('Each entry names one given commit and its facts');
    if (!Array.isArray(entry.facts) || entry.facts.length > 5 || entry.facts.some((f: unknown) => typeof f !== 'string' || !f.trim() || f.length > 400)) throw Error('Facts are at most 5 sentences of at most 400 characters');
    if (facts[entry.commit]) throw Error('A commit is listed once');
    if (entry.facts.length) facts[entry.commit] = entry.facts.map((f: string) => f.trim());
  }
  return facts;
}

export const FACT_MATCH_PROMPT = `A repository changed how some work is done (the facts). You get the facts and saved workflow steps, each with its workflow. Find each step a fact changes: the step now names something removed or replaced, does something no longer required or allowed, or misses something now required for that step. Being about a similar topic is not enough; most steps are not changed by any fact.
Return ONLY JSON {"changes":[{"fact":"<fact ref>","step":"<step ref>","reason":"one sentence: what in this step no longer fits and why"}]}; {"changes":[]} when no fact changes any of these steps.`;

/** Steps the facts really change, with the reason; refs must be among those given, each pair once. */
export function validateFactMatches(raw: string, facts: readonly string[], steps: readonly string[]): { fact: string; step: string; reason: string }[] {
  const value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, ''));
  if (!value || typeof value !== 'object' || Object.keys(value).join() !== 'changes' || !Array.isArray(value.changes)) throw Error('Fact matches must be {"changes":[...]}');
  const seen = new Set<string>();
  return value.changes.map((entry: unknown) => {
    const e = entry as { fact?: unknown; step?: unknown; reason?: unknown };
    if (!e || typeof e !== 'object' || Object.keys(e).sort().join() !== 'fact,reason,step' || typeof e.fact !== 'string' || !facts.includes(e.fact)
      || typeof e.step !== 'string' || !steps.includes(e.step) || seen.has(`${e.fact}>${e.step}`)
      || typeof e.reason !== 'string' || !e.reason.trim() || e.reason.length > 400) throw Error('Each change names a given fact and step once with a reason of at most 400 characters');
    seen.add(`${e.fact}>${e.step}`); return { fact: e.fact, step: e.step, reason: e.reason.trim() };
  });
}
