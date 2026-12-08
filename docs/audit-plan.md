# Audit plan

An audit of the repository's checks, layer by layer, and a ranked list of what to add. Cheapest first. Tick items as they land.

Numbers below were measured on `master` at `674fbf7` (version 0.17.1): `src` 13.4k lines, `client/src` 3.2k, `tests` 18k. `npm run check` took 17s. The backend suite took 1m55s (992 tests). Grep counts are approximate.

## Ranked list

- [ ] 1. Protect `master` and require the `Application qualification` check. This is a GitHub setting, not code.
- [x] 2. Turn on `noImplicitOverride`, `noFallthroughCasesInSwitch` and `noImplicitReturns` on server and client.
- [x] 3. Add `.nvmrc` and Dependabot for npm and actions. Pin actions to commits.
- [x] 4. Add a PR template. Reconcile `ACCEPTANCE.md` with `AGENTS.md`: decided that records already processed are not re-verified, and the acceptance checklist now says so.
- [x] 5. Split CI into parallel jobs: check, backend tests, UI tests, audit and smoke.
- [x] 6. ESLint with `no-floating-promises`, `no-empty`, `switch-exhaustiveness-check`, and `no-explicit-any` as a warning with a ceiling on the count (now 72). All 23 empty `catch {}` blocks were deliberate fallbacks and carry a comment. Four project rules keep earlier clean-ups from drifting back: settings are read from the environment only in `src/config.ts`; nothing is cast to `any` outside the old-format migration files; server failures are reported with `logFailure`, not `console.error`, outside `server.ts` and `cli.ts`; the client imports server code only as types, or as values from a server types file.
- [x] 7. Dropped as not needed. Every saved model result is already stored under a key that includes a hash of the prompt text (`sync/tree.ts`, `sync/recap.ts`, `factory/*-store.ts`, `workflow-pilot/*`), so a changed prompt cannot reuse an old result even when nobody bumps a version name.
- [x] 8. `tests/properties.test.cjs` uses `fast-check` on `validateSummary`, `validateGroups`, `cleanText`, `normalizeEntry`, `fileRecords`, the workflow file writer and reader, and evidence plan parsing. It found no defects. One known limit, left as is: the workflow file writer turns a Windows line ending inside a label into a plain newline.
- [x] 9. `src/db/statuses.ts` holds the value lists for sync status, work-attempt status and owning run table; the schema `CHECK` text and 15 row types use them. `Call` in `src/voice/live.ts` has one `state` field. Not covered: `sync_runs`/`background_runs` status (no `CHECK`, and it also takes `interrupted`), and statuses read from Factory container files.
- [x] 10. `src/config.ts` is the only place that reads `DRAKEN_*` variables, with their defaults. It reads them when used rather than once at startup, because the tray and the tests change settings between calls. `src/log.ts` appends failures that were only printed on the terminal to `errors.jsonl` in the data directory, with the affected request, run or message. Preparation errors already have IDs in the database and stay there.
- [ ] 11. Partly done. `src/db/rows.ts` holds row shapes for `agent_entries`, `live_calls` and common single-value results, and `SavedEvidence` in `src/db/evidence.ts` types evidence as saved. Row casts outside the migrations are typed, taking the `any` count from 109 to 73. Left: 37 in the old-format migrations (`memory/storage.ts`, `db/pointer-migration.ts`, `db/snapshot-pointers.ts`, `voice/legacy-history.ts`), and about 36 untyped messages from child processes, the voice helper and model output.
- [x] 12. Decided against, after measuring. `noUncheckedIndexedAccess` reports 287 places; I looked at every reported line outside the four largest files and one in seven inside them; each looked covered by a length check, a loop limit or earlier validation, and none looked like a real fault. Turning it on would mean 287 `!` marks or repeated checks. `exactOptionalPropertyTypes` reports 50 places that assign `undefined` to an optional field; nothing in the code tells an absent field from an undefined one, so the fix would only be adding `| undefined` to about 25 types.
- [ ] 13. Not done; needs a decision first. Nothing in the old-format code is unused: Knip run with only the application entry points (no tests) finds no unused file or function. Each old-format path still serves saved data of someone upgrading from an earlier release: old call history (`voice/legacy-history.ts`), summaries cached under the first prompt (`legacyKey`), and databases from before pointers or before multiple agents (`db/*-migration.ts`, `db/snapshot-pointers.ts`, `memory/storage.ts`). Deleting any of it means choosing the oldest release that may still upgrade directly. Numbered migrations are held back for the same reason: today's start-up code works out the database's state step by step, the tests re-run it on deliberately downgraded databases, and it refuses a database written by a newer release on every start. Rewriting that is only worth it together with dropping the oldest formats.
- [x] 14. A manual run of the release workflow can publish under the npm tag `next`; `latest` and the website stay on the previous version until a package owner runs `npm dist-tag add draken@<version> latest`. Tag pushes still publish straight to `latest`. Promotion is a manual command because npm's token-free publishing from GitHub covers `npm publish` only. Not yet exercised: it can only be tried by publishing a real version.
- [x] 15. The audit missed that an evaluation runner already exists (`draken matching-pilot`, with expected answers fixed before the model is called) and that eight synthetic cases for it already live in `tests/fixtures/workflow-identity-cases.cjs`. Added `npm run eval:matching` to run them in one command, a failing exit code when a case fails, and a section in `CONTRIBUTING.md`. The runner allows at most eight cases per run on purpose, to cap model calls, so the set stays at eight. Not run with `--run` here: it spends real model requests.
- [ ] 16. Partly done. Prompts and size limits moved to `src/sync/summary-prompts.ts` and the pure checks on model output to `src/sync/summary-validation.ts`, unchanged. `tree.ts` is down from 1,229 to 1,120 lines. The `SummaryTree` class itself is not split: its planning, reuse and model-call methods share fifteen fields, and `reusableSpecs` alone is about 290 lines. Splitting it is a design change, not a move, and should be its own piece of work.
- [x] 17. `npm run test:mutation -- <source file> <its test files>` runs Stryker by hand on chosen files or line ranges; `CONTRIBUTING.md` says how and `AGENTS.md` says when. It is not a dependency and not in CI: its own dependencies fail `npm audit`. A first run over both folders with 16 test files took 71 minutes; one file with its own tests takes minutes (see below).
- [x] 18. `tests/tray-orderings.test.cjs` runs 3,000 random orderings of tray actions, server crashes, an outside server appearing, and slow or failed answers against the tray controller, with `fast-check` choosing which pending answer arrives next. It checks that the tray never starts a second server while its own is alive, never starts one after seeing a server managed elsewhere, never hides a live server it owns, and does nothing during or after Quit. It is a sample, not every ordering. Of twelve faults put into the controller by hand it caught eight; the other four do not break these rules. Found no defect. Data-directory ownership between two real server processes was already tested with real processes and is unchanged.
- [ ] 19. Partly done. Reading the code showed the item 4 wording was too blunt: a record whose text must be read from its file is still checked during that read, and that stays. What goes is reading records again only to compare them. Done: `src/factory/prepare.ts` read a chunk's originals three times around each model call and now reads them once, then rechecks only access from saved metadata (the retry test went from six reads to two). `ACCEPTANCE.md` now says this precisely. Left, each mixing content comparison with access checks that must stay: `factory/create-from-history.ts` (`verify`), `factory/learning.ts` (`verify`), `factory/enrichment.ts` (`assertCurrent`), the pilot commands under `workflow-pilot/`, and `verifySyncEvidence` in `sync/evidence-scope.ts` when it is not handed records already read.

Not recommended: TLA+, Lean, Z3, tracing, feature flags.

## Findings by layer

### 1. Shape

Have:
- `strict` TypeScript on server and client, zero `@ts-ignore`.
- Three modules with one public entry each: `src/evidence`, `src/workflow-learning`, `src/factory-enrichment`.
- The client imports server types directly, so API shapes cannot drift silently.
- Literal unions in `src/types.ts`, and about 18 hand-written `validate*` functions for model output.

Missing:
- About 600 `db.prepare(...)` calls with about 330 inline casts on results, many `as any`. Worst: `memory/storage.ts`, `db/snapshot-pointers.ts`, `db/pointer-migration.ts`.
- About 40 fields typed `status: string` or `kind: string`, although the database has `CHECK(...)` lists for them.
- `Call` in `src/voice/live.ts` has `connecting`, `connected`, `closed` and `released` as four booleans.
- No `switch` statements and no `never` checks, so a new status value produces no compile error.
- `src/sync/tree.ts` is 1,229 lines, mostly one class.
- Old-format code still live: `legacyKey` and `LEGACY_OUTPUT` in `tree.ts`, `voice/legacy-history.ts`, the `'legacy'` call mode in the client, about 240 lines of migrations that detect state by column checks.
- 1,061 lines in `src` are over 160 characters and 151 are over 300.

### 2. Static analysis

Have: `tsc` on both projects, Knip in CI, import boundaries enforced by tests that walk the TypeScript syntax tree.

Missing:
- No linter: nothing catches unhandled promises, `any`, or empty `catch {}` (23 in `src`).
- No formatter.
- About 1,800 lines of shipped `.cjs`/`.mjs` (`scripts/factory-workspace*`, `voice/realtime/*`) and all tests are not type-checked.
- The boundary tests each carry their own copy of the import walker.

Stricter flags, measured:

| Flag | Server errors | Client errors |
|---|---|---|
| `noImplicitOverride` | 0 | 0 |
| `noFallthroughCasesInSwitch` | 0 | 0 |
| `noImplicitReturns` | 3 | 0 |
| `exactOptionalPropertyTypes` | 47 | 3 |
| `noUncheckedIndexedAccess` | 203 | 84 |

### 3. Tests

Have: 86 backend test files against the built `dist` with real SQLite and fake providers; 24 Playwright specs; voice and site browser tests; package and runtime smoke tests; macOS and Windows tray checks; contract fixtures; live-provider tests run by hand.

Missing:
- No property-based tests, fuzzing or mutation testing.
- Nothing fails if a prompt changes without a version bump.
- About 120 real `setTimeout`/sleep calls in tests; only 6 files use fake timers.
- Not checked: whether `tests/fixtures/legacy-storage.cjs` covers every migration path.

### 4. Formal

Nothing, and mostly not worth it for a single-user local app. The one candidate is server and tray ownership, where two processes can race; an every-ordering test (item 18) is cheaper than TLA+.

### 5. Runtime

Have: about 700 `throw` sites, strict request-body checks, `AbortSignal` passed through, SQLite with WAL, foreign keys, `CHECK` constraints and transactions, saved model usage and cost, Factory containers run read-only as non-root with dropped capabilities and memory/process limits, npm publish with provenance.

Missing:
- About 45 `console.*` calls with no request or run ID.
- 23 empty `catch {}` blocks with no stated reason. (On review each is a deliberate fallback; see item 6.)
- About 35 `DRAKEN_*` variables read where they are used.
- A release goes straight to `latest`.

### 6. Loop

Have: `qualification.yml` on every PR (typecheck, Knip, build, backend tests, Playwright, audits, package and runtime smoke); the release workflow re-runs it; Node pinned in CI; lockfiles and `npm ci`.

Missing:
- `master` is not protected and there are no rulesets.
- CI is one serial job with a 25-minute limit.
- No automated evals: prompt-quality results are hand-run reports in `docs/`.

### 7. Agent judgment

Have: `AGENTS.md`, `ACCEPTANCE.md`, `docs/factory-plan.md`.

Missing:
- Rules that a tool could decide are still prose: "CI must pass" (branch protection), "no hidden errors" (lint).
- The dead-code rule is partly judgment, because Knip cannot see exports whose only callers are tests.
- `ACCEPTANCE.md` said changing a frozen original "fails visibly"; `AGENTS.md` says not to re-verify processed records. Decided in favour of `AGENTS.md`; other docs and the read path still need to follow (item 19).

## Mutation testing results (item 17)

One full run, Stryker 10.1.1, string changes excluded because most strings here are prompts. Stryker made 3,092 small changes to `src/evidence` and `src/workflow-learning`; 16 backend test files were run against each. 1,900 changes were noticed (61%) and 1,192 were not.

| Folder | Noticed | Not noticed | Score |
|---|---|---|---|
| `src/evidence` | 305 | 273 | 53% |
| `src/workflow-learning` | 1,595 | 919 | 63% |

How to read this:

- The score is against those 16 files only, chosen to keep one round near three seconds. `evidence/task.ts`, `workflow-learning/task.ts` and `workflow-learning/index.ts` score about 0% because their tests (`workflow-pilot`, `chat-workflow`, the Factory tests) were not in the set. Those three files account for 270 of the unnoticed changes.
- Most of the rest are of two kinds: a size limit moved by one (`> 2000` to `>= 2000`), and one of several strictness checks on model output removed (for example, a clarifying reply with extra fields being accepted).
- Acted on: the evidence-plan property test now also checks that anything accepted was an exact, complete decision. Two changes that survived the run (accepting a clarifying reply with extra fields; accepting `create_workflow` outside a project) now fail that test. The full run was not repeated afterwards.
- That run was the wrong shape: every edit re-ran all 16 test files. The script now takes one source file, or a line range, and its own tests. Measured that way: all of `graph.ts` with `workflow-graph.test.cjs` took 2 min 46 s (1,207 edits, 74% noticed); lines 86–114 took 46 s; `evidence/index.ts` with two test files took 1 min 37 s.
- Best next targets by count: `workflow-learning/graph.ts` (302), `reconstruction.ts` (130), `process.ts` (91), `repository.ts` (80), `evidence/selection.ts` (65), `evidence/procedures.ts` (59).
