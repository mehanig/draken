# Factory: authoritative implementation plan

This is the current product and architecture plan. It replaces the conflicting proposals and implementation updates formerly mixed together in `../software-factory-approach-draken/`. Those documents are preserved in that folder's `archive/` as research and history, not implementation instructions.

**Read this before changing Factory.** Follow explicit user decisions. If a proposed implementation would change these requirements, identify the conflict and ask before building it. Existing code, old tests, research recommendations and previous assistant-written status reports do not override the intended design. A limitation in today's implementation is not automatically a product requirement.

## 1. Product goal

Discover repository-specific workflows from permitted history, enrich them into reusable execution instructions, and let an agent carry out the selected workflow to its actual endpoint with minimal human coordination.

**The workflow defines the work. Factory supplies a general execution environment.**

PR creation, pushing, merging, reviewing, publishing, deploying, checking CI and inspecting a live website are ordinary workflow steps when included in the authorized task. They are not separate Factory features that each need a new executor, service, tool binding or host-side action adapter. The agent uses ordinary installed tools and APIs to perform them.

For example, a run requesting a review-ready PR must not be silently reduced to a local patch. A run requesting local preview must not be expanded into publication. Preserve the requested endpoint in both directions.

A saved workflow is a **graph of blocks learned from past tasks** (section 4). Every block is a model step in the same Pi session, except script blocks and start blocks (section 3), which run a fixed script or send an Inbox message without the model; the graph fixes the breakdown and the order. Each block has one main arrow (the next block in a normal complete run) and optional arrows for going back, shortcuts and delivery steps only some runs request. Keep one saved workflow per procedure and one Pi session—no variant objects or per-delivery copies. Delivery choices are run inputs; the agent follows only the applicable, authorized blocks. Different delivery choices alone need not create separate workflows; genuinely different jobs or entry conditions still do. Existing fixed-endpoint definitions are not silently widened; consolidating them remains an explicit preparation operation.

## 2. Required lifecycle

```text
Permitted history
  → discover repository-specific workflow and its endpoint
  → enrich during preparation
  → learn the workflow's block graph during preparation; save it as a DOT file
  → persist enriched workflow, its graph pointer and its concrete input definitions
  → display saved workflow in Factory
  → user selects it and supplies inputs/ref in Factory, explicitly requests a start in chat/voice, or a connector delivers an Inbox message
  → ONE Pi session inside the run's container executes the complete workflow with Pi's own tools
  → record actual results, checks, external outcomes and unresolved blockers
```

- Discovery may start from background matching or an explicit request in the existing sync text chat/native call. A chosen historical task can support a saved workflow without recurrence. Both origins use shared process validation, matching, discovery loading, enrichment and Factory display. Record current-user steering separately from historical observations. Creation does not execute the workflow.
- Before background workflow matching, reconstruct task instances from summary fragments. A task can span chunks and sessions; matching fragments of that same task is not evidence of recurrence. Use historical instance details to distinguish repetitions, and retain uncertainty when continuity or independence cannot be established. Save source-backed task revisions; compare distinct tasks rather than raw fragments.
- Discovery records what the evidence supports, including gaps and failures. Separate the historical feature from the reusable engineering procedure: desired behavior and acceptance criteria belong to later runs, while meaningful methods, repository checks and the authorized endpoint belong to the workflow. Do not confuse the product behavior being implemented with the procedure used to implement it. Different features can share a procedure; matching generic verbs alone is not enough.
- Matching may reuse a supplied saved workflow identity when its method, applicability and endpoint fit. Keep the new comparison receipt linked to that identity without rewriting its definition, enrichment or prior execution receipts. Do not reuse a feature-specific definition merely because the historical feature matches it. Replacing existing definitions requires explicit preparation and evaluation, not a page read or silent migration.
- A preparation error must not pause the whole pipeline. Record failed operations, their model responses and costs; skip their dependent work and continue independent summaries, task reconstruction, selection, comparisons and enrichment. Show the number of recorded errors, not a global failure pause. Do not automatically replay failed paid operations, including after a new tick or owner. Cancellation, disabled preparation, source permissions, ownership and the configured shared call allowance still apply; do not reset spending to continue.
- Enrichment adds reusable instructions for preparation, execution, checks, review, repair, completion and recovery. Preserve historical observations separately from model-added guidance.
- Enrichment keeps the workflow's intended endpoint, including external actions. Do not remove those actions because an earlier prototype could not perform them.
- Save enrichment during preparation; reuse it across runs. Execution-time planning adapts to current repository state without regenerating the workflow.
- Run collects only saved workflow-defined inputs plus the ref. No generic task/prompt box. No extra fields when the workflow needs none. The ref defaults to the repository's default branch when the request names none; selection does not ask about what the agent decides while running (new branch names, commit messages, PR titles) or a PR target other than the default branch.
- **A thread is one piece of work.** When an Inbox message's previous run left uncommitted changes, its next run starts on that run's commit with those changes applied, so "implement" then "open a PR" continue the same work. If they no longer apply, the run stops and says so.
- **Inbox.** Connectors (`src/connectors/`, first `inboxManual`: a form in the Inbox page) deliver messages; every message records its connector. Factory picks up every message automatically, whatever the connector: adding a connector is the user's authorization for its messages to start work. Selection is the same one chat uses; outside actions are allowed only when the message asks for them. Questions, the chosen workflow, the run and its result are the message's thread, one message per piece of work. Several runs at the same time, up to the number set in Execution settings (12 unless changed); each run has its own container. Messages beyond that wait in order and start automatically when a place frees. A run that ended without a confirmed cleanup holds one place until it is cleaned up. Work that cannot start says why: no workflow fits or it is still being prepared (Needs workflow), or Factory setup or the sender's sign-in is missing (Can't start). After a restart a cut-off selection waits for Retry; nothing paid is replayed. Chat and voice keep starting workflows directly, next to the Inbox.
- **Script blocks.** A block of a hand-written workflow can name a script (`draken_script="merge.mjs"`, a Node script supplied with the workflow file and kept in a folder beside it). A run executes that script for the block and asks no model. Use one where a step must follow fixed rules whatever the model was told or talked into, such as deciding what may be merged. Three things make that hold:
  - *The model cannot change the script.* The run's scripts are built into the run image, which is read-only in every container.
  - *The script runs apart from the agent.* Draken starts a new container from the run image for it, with the same isolation and network but without the checkout and without anything the agent wrote. It gets `{"previous": "<the previous block's report>"}` on standard input; that text is written by the model, so the script must treat it as a suggestion and check everything itself. What it prints goes to the next block and into the run's report. A script that exits with an error stops the run.
  - *Credentials can be given to scripts only.* `DRAKEN_WORKSPACE_SCRIPT_ENV_FILE` names a Docker-format environment file that only script containers get. `DRAKEN_WORKSPACE_ENV_FILE` still goes to the agent's container. To keep a token away from the model, put it in the script file only; model blocks then prepare and explain, and script blocks act.

  A script block that changes something outside the run is marked `draken_external=true` like any other block and runs only when the request allows it. A script block has one arrow out: a script does not choose the way. Learning never creates script blocks.
- **Start blocks.** A block of a hand-written workflow can send an Inbox message (`draken_start="Release the new version. Publishing is allowed."`). When a run reaches it, Draken sends that message through the `inboxWorkflow` connector, and Factory picks it up like any other: its own thread, selection, run, container and report. No model is asked. Use one when further work should be a run of its own: a follow-up after this run ends, work with different permissions, or work that should not sink this run if it fails. To use another workflow as a step of the same run, use a call block instead.
  - *The request is the text in the workflow file.* What the started run may do is decided from that text alone. The previous block's report goes along as context, shown with the request and given to selection as discussion, so nothing a model wrote can widen what the started run is allowed.
  - *A start block is always an outside action*: it runs only when the request of the run that reaches it allows it.
  - *Limits.* A run sends at most 5 messages, and a run started by a run that was itself started by a run sends none (3 runs in a row at most). The same visit of the same block never sends twice.
  - It has one arrow out, and the run continues without waiting for the started work.
- **Workflows written by hand.** A workflow does not have to be learned. Its DOT file can be written by hand and added in Factory ("Add a workflow from a file", or `POST /api/factory/workflows`). The graph's label is its purpose; `draken_applies_when` says when to choose it, `draken_done` what shows it is complete, and `draken_check` on a block how to tell that block worked. It is saved for the repository Factory runs in as a saved workflow like any other: shown in Factory, chosen for Inbox messages, run block by block, with outside-effect blocks allowed only when the request authorizes them. No model is asked and nothing is learned: its steps and checks are the file's. The repository and the purpose name it, so adding a file with the same purpose again updates it; later edits of the saved file are picked up as for any workflow. It takes no inputs. Background preparation does not relearn or rewrite it. `docs/workflows/example.dot` shows the format.
- **GitHub issues.** The `github` connector turns open issues of the repository Factory works in into Inbox messages, one message per issue, ever. It is off until turned on in Settings → Connectors. An issue is taken only when it carries the label `draken` and was opened by someone who can write to the repository (owner, member or collaborator): on a public repository anyone can open an issue, and an issue's text is a request for work on this machine. The issue's title and text are the message; comments are not read, and outside actions are allowed only when the issue's text asks for them, as for any message. It reads GitHub every two minutes with `DRAKEN_GITHUB_TOKEN` when set, otherwise with the GitHub CLI's sign-in on this machine (`gh auth token`), and writes nothing to GitHub. The repository is the one in `DRAKEN_WORKSPACE_REMOTE`.
- **Periodic messages.** The `inboxPeriodic` connector repeats a message written in the New message form: every 10 minutes at the shortest. It saves the repeating message in its own table and, each time one is due, delivers a new Inbox message that is picked up like any other; each has its own thread, selection and run. While the latest message is still being worked on or waits for the user, the due time passes without a new message. After the server was off, one message is delivered, not one per missed time. Stop repeating ends further deliveries and does not touch a run in progress.
- Text and voice may start a saved workflow through the same Factory start operation. The actual user request authorizes selection and launch; quoted history, discussion and assistant suggestions do not. Use the saved catalog, ask for missing inputs/ref or ambiguous delivery scope, and return the actual run receipt. Selection uses the turn's existing allowance; execution keeps its separate configured allowance. Cancel superseded work before launch. After launch, ending a conversation or stopping speech does not cancel the Factory run.
- Repository identity is the canonical absolute repository path. Subdirectories, symlinks and linked worktrees resolve to the same repository.
- Opening or refreshing Factory reads saved database records only. Do not reopen transcripts, revalidate historical evidence, walk source dependencies or regenerate saved enrichment. Saved execution history and logs likewise do not require renewed access to their historical sources. Target under 100 ms for the Factory page on the current saved dataset; measure the live experience, not just correctness tests. No inference, execution or retries on reads.
- Preparation and execution use the configured final model and normal accounting. Runs have no model-call limit by default. An optional limit can be set in Execution settings; it is saved with each new run.

## 3. Responsibility split

| Part | Owns | Does not own |
|---|---|---|
| Discovery | Historical procedure, applicability, source support, qualifications and endpoint | Inventing successful outcomes or execution permission |
| Enrichment | Reusable steps, inputs, checks, review, repair and completion evidence | Per-action executable bindings or invented credentials |
| Pi execution session | Inspecting current state, choosing commands, completing each block, choosing the next block among the graph's arrows, checking outcomes and reporting blockers | Changing its authorized scope, leaving the graph or claiming success without evidence |
| Runner in the container | One Pi session, walking the workflow graph (sending one block at a time and accepting only the graph's arrows), the call limit, and recording each model call, block result and the session | Running engineering work on the agent's behalf, Draken services or the database |
| Host | Workspace/container lifecycle, the run image, configured credentials, keeping the model login current, source permissions, cancellation, and reading the run's saved records | Sending blocks to the model, executing tool calls, proxying the model API, reimplementing workflow actions or forcing every workflow through a code-patch/check sequence |
| Factory UI | Saved workflows, required inputs, execution settings, Run, progress, results and actionable failures | A second workflow planner or per-action execution architecture |
| Inbox and connectors | Connectors deliver messages; the Inbox picks them up, selects a workflow, queues and starts the run and keeps each message's thread | Looking for work itself, a second selection path or a separate executor |

### One session, ordinary tools

One persistent Pi session owns the entire execution, including inspection, implementation, testing, review, repair and delivery blocks. The runner in the container sends the blocks one at a time into that same session. Do not introduce one session per block, subagents or parallel agents as a workaround. Preparation is separate from that execution session.

Pi runs inside the run's container, next to the checkout, and uses its own read, write, edit and bash tools there. Draken does not forward tool calls and has no host-tool fallback. Ordinary `git`, `gh`, `npm`, `curl` and language clients should be usable when installed in the chosen environment. Do not add custom PR/publish/deploy tools merely to wrap commands the agent can already run.

- **Pi in the image.** Pi is installed from npm into an image built on the environment's image, at the exact version in `runtime/factory-pi` (`npm run factory:pi -- <version>` changes it). That image is built once per base image and Pi version; it is the only build with network access. The base image needs Node 22.19 or newer with npm.
- **The run's records.** The runner writes model-call accounting, block results and the session straight into folders on the host that are mapped into the container (the run's folder, and its own folder among the Pi sessions), so they exist whatever happens to the container. The container still runs as user 65532; file permission rules (`setfacl`) give that user and Draken's user access to those folders only. Progress events reach the host as lines on the runner's output.
- **Stopping.** The host asks the runner to stop and removes the container if it has not ended in 15 seconds. Each time a block starts, the host checks that the run is still allowed and stops it if not.

Review belongs in the workflow too. Review by the same session is self-review, not independent review. Existing external review or CI can be used when the workflow calls for it; do not invent an independent reviewer or silently add another agent.

### Normal networking

Use ordinary Docker bridge networking. Do not add a broker, custom network client, domain allowlist, destination filter, method restriction or credential-header stripping. Network reachability follows the Docker/host configuration. Network access can reach private services and transmit repository data; do not describe filesystem isolation as network isolation.

### Environment and credentials

Keep the agreed committed `.draken/environment.json` requirement for image, setup and repository checks. It describes the environment, not the workflow. A setup step can install a command-line tool the image lacks into `$HOME/bin`; that folder comes first on `PATH` for the following setup steps and for the agent. Do not infer a replacement environment or require model-generated environment proposals. A missing tool is an environment prerequisite, not a reason to create an action-specific Factory executor.

The selected workflow's stated endpoint and the user's run authorization determine the intended work, within actual user-configured permissions. Historical instructions alone are not authorization. Do not require repeated human approval merely to advance already-authorized steps. Ask only for a real unresolved decision, missing prerequisite or scope change.

Allow workflow tools to use explicitly configured credentials needed for the authorized task. Do not confuse them with the model provider's login: the container gets only that provider's current access token (it works for about an hour), as a file in the container's temporary storage. The refresh token stays on the host; Pi on the host refreshes under its own lock, and Draken writes the new access token into running containers. Code in the container can read that access token. Only OAuth sign-in is supported for runs; another kind of login is reported as the specific missing prerequisite. Do not copy arbitrary host secrets, host Git configuration or the Docker socket into the worker. Use a general credential-provisioning mechanism rather than action-specific executors; if its scope or provisioning is undecided, ask instead of inventing a credential platform.

Missing authentication must be reported specifically, such as “GitHub credentials are not configured for this repository,” not “Factory does not support PR creation.” No blanket `publication: false`, “never push,” or “never publish” rule may override an authorized workflow endpoint.

Provide the authorized repository identity, remote, base/ref and sufficient Git context for the workflow. Excluding host secrets must not accidentally make a valid branch, push or PR impossible. Do not assume an isolated tree snapshot is sufficient for every Git operation.

## 4. Workflow graphs

Design detail and trial results: [`proposals/workflow-graphs.md`](proposals/workflow-graphs.md).

- **Format.** One DOT file per workflow in the strict subset of StrongDM's Attractor specification (one `digraph`, bare node IDs, `Mdiamond` start, `Msquare` end). Blocks share one `thread_id`. Draken attributes start with `draken_`: optional arrows (`draken_optional`, `draken_when`), outside effects (`draken_external`) and evidence (`draken_support`, the number of past tasks that took an arrow). The main arrow has the higher `weight`.
- **Learning a new workflow** takes two final-model calls during preparation, from saved task records only. (1) Group the tasks' ordered steps into 4–9 blocks, without ordering them. (2) Draken counts how many tasks went from block to block; the model then draws the arrows with those counts in front of it. The main path from start is one normal complete run that reaches Done without repeating a block; going back, retrying and skipping ahead are optional arrows. Optional arrows are for moves several tasks made or a normal run clearly needs, not one-off moves, and never for stopping or reporting a failure: every block can already stop the run. A cut-off task's last block is not evidence of an ending. Counts are evidence and never remove arrows.
- **Checks before saving.** Every step placed in a block, one main arrow per block, the main path reaches Done without repeating a block, every block reachable from start and able to reach Done. A graph that fails is a recorded preparation failure, like any invalid output.
- **Calls between workflows.** A block can run another saved workflow instead of repeating its steps; at run start its blocks take the call block's place in the same session. Calls never go in a circle: learning offers only workflows that do not lead back, and every save (learning, update, hand edit) is checked first, so a circle is never saved; a hand edit with one is refused with its reason. Factory names the called workflow in the block and opens it on click, and a run's drawing frames the blocks that came from a call. A graph with a circle saved by an earlier version is shown with it, is not Ready and cannot be selected or run until relearned.
- **Skills.** A pi skill call in history (`<skill name=… location=…>`) reaches the models as the fact of the call, not the skill's instructions. Steps keep the skills they used, but only skills the history actually calls: a name the model labels a skill (for example a test tool) is dropped unless the step's history shows `Used skill "name"`, and only pi/Claude skill names (lowercase letters, digits, hyphens) count, also in graphs saved earlier. The learner lists them on blocks (`draken_skills`), and a placed step's skill is added to its block without a model call. A run copies project skills from the repository's `.pi/`, `.claude/`, `.agents/` and `.codex/` skill folders; any other skill must be installed for pi, otherwise the run stops before it starts and says so. The skill's folder is copied read-only to `/workspace/skills/<name>` in the container, and a block that uses it gets it in pi's skill format with container paths.
- **Keeping it stable.** Running never changes the graph. New tasks for an existing workflow are placed into its existing blocks; if every move is already an arrow, nothing changes. Otherwise the learner returns the smallest change (a new arrow or block) as a new revision with its reason. Learning from scratch happens only for a new workflow or an explicit rebuild.
- **Repository changes.** Workflows follow the repository, not only past tasks. During preparation a cheap model reads new commits on the default branch in batches (full diffs of files that describe how work is done: instruction files, CI, manifests, build/release scripts, environment; other files by name) and writes process facts, usually none. When a pass finds facts, the cheap model reads all of them against all steps of that repository's workflows (split into several requests only when the steps do not fit in one) and names the steps each fact really changes; Factory shows those as pending updates. No embeddings or word matching: on real data the small embedding model missed both test cases. At the next preparation one strong-model call per affected workflow makes the smallest correction (rewrite, remove or merge blocks, rewrite the guidance steps that name the changed thing) as a new revision with its reason, checked like any graph; or answers no change; or marks the workflow Out of date, which cannot run until relearned. Cost grows with commits, not commits × workflows.
- **Storage.** Files live in `~/.draken/workflows/<repository>/<workflow>.dot`. The database keeps the pointer, revision (SHA-256) and the display data Factory shows; Factory never opens the files. A run copies the file it uses into its run folder. Hand edits are allowed and are checked at run start, where they become a new revision.
- **Running by graph.** The host sends one block with its instruction, the run inputs and the allowed next blocks. The agent ends the block with its status, its chosen next block and, for an optional arrow, why. Any block can also stop the run as blocked with a reason, without an arrow for it. A choice outside these or an answer that isn't valid JSON stops the run at that block without a paid re-ask. Returning to the same block more than 3 times ends the run as blocked. Optional arrows into outside-effect blocks are offered only when the run's inputs request that delivery. Block results are the agent's report, recorded per block; they are not independent verification.

## 5. Completion and verification

- Completion means reaching the selected workflow's endpoint, not merely ending the agent turn, collecting a patch or passing unrelated repository tests.
- Record actual commands/results and relevant evidence: for example, branch/commit identity, PR URL and state, published package version, deployment result or observed live behavior. These are examples of evidence, not a fixed catalog of supported actions.
- Enrichment defines task-relevant checks. The session executes them and evaluates their results. Environment checks are suggestions available to the workflow, not a mandatory baseline or post-session verifier. The host preserves the patch/result without imposing another acceptance sequence.
- Report check results honestly. Legitimate task edits to tests, scripts, manifests or CI are not forbidden. Distinguish necessary changes from weakening a check to fake success; do not use blanket file-category bans.
- Checks required before a delivery step must occur before it, within the same complete workflow. Do not replace delivery with patch-only completion.
- Report completed, blocked, failed and cancelled outcomes accurately. Preserve reasons and partial results; do not turn an unmet endpoint into success because baseline checks passed.
- After an uncertain external action, inspect its state before repeating it. Do not silently rerun failed workflows or duplicate external side effects.

## 6. Existing responsibilities that remain

Preserve source consent and revocation checks and verification of original evidence when preparing new evidence-derived work—not when displaying already saved workflows. Preserve accounting including failed paid attempts and unknown usage, explicit cancellation, run identity, retained patches/results, and ownership checks when cleanup is uncertain. Keep the host checkout unchanged and tools inside the container. Retain the current explicit runtime/resource limits rather than quietly changing them during unrelated work.

Keep discovery and enrichment modules independent of host services. Integrate through their public contracts and retain standalone tests. Learning from execution must distinguish recorded outcomes from the agent's claims; do not retroactively turn incomplete historical evidence into proof of success.

These responsibilities are general execution support. They are not grounds to invent network restrictions, action catalogs or blanket delivery prohibitions.

## 7. Implementation alignment

The generic-workflow cleanup removes the publication prohibition, protected-file classifier, snapshot filename/submodule/LFS bans, checks-only execution mode and mandatory baseline/fresh-verification sequence. It preserves reachable Git history, accepts an explicitly configured remote and Docker environment file, records blocked outcomes, and includes the execution scripts in the package file list. These changes were merged in PR #55 for 0.12.0; they are not present in 0.11.0.

Workflow graphs (section 4) are implemented: learning, keeping current with new tasks, hand edits, running by graph and calls between workflows. Fixture tests cover the mechanics; a real-model run through a learned graph to a delivery endpoint still has to be demonstrated separately.

Ordinary Docker networking and preparation-time saved enrichment remain. The agent runs inside the container with Pi's own tools; a test with real Docker and a stand-in Pi (`tests/factory-agent-live.cjs`) and a test of the runner against the real pinned Pi with scripted model answers (`tests/factory-pi-contract-live.cjs`) cover that path outside CI. Automatic restart reconciliation is unfinished. Workflow tools and credentials must actually be configured, and real endpoint proof must be reported separately from fixture tests. No implementation or test can establish that every possible workflow will succeed; the design must not impose action-specific prohibitions or require new code for ordinary workflow steps.

## 8. Required implementation review

Before coding, state which requirement the change serves and inspect the whole affected path: preparation prompt → saved contract → run configuration → agent instructions → tools/environment → validation → UI/result. Look for contradictory restrictions in every layer, not only the latest failing line.

For each proposed new module or restriction, answer:

1. Is this a general runtime need, or a workflow step the agent can execute with ordinary tools?
2. Does it preserve the selected endpoint and one-session lifecycle?
3. Is the restriction explicitly required by the user, or am I inventing a product decision?
4. Can the existing environment and interfaces do this without another execution path?

If the answer reveals a design change, ask before implementing it. Do not write an implementation choice into the plan afterward as if it were an agreed requirement. Keep historical reports separate; update the current plan only for actual decisions.

## 9. Acceptance evidence

| Case | Required result |
|---|---|
| Code change → review-ready PR | The same session changes code, runs relevant checks, reviews/repairs, pushes an authorized branch and creates the PR through normal tools. Record the actual PR and commit identity. No PR-specific Factory executor |
| Authorized release workflow | The same session follows the repository's release process, including publication/deployment when called for, and verifies the stated endpoint. No release-specific Factory executor |
| Local-preview-only workflow | Stops at preview; does not push, publish or deploy because another workflow did so |
| Missing credentials/tool | Reports the actual missing prerequisite without claiming completion or declaring the action categorically unsupported |
| Another ordinary tool/API step | Can be expressed in saved guidance and performed through existing tools without adding an action enum, binding compiler or new runner |
| Different feature, same procedure | The same saved workflow and enrichment accept different desired behavior and acceptance criteria without rewriting the procedure or expanding its endpoint. Qualify prompts on real history as well as controlled examples |
| Revised examples / saved identity | A compatible comparison reuses the supplied saved identity and retains its own evidence and accounting without another workflow or enrichment |
| Repeated run / page refresh | Run reuses saved enrichment; refresh starts no work. No accidental duplicate execution |
| Workflow graph learned | Two calls from saved task records; passes the graph checks; saved as a DOT file with evidence counts; Factory shows it without opening the file or starting work |
| New tasks for an established workflow | Placed into existing blocks; an unchanged graph keeps its revision; a change is the smallest one, with its reason |
| Failed, cancelled or uncertain execution | Retains usage, evidence and partial work, reports the real state, and does not replay external actions blindly |

Unit tests, simulated SDK tests and Docker smoke tests establish their specific mechanics, not model-driven task completion. Before calling an endpoint supported end to end, demonstrate it with a real agent run against an explicitly authorized test target. Use disposable/test repositories or publication targets where appropriate; do not publish a real package just to satisfy a test without authorization. Report what was actually tested and what remains untested. Check callers and unused code, and remove obsolete paths rather than keeping parallel implementations.

**Success criterion:** a newly learned workflow can include ordinary engineering actions without Factory needing new action-specific code, and execution either reaches its authorized endpoint with evidence or reports the actual blocker.
