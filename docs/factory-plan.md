# Factory: authoritative implementation plan

This is the current product and architecture plan. It replaces the conflicting proposals and implementation updates formerly mixed together in `../software-factory-approach-draken/`. Those documents are preserved in that folder's `archive/` as research and history, not implementation instructions.

**Read this before changing Factory.** Follow explicit user decisions. If a proposed implementation would change these requirements, identify the conflict and ask before building it. Existing code, old tests, research recommendations and previous assistant-written status reports do not override the intended design. A limitation in today's implementation is not automatically a product requirement.

## 1. Product goal

Discover repository-specific workflows from permitted history, enrich them into reusable execution instructions, and let an agent carry out the selected workflow to its actual endpoint with minimal human coordination.

**The workflow defines the work. Factory supplies a general execution environment.**

PR creation, pushing, merging, reviewing, publishing, deploying, checking CI and inspecting a live website are ordinary workflow steps when included in the authorized task. They are not separate Factory features that each need a new executor, service, tool binding or host-side action adapter. The agent uses ordinary installed tools and APIs to perform them.

For example, a run requesting a review-ready PR must not be silently reduced to a local patch. A run requesting local preview must not be expanded into publication. Preserve the requested endpoint in both directions.

A saved workflow is a **graph of blocks learned from past tasks** (section 4). Every block is a model step in the same Pi session, except script blocks, start blocks and question blocks (section 2), which run a fixed script, send an Inbox message or wait for a person, without the model; the graph fixes the breakdown and the order. Each block has one main arrow (the next block in a normal complete run) and optional arrows for going back, shortcuts and delivery steps only some runs request. Keep one saved workflow per procedure and one Pi session—no variant objects or per-delivery copies. Delivery choices are run inputs; the agent follows only the applicable, authorized blocks. Different delivery choices alone need not create separate workflows; genuinely different jobs or entry conditions still do. Existing fixed-endpoint definitions are not silently widened; consolidating them remains an explicit preparation operation.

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
- **A thread is one piece of work.** When an Inbox message's previous run left uncommitted changes, its next run starts on that run's commit with those changes applied (in Draken's own folder for building websites: on the folder as it is now, so that a site is changed by Draken's current rules), so "implement" then "open a PR" continue the same work. If they no longer apply, the run stops and says so.
- **Repositories.** Factory runs workflows in the repositories saved in Settings → Repositories, any number of them. Each has its folder (which names it), and optionally its address (set as `origin` inside a run and read by the GitHub connector), a credentials file for the agent's container and a credentials file for script containers. They are saved in the database, not in environment variables. Only the paths of credentials files are saved, never their contents. A run happens in the repository its workflow belongs to and gets that repository's address and credentials files; a workflow of a repository that is not in the list is shown but cannot run. Docker and the pi SDK describe the machine and stay environment settings. The image of a run is the one its repository names in `.draken/environment.json`, any image name; there is no separate list of allowed images. Draken is single-user: whoever is signed in to the dashboard may add any Git repository the server's user can read. A repository cannot be removed while one of its runs is going; removing it keeps its workflows and run records. An installation that named its repository in `DRAKEN_WORKSPACE_REPO`, `DRAKEN_WORKSPACE_REMOTE`, `DRAKEN_WORKSPACE_ENV_FILE` and `DRAKEN_WORKSPACE_SCRIPT_ENV_FILE` has it copied into the list once, when the database is upgraded; after that those variables are not read.
- **Which repository a request is for.** With one repository, selection works as before. With several, the model gets every repository's workflows, each naming its repository, with each repository's branches and default branch; it chooses a workflow of the repository the request is about and asks when the request does not say and workflows of more than one could do the work. There is no repository picker. Selection is limited to one repository's workflows when the request's source already knows it: a GitHub issue belongs to its repository, a message sent by a start block to the repository of the run that sent it, and a thread's next run to the repository of the run it continues.
- **Inbox.** Connectors (`src/connectors/`, first `inboxManual`: a form in the Inbox page) deliver messages; every message records its connector. Factory picks up every message automatically, whatever the connector: adding a connector is the user's authorization for its messages to start work. The one exception is a message whose connector marks it as needing approval: it waits in its thread, without a model call, until the user presses Approve or Reject. Selection is the same one chat uses; outside actions are allowed only when the message asks for them. Questions, the chosen workflow, the run and its result are the message's thread, one message per piece of work. Several runs at the same time, up to the number set in Execution settings (12 unless changed); each run has its own container. Messages beyond that wait in order and start automatically when a place frees. A run that ended without a confirmed cleanup holds one place until it is cleaned up. Work that cannot start says why: no workflow fits or it is still being prepared (Needs workflow), or Factory setup or the sender's sign-in is missing (Can't start). After a restart a cut-off selection waits for Retry; nothing paid is replayed. Chat and voice keep starting workflows directly, next to the Inbox.
- **The model of a run.** A run's agent uses the model configured for every run (`DRAKEN_PI_FINAL_MODEL`) unless its workflow names another: a workflow written by hand in its file (`draken_model="provider/model"` on the graph), Draken's website workflow through the field on the Sites page. The whole run uses that one model, in its one session. The container gets that provider's current access token, as for the configured model. Selection and preparation keep using the configured models.
- **Script blocks.** A block of a hand-written workflow can name a script (`draken_script="merge.mjs"`, a Node script supplied with the workflow file and kept in a folder beside it). A run executes that script for the block and asks no model. Use one where a step must follow fixed rules whatever the model was told or talked into, such as deciding what may be merged. Three things make that hold:
  - *The model cannot change the script.* The run's scripts are built into the run image, which is read-only in every container.
  - *The script runs apart from the agent.* Draken starts a new container from the run image for it, with the same isolation and network but without the checkout and without anything the agent wrote. It gets `{"previous": "<the previous block's report>"}` on standard input; that text is written by the model, so the script must treat it as a suggestion and check everything itself. What it prints goes to the next block and into the run's report. A script that exits with an error stops the run, and so does one still running after an hour.
  - *Credentials can be given to scripts only.* A repository's credentials file for script blocks (Settings → Repositories) is a Docker-format environment file that only script containers get. Its credentials file for the agent still goes to the agent's container. To keep a token away from the model, put it in the script file only; model blocks then prepare and explain, and script blocks act.

  A script block that changes something outside the run is marked `draken_external=true` like any other block and runs only when the request allows it. A script block has one arrow out: a script does not choose the way. Learning never creates script blocks.
- **Start blocks.** A block of a hand-written workflow can send an Inbox message (`draken_start="Release the new version. Publishing is allowed."`). When a run reaches it, Draken sends that message through the `inboxWorkflow` connector, and Factory picks it up like any other: its own thread, selection, run, container and report. No model is asked. Use one when further work should be a run of its own: a follow-up after this run ends, work with different permissions, or work that should not sink this run if it fails. To use another workflow as a step of the same run, use a call block instead.
  - *The request is the text in the workflow file.* What the started run may do is decided from that text alone. The previous block's report goes along as context, shown with the request and given to selection as discussion, so nothing a model wrote can widen what the started run is allowed.
  - *A start block is always an outside action*: it runs only when the request of the run that reaches it allows it.
  - *Limits.* A run sends at most 5 messages, and a run started by a run that was itself started by a run sends none (3 runs in a row at most). The same visit of the same block never sends twice.
  - The started work is in the same repository as the run that sent the message.
  - It has one arrow out, and the run continues without waiting for the started work.
- **Publish blocks.** A block of a hand-written workflow can hand a static website to this Draken's own public sites (`draken_publish="works"`; sites are a separate feature, see `docs/sites.md`). When a run reaches it, Draken copies that folder of the checkout out of the container and keeps the one site folder in it as a version that waits. It is public only after the user has looked at it on the Sites page and published it there; the run goes on without waiting and is told so. No model is asked. Nothing leaves this machine at the block, so it is not an outside action unless the file marks it as one. It has one arrow out and cannot be combined with a call, skills, a script, a start or a question.
  - *Websites with no setup.* With public sites turned on, Draken keeps an empty repository of its own (`site-builds/` in the data directory) with one shipped workflow, "Build a website and hand it over for publishing", whose guidance comes with it, so no model is asked to prepare it. The folder also holds the rules the agent designs by and the script it looks at its page with (`src/factory/site-rules.ts`). A message that asks for a website is matched to it like any workflow. This is the one repository Draken makes itself; it has no credentials file and is not shown in Settings → Repositories.
  - *Why Draken does this step and not the agent.* Publishing anywhere else (a host, a registry, a deployment) stays an ordinary step the agent does with its own tools and configured credentials, as the top of this plan says. Draken's own sites folder is on the host and holds the sites of other work. A container that could write to it could replace any of them, so the run hands over one folder and Draken keeps it for the run's own site.
  - *Whose site.* A site belongs to the piece of work that first handed it over: the Inbox message of the run's thread, or the run itself when it was started outside the Inbox. Later runs of the thread hand it new versions; no other work can. A new site whose name is taken gets a number.
- **Question blocks.** A block can ask a person (`draken_ask="Review the diff. May it be merged?"`). When a run reaches it, the run waits in its container, with its session, until the person answers; no model is asked. This is the user's own checkpoint, written into the workflow, and not a repeated approval that Factory adds to authorized steps.
  - *The question is in the Inbox.* It is the next entry of the run's thread, with the previous block's report shown as information, and the thread is under Needs you. A run started outside the Inbox (the Run button, chat, voice) gets a thread for its question; that thread follows the run and no workflow is chosen for it. The question is the text in the workflow file, never text a model wrote.
  - *The answer is Approve or Reject, with an optional note.* Approve continues with the block's one arrow, and the next block gets the note as the user's instruction, within the outside actions the run already allows; the note does not allow more. Reject ends the run as blocked with its changes kept, whatever the model would have chosen. A reply in the thread is refused while the run waits, because a reply asks for new work.
  - *While it waits* the run keeps its container and one run place, and nothing times out. Cancel in the thread or on the run stops it. A run that ends while waiting, for example because the server restarted, is recorded in the thread like any run end; waiting does not survive a restart.
  - A question block has one arrow out and cannot be combined with a call, skills, a script or a start block. Learning never creates one. It can be written by hand in a hand-written workflow or added to a learned workflow's file; a correction after repository changes keeps it on a block that keeps its id.
- **Workflows written by hand.** A workflow does not have to be learned. Its DOT file can be written by hand and added in Factory ("Add a workflow from a file", or `POST /api/factory/workflows`). It is a saved workflow like a learned one in everything except where its blocks come from: the file gives them, so they are never learned, relearned or rewritten from past tasks or repository changes. Everything else is the same: it is shown in Factory, its guidance and inputs are prepared by the same preparation step as any workflow's (background preparation, or **Enrich** in Factory; one model call), it is chosen for Inbox messages with its inputs filled from the request, and it runs block by block with outside-effect blocks allowed only when the request authorizes them. Like any workflow it cannot run before it is prepared. The graph's label is its purpose; `draken_applies_when` says when to choose it. `draken_check` on a block (how to tell that block worked) and `draken_done` (what shows the workflow is complete) are optional; they are given to preparation as part of the steps. It is saved for one of the repositories Factory runs in (the one chosen when adding it; no choice is asked when there is only one). The repository and the purpose name it, so adding a file with the same purpose again updates it: its blocks at once, and when its steps changed its guidance is prepared again before the next run. Later edits of the saved file are picked up as for any workflow. `docs/workflows/example.dot` shows the format.
- **Disabling and deleting a workflow.** Any workflow, learned or written by hand, can be disabled or deleted in Factory.
  - *Disabled.* Factory shows it under "Disabled" with its name. It is not offered for requests, cannot start a run and gets no preparation (no guidance, no block updates, no model calls for it). Learning still gets it with the saved workflows of its repository, so the same kind of work is recognised as this workflow and is not learned again. Enable puts it back.
  - *Deleted.* It is not shown and is in no model input: not in the workflows offered for a request, and not in the saved workflows that learning compares new work with, so it costs no tokens. The same kind of work can be learned again as a new workflow. There is no way back in the interface, except that adding the file of a hand-written workflow again brings that workflow back.
  - Neither state erases records. The tasks, the file, the guidance and the past runs stay, and past runs keep the workflow's name. (Draken makes a workflow's row from its learning records, so an erased row would come back.)
  - A workflow that an enabled workflow runs as a block cannot be disabled, and one that any enabled or disabled workflow runs as a block cannot be deleted. A workflow cannot be enabled while a workflow it runs as a block is not enabled.
- **GitHub issues.** The `github` connector turns open issues of the repositories Factory runs in into Inbox messages, one message per issue, ever; each message is for the issue's repository. It is off until turned on in Settings → Connectors. An issue is taken only when it carries the label `draken` and was opened by someone who can write to the repository (owner, member or collaborator): on a public repository anyone can open an issue, and an issue's text is a request for work on this machine. The issue's title and text are the message; comments are not read, and outside actions are allowed only when the issue's text asks for them, as for any message. It reads GitHub every two minutes with `DRAKEN_GITHUB_TOKEN` when set, otherwise with the GitHub CLI's sign-in on this machine (`gh auth token`), and writes nothing to GitHub. It reads every repository whose saved address is on GitHub; one that cannot be read is reported and does not stop the others.
- **Website orders.** The `website` connector takes orders from the form of the site in `DRAKEN_ORDERS_ORIGIN`, at the site name `orders` on the public sites' listener, at most 5 an hour from one visitor and 30 in all. Anyone can write one, so its message always waits for approval, and the visitor's words are a quotation inside a task written by Draken. The form's fields and answers are in `docs/sites.md`.
- **Periodic messages.** The `inboxPeriodic` connector repeats a message written in the New message form: every 10 minutes at the shortest. It saves the repeating message in its own table and, each time one is due, delivers a new Inbox message that is picked up like any other; each has its own thread, selection and run. While the latest message is still being worked on or waits for the user, the due time passes without a new message. After the server was off, one message is delivered, not one per missed time. Stop repeating ends further deliveries and does not touch a run in progress.
- Text and voice may start a saved workflow through the same Factory start operation. The actual user request authorizes selection and launch; quoted history, discussion and assistant suggestions do not. Use the saved catalog, ask for missing inputs/ref or ambiguous delivery scope, and return the actual run receipt. Selection uses the turn's existing allowance; execution keeps its separate configured allowance. Cancel superseded work before launch. After launch, ending a conversation or stopping speech does not cancel the Factory run.
- Repository identity is the canonical absolute repository path. Subdirectories, symlinks and linked worktrees resolve to the same repository.
- **Where learned work belongs.** A session can start in one folder and do its work in another repository. When a chunk of history is read for its tasks, the model also gets the repositories saved in Settings → Repositories and names the one in which that chunk's work was done: where its commands ran, its files changed, or its commits and pull requests went. The tasks of the chunk then belong to that repository. Without an answer (none of the saved repositories, more than one, or no evidence) they belong to the folder in which the session started, as before.
  - *Worktrees.* Draken saves the folders of the linked worktrees that saved repositories have (read from Git's own records, no Git command), and keeps them after a worktree is removed. A worktree folder that a chunk names is given to the model with its repository. A similar folder name alone is not evidence.
  - *Continuing work.* The records of a chunk often do not name a folder again. The model also gets the repository it named for the session's latest earlier chunk, and gives it again when the records continue that work and show no other place.
  - *What it is not.* The answer is for a whole chunk, not for each task in it. It is saved with the chunk's result: history that was already read is not read again, and a later change of the saved repositories does not move it. Work in a repository that is not saved stays with the session's folder.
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
| Inbox and connectors | Connectors deliver messages; the Inbox picks them up, selects a workflow, queues and starts the run and keeps each message's thread, including the questions a run asks a person and their answers | Looking for work itself, a second selection path or a separate executor |

### One session, ordinary tools

One persistent Pi session owns the entire execution, including inspection, implementation, testing, review, repair and delivery blocks. The runner in the container sends the blocks one at a time into that same session. Do not introduce one session per block, subagents or parallel agents as a workaround. Preparation is separate from that execution session.

Pi runs inside the run's container, next to the checkout, and uses its own read, write, edit and bash tools there. Draken does not forward tool calls and has no host-tool fallback. Ordinary `git`, `gh`, `npm`, `curl` and language clients should be usable when installed in the chosen environment. Do not add custom PR/publish/deploy tools merely to wrap commands the agent can already run.

- **Pi in the image.** Pi is installed from npm into an image built on the environment's image, at the exact version in `runtime/factory-pi` (`npm run factory:pi -- <version>` changes it). That image is built once per base image and Pi version; it is the only build with network access. The base image needs Node 22.19 or newer with npm.
- **The run's records.** The runner writes model-call accounting, block results and the session straight into folders on the host that are mapped into the container (the run's folder, and its own folder among the Pi sessions), so they exist whatever happens to the container. The container still runs as user 65532; file permission rules (`setfacl`) give that user and Draken's user access to those folders only. Progress events reach the host as lines on the runner's output.
- **Stopping.** The host asks the runner to stop and removes the container if it has not ended in 15 seconds. Each time a block starts, the host checks that the run is still allowed and stops it if not.

Review belongs in the workflow too. Review by the same session is self-review, not independent review. Existing external review or CI can be used when the workflow calls for it; do not invent an independent reviewer or silently add another agent.

**A block's result is a file.** When a block is finished, the model writes its result (success or fail, the next block, the reason when that is not the main one, and a summary) to a file in the run's own folder, with the same tool it writes code with. Draken reads the result from that file and from nowhere else; nothing in the model's reply is taken as the result. The folder is the one the run already shares with Draken for its cost, its progress and each block's saved record; it is outside the repository's checkout, so the file is never part of a change or a pull request. A file that is missing or wrong is asked for once more, with what is wrong; after that the run fails and says so. The inputs a model writes at a call block are given the same way. (Before, the model had to end its reply with the result as JSON and nothing else, and a reply with any text before it failed the run.)

**A run works until its block is done.** A run has no time limit, and no limit on steps or model calls unless a call limit is set in the execution settings; the run is told so, with the number when there is one. It is told that much remaining work is never a reason to end a block, and that it may stop only for something outside its control (a missing credential or tool, a rule that forbids the work, a check that still fails after real attempts). Draken puts no limit of its own on the length of a reply. The model thinks before it acts; how much (off, low, medium, high; medium unless changed) is an execution setting.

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
- **Calls between workflows.** A block can run another saved workflow instead of repeating its steps; at run start its blocks take the call block's place in the same session. A called workflow that belongs to another repository runs there as a run of its own, and the call block waits for its report (section 10). Calls never go in a circle: learning offers only workflows that do not lead back, and every save (learning, update, hand edit) is checked first, so a circle is never saved; a hand edit with one is refused with its reason. Factory names the called workflow in the block and opens it on click, and a run's drawing frames the blocks that came from a call. A graph with a circle saved by an earlier version is shown with it, is not Ready and cannot be selected or run until relearned.
- **Skills.** A pi skill call in history (`<skill name=… location=…>`) reaches the models as the fact of the call, not the skill's instructions. Steps keep the skills they used, but only skills the history actually calls: a name the model labels a skill (for example a test tool) is dropped unless the step's history shows `Used skill "name"`, and only pi/Claude skill names (lowercase letters, digits, hyphens) count, also in graphs saved earlier. The learner lists them on blocks (`draken_skills`), and a placed step's skill is added to its block without a model call. A run copies project skills from the repository's `.pi/`, `.claude/`, `.agents/` and `.codex/` skill folders; any other skill must be installed for pi, otherwise the run stops before it starts and says so. The skill's folder is copied read-only to `/workspace/skills/<name>` in the container, and a block that uses it gets it in pi's skill format with container paths.
- **Keeping it stable.** Running never changes the graph. New tasks for an existing workflow are placed into its existing blocks; if every move is already an arrow, nothing changes. Otherwise the learner returns the smallest change (a new arrow or block) as a new revision with its reason. Learning from scratch happens only for a new workflow or an explicit rebuild.
- **Repository changes.** Workflows follow the repository, not only past tasks. During preparation a cheap model reads new commits on the default branch in batches (full diffs of files that describe how work is done: instruction files, CI, manifests, build/release scripts, environment; other files by name) and writes process facts, usually none. When a pass finds facts, the cheap model reads all of them against all steps of that repository's workflows (split into several requests only when the steps do not fit in one) and names the steps each fact really changes; Factory shows those as pending updates. No embeddings or word matching: on real data the small embedding model missed both test cases. At the next preparation one strong-model call per affected workflow makes the smallest correction (rewrite, remove or merge blocks, rewrite the guidance steps that name the changed thing) as a new revision with its reason, checked like any graph (an answer that breaks a graph rule, such as a block's text over 1,200 characters, is sent back once with the reason; a second such answer is a recorded failure that waits for Retry); or answers no change; or marks the workflow Out of date, which cannot run until relearned. Cost grows with commits, not commits × workflows.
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

## 10. One piece of work in several repositories

**Status: the first version is built.** Runs in other repositories go one after the other, and a person writes the call block. Two parts are not built: several such runs at the same time, and learning the call (see "Not in the first version"). The evidence table at the end lists what a real run must still show.

### The problem

A piece of work can need more than one repository. The Music layer of GifGun Online is the example: the change was made in `gifgun-online`, then the native Agent was released from `gifgun-online-agent` with two files that the first change had generated, then `gifgun-online` pinned that release and merged. One request, two repositories, a fixed order.

Before this, Draken could not express it. A run belongs to one repository. A call block runs another workflow in the same session, so in the same container and repository. A start block sends an Inbox message and does not wait; the work it starts is a separate thread. Three repositories would be three threads that look unrelated.

### The two things to keep apart

- **How the work runs.** For each repository on its own: its container from its own `.draken/environment.json`, its copy, its credentials file, its identity. One container for two repositories would need both toolchains and both sets of credentials, and tools that read one token would use the wrong one.
- **How the work is grouped and shown.** As one thing: one request, one thread, one graph, one result.

### A call block that runs in another repository

A call block names another saved workflow (`type="draken.workflow"`, `draken_call="<workflow id>"`). No new syntax is needed. What changes is what happens when the called workflow belongs to another repository:

- **Same repository:** the called workflow's blocks take the call block's place in the same session.
- **Another repository:** the called workflow runs as a **child run** in its own repository. The run that reached the call block is its **parent**.

The mechanism is the one that script, start and question blocks already use: the runner in the container writes a request and waits for a result file, and the host does the work. For a call into another repository the host starts the child run and writes the child's report when the child ends. The parent's model is asked one thing at the call block: the values of the child's inputs (rule 8). Preparation of the parent workflow is told that Draken does this step, so it writes no guidance for doing it and asks the request for no input for it.

### Rules

1. **One thread.** The child's start, its questions and its end are entries of the parent's thread. No Inbox message is sent and no workflow is chosen for the child: the call block names it.
2. **One graph.** Factory draws the call block with the name of the called workflow and of its repository. A run's drawing shows the child's blocks under the call block, in a frame, as it frames the blocks of any call. For that the parent keeps, with its other files, the graph with every call resolved; the child's block reports are read from the child's own folder when the parent is shown.
3. **The parent waits.** It keeps its container, its session and one run place, as a run does at a question block, and nothing times out. The child takes a run place of its own. When no place is free the child waits for one.
4. **What the child gets.** The values of its workflow's inputs (rule 8) and the report of the parent's previous block. It starts from the default branch of its repository. A call block can name another branch or commit (`draken_ref="release/1.x"`).
5. **What comes back.** The child's final report becomes the result of the call block. The parent's next block gets it as it gets a script's output today.
6. **The child can read the parent's files and cannot change them.** The parent's files, with its changes so far, are a folder in the child's container (`/factory/caller`; the parent's checkout is `/factory/caller/repo`). It is the parent's own Docker volume, mounted read-only, so nothing is copied and no model chooses what to pass. The parent waits at the call block, so the files do not change while the child works. Credentials are not in that folder: each run's tokens are its container's environment, and its home folder and model login are outside the volume. So two repositories can use two GitHub accounts that have no access to each other's repository: the first run's generated files reach the second run without either account reading the other repository. The child sees only the run that called it, not runs further up. What the child produces comes back as its report, and as what it published. This means the child's model can read all of the parent repository's code, private code included; the workflow's text says what to take.
7. **Permissions come from the one request.** The outside actions of the child's workflow are listed with the parent's, under the call block, as the outside actions of a call are today. The request that started the parent allows or does not allow each one, before anything runs. The child cannot do more than that request allows. The inputs that the parent's model writes for the child (rule 8) say what to do, never what is allowed: no text in them allows an outside action.
8. **The parent's model writes the child's inputs.** What a child needs is often not known when the request is made: a branch name, a version, the files that the parent's work produced. When the parent reaches the call block, its model gets the child workflow's inputs, each with its name and description, and answers with their values, from the request and from the work done so far. Draken checks that each required input has a value and starts the child with them. A model that cannot give a required input says why, and the call block fails (rule 11). The values are shown in the thread with the child's start.
9. **Each repository uses its own credentials.** The child runs with the credentials files of its repository, not the parent's.
10. **A child can ask a person.** A question block in the child is an entry of the same thread. The parent goes on waiting.
11. **When the child does not succeed.** A child that ends blocked, failed or cancelled makes the call block fail. A call block can have an optional arrow for that case, with its condition written in the workflow (for example back to an earlier block, or to a block that reports the state); the parent's model gets the child's reason and chooses it as it chooses any optional arrow. Without such an arrow the parent ends as blocked with the child's reason. Both keep their changes. A reply in the thread continues the parent as today; when it reaches the same call block again, the child continues its own earlier run.
12. **Cancel.** Cancelling the parent cancels its children. Cancelling a child makes the call block fail (rule 11).
13. **Restart.** Waiting does not survive a server restart, as with question blocks. Parent and child end and the thread records it.
14. **No circles.** The check that calls never go in a circle covers calls between repositories. A child can call again, in the same repository or another.
15. **Accounting.** Each run records its own model calls and cost. A run that started children lists them with their calls and cost, and the total of all of them with its own.
16. **Runs page.** A child is listed right under its parent, with its repository's name, and opens like any run.

Start blocks do not change. They remain the way to begin work that is separate: work that should not be waited for, or that should not stop this run when it fails.

### Where such a workflow lives

A workflow still belongs to one repository: the one where the work begins and ends. For the Music layer that is `gifgun-online`, with one call into `gifgun-online-agent`.

Work that has no such repository (for example "update the same dependency in three repositories") needs a home in one of them. A workflow that belongs to no repository is not proposed.

### Not in the first version

- **Several children at the same time.** A workflow graph follows one path, one block after the other. Running three children at once needs arrows that split and join, which the graph format, the runner, the drawing and the block reports do not have. The first version runs children one after the other. Children at the same time are a second proposal.
- **Learning the call.** Learning builds each task inside one repository and does not see that work in one repository led to work in another. To learn a call into another repository it must notice that hand-off: in one session, a task in the first repository stops, a task in the second starts from its result, and the first then continues. The proposal for learning is to add the call block only when the same hand-off is seen in at least two tasks, the rule that already applies to workflows. Until then a person writes the call block, in a hand-written workflow or in a learned workflow's file.
- **The scripts of a child's script blocks in the parent's drawing.** The parent's drawing shows such a block; the script's text opens in the child's own run.
- **A parent without a container while it waits.** The parent's session is in its container, so the container stays. Its memory limit is a limit, not a reservation, and a waiting container uses little.

### Decisions of the owner

1. **Inputs.** The parent's model writes the child's inputs at the call block (rule 8). Setting them correctly in the first request is too hard. Permissions stay with the request (rule 7).
2. **Failure.** A call block can have an optional arrow for a child that did not succeed (rule 11).
3. **The ref of the child.** The default branch, unless the call block names another (rule 4).
4. **A home for work without one.** One of the repositories is chosen. No workflow without a repository.
5. **Run places.** A waiting parent and its child each use one (rule 3).

### The first real use: GifGun

These exist: `gifgun-online-agent` is saved in Settings → Repositories with its own `.draken/environment.json` and a credentials file that holds only its own GitHub account; that repository has a workflow "apply a generated editor contract and release the native Agent"; the `gifgun-online` workflow calls it when the contract changed, then pins the release. The two GitHub accounts have no access to each other's repository; the generated contract files reach the Agent run through rule 6.

### Evidence from a real run

Unit tests cover each rule's mechanics with stand-ins for Docker and the model. The table says which cases a real run has also shown: real Docker, a real model, two trial repositories with different images and different credentials files, started from the Inbox. No GitHub was used, so a release from one repository that another then pins is not shown yet.

| Case | Required result | Shown by a real run |
|---|---|---|
| A change in one repository that needs work from another | One thread. The child runs in the second repository with that repository's image and credentials file, with inputs the parent's model wrote; the parent continues with the child's report and reaches its end | Yes: the parent ran on Node 24 and the child on Node 22, each read its own repository's value from its credentials file, and the parent's last block held the child's report word for word |
| The child reads a file that only the parent's checkout has | The file is not committed or pushed. The child copies it; the parent's file and the child's copy have the same checksum; the child cannot write to the parent's files; the parent's credential value is in no file the child can read | Yes: a file with a random value made in the parent's run; writing failed with "Read-only file system"; the credential value was in the parent container's environment and in no file of its volume |
| The child asks a person | The question is in the parent's thread; the answer continues the child, and then the parent | Yes |
| The child is blocked | The parent ends as blocked with the child's reason; both keep their changes; a reply continues both | Yes: after the reply the parent continued its earlier run, and the child continued its own earlier run from its changes |
| Cancel in the thread | Parent and child stop; no container is left | Yes |
| The parent's model cannot give a required input of the child | The call block fails with the model's reason; no child starts | Not yet (unit tests only) |
| The request does not allow an outside action of the child | The child stops at that block and says which action was not allowed; nothing was published | Not yet (unit tests only) |
| A release from another repository on GitHub | The parent pushes, the child releases with its own GitHub identity, the parent pins that release | Not yet: waits for the first GifGun change that alters the editor contract |

## 11. Plans

**Status: the first version is built** (`src/plans/`, the Plans page). A plan is asked for on the Plans page. Asking for one in chat or in an Inbox message is not built yet, and neither are the other parts under "Not in the first version". The evidence table at the end says what a real run has shown.

### The problem

Draken can do a piece of work: choose a workflow, run it, across repositories when needed, and report. For a large feature that is not enough. The decisions (how to split the work, in what order, which approach, what is left out) are made inside runs, and the person sees them afterwards. To see them before, the person must talk it through in chat or in Inbox threads for a long time, and nothing holds the result.

A software factory needs three parts: (1) research, (2) a proposal in small parts that a person reviews and approves, (3) execution. Draken has part 3, and the Inbox as the place to talk. Parts 1 and 2 have no home.

### Words

- A **plan** is Draken's proposal for one large request: what will be done, in which parts, in which order, and why.
- An **item** is one part of a plan. It is small enough to read and judge in a minute or two. One item is done by one saved workflow. (A "block" stays what it is: a step inside a workflow.)

A plan has as many items as the work needs; there is no fixed number. The research is told the aim: each item must be easy for a person to review on its own, before it runs and after, so a large feature has many small items and a small one has few. It is told when to split an item (it joins different behaviours, it changes parts of the code that are really separate, it carries unrelated decisions) and the usual shape: a shared part first when there is one, then each behaviour, then delivery. It is also told where to stop: an item is never split below what the code separates. One change in a shared component that shows in several places is one item; no switch, restriction or temporary code is planned only to make an item smaller or to hide finished work until a later item; every item leaves the code in a state someone would choose on purpose; more items is not better. (A real plan had built a login control for one of two pages that share a component, with a restriction to keep it off the other page, and four later items to take the restriction away.) Size is about review, not about how much one run can do: a run can do a great deal. Different items can use different workflows in different repositories.

```
Plan "Add feature X"
 ├─ Item 1 → Inbox message → workflow A (repository 1) → runs
 ├─ Item 2 → Inbox message → workflow B (repository 2) → runs
 ├─ Item 3 → Inbox message → workflow A again, other inputs → runs
 └─ Item 4 → Inbox message → workflow C (merge and verify) → runs
```

### What is new and what is reused

New: the plan itself (its record, its page, its link), the research that writes it, and approval before anything runs.

Reused, unchanged:

- **An item that runs is an Inbox message.** A message already has what an item needs while it runs: a thread, one workflow with its inputs and allowed outside actions, runs, questions, continuing after a reply, cancel.
- **The research is a Factory run** in the repository's container, with the tools every run has and no outside action allowed. Its cost and its record are kept like any run's.
- **Earlier evidence** comes from the history search that chat uses (`src/evidence/`).
- **Work in several repositories** inside one item is a call block (section 10).

### The life of a plan

1. **Ask.** On the Plans page the person writes what should be planned (New plan) and, when Draken works in several repositories, chooses the one the plan is for. (Asking in chat or in the Inbox, with Draken choosing the repository, is not built yet.)
2. **Research.** Draken searches the history for what was decided and done before on this subject, and starts a research run in the repository. The run reads the code and gets: the research instruction, the repository's `AGENTS.md`, the request, the evidence found, and the saved workflows of every repository with their purpose, inputs and outside actions. It changes nothing that is kept and publishes nothing: it has no outside action, it is not given the repository's credentials file, and its copy of the repository is thrown away when it ends. It may edit that copy to try things and to make drafts. Its result is the plan.
   - **What the run is given to read**, as files in a folder of its container: the history that was found, the saved workflows under short names (W1, W2, …; it never sees their IDs), and the plan check.
   - **The run writes the plan as files**, one for each item, and runs the plan check on them until it reports no problem. The check in the container is the same code that Draken runs afterwards.
   - **Pictures for items that change what a user sees.** A change to a screen cannot be judged from words. When the repository says how to build and run the application and how to take a screenshot, the run makes a quick draft of such an item in its copy (the appearance only, in its real place, with no working logic), takes a screenshot and names the picture in the item. Draken keeps the picture files with the plan, under names made from their content, and the plan's page shows them on the item, marked "Draft made during research, not the result". A repository that does not say how gets a plan without pictures that says so. The run of every plan item is told that the person approved the item in the plan, and that this approval is the acceptance its inputs may ask for; research is told not to write acceptance conditions a run cannot check. (In the first real plan the publish item asked for "human acceptance", its run searched the pull request for it, found none and refused to merge, although the person had just approved the item.) The run that later builds the item is given these pictures (as files it can read) and is told that its result must look as finished as the draft: it looks at the drafts first, and before it ends it takes screenshots of its real result and compares them with the drafts. (In the first real plan the runs were not given the drafts. The controls they built worked and looked unfinished, and nothing noticed: every check was about behaviour.) Pictures of the finished work for the reviewer of a pull request are not Draken's: they belong to the workflow and the pull request.
   - **It reads what is published.** The research, and later each item, start from the branch as it is at the repository's address (fetched with the repository's credentials file), not as this machine's folder last saw it.
   - **The research instruction is Draken's own**, the same for every repository, so a plan can be asked for with no setup. It says what a plan is, what an item must contain, and the aim that each item is easy to review.
   - **The plan's words are for a person.** The instruction says who reads each field. The person who approves reads the title, what, the decisions, done when, the picture captions and the plan's summary, what it left out and what it could not find out: these are short, in everyday words, about what a user would see, without the code's internal names or lists of cases. The run reads the inputs: everything exact and technical goes there, and the page keeps it closed. Draken's own rule for plain words, the one its chat answers follow, is given to the research run, and the repository's rules about writing apply to the plan's text too. Nothing checks the length; the instruction says what is wanted.
   - **`AGENTS.md` is given to the research run by Draken**, from the root of the commit it reads, in its first prompt. An ordinary run gets no instruction file on its own (a workflow tells it to read one); research must not depend on that, because the repository's rules decide how work is split, checked and released. A repository without `AGENTS.md` is researched without it, and the plan says so. The instruction also tells the run to read the documents that `AGENTS.md` points to when they matter for the request.
3. **Propose.** When the run ends, Draken checks the plan's form (below) and saves it. The plan's page shows it. A plan that fails the check is not saved; the page says why, and research can be started again.
4. **Review.** On the plan's page the person reads each item and approves it, changes its text, removes it, moves it, or writes a note for Draken to revise it. Nothing runs before an item is approved.
5. **Execute.** Approved items become Inbox messages, one at a time, in the plan's order. Each has its workflow, inputs and allowed outside actions fixed by the approved item; no workflow is chosen again.
6. **Track.** The plan's page shows every item's state from its thread: proposed, approved, waiting, running, needs you, done, blocked, removed. Questions and replies stay in each item's thread, and the page links to it.
7. **End.** A plan is done when every item that was not removed is done. A person can stop a plan at any time; items that did not start then do not start.

### What an item says

| Field | Content |
|---|---|
| Title | A few words |
| What and why | What this part does and why it is needed, in plain sentences |
| Decisions | Each choice Draken made for this part, the other choice it did not take, and the reason. This is what a person cannot see today |
| Repository and workflow | Where it runs and which saved workflow does it |
| Inputs | The values that workflow gets |
| Outside actions | Which of the workflow's outside actions this item would allow (for example: open a pull request, merge, release) |
| Starts from | The default branch, or the result of an earlier item (rule 7) |
| Depends on | The earlier items that must be done first |
| Done when | How a person can tell that it worked |
| Evidence | Links to the earlier sessions and the code places the item relies on |
| Pictures | For an item that changes what a user sees: screenshots of a draft made during research, each with what it shows |

The plan also has, once for all items: the request as understood, what is not in the plan and why, and what the research could not find out.

### Rules

1. **Nothing runs before approval.** The research run has no outside action. An item starts only after a person approved that item.
2. **Approval is per item.** One button approves all proposed items. Approving an item also allows the outside actions that the item lists, and no others.
3. **One item, one workflow.** Work that needs two workflows is two items. A workflow can call others, as today.
4. **Only saved workflows.** The research gets the saved workflows and uses them. A part of the work that no saved workflow can do is an item marked "no workflow for this"; it says what is missing and cannot be approved until a workflow exists. Draken does not make up a procedure.
5. **In order, one at a time.** An item starts when the items it depends on are done and no other item of the plan is running.
6. **The plan is checked against what happened.** Before an item starts, Draken compares it with the reports of the items that are done (one model call, no run). When the item still holds, it starts. When it does not, Draken proposes the changed item, says what changed and why, and waits for approval. Draken never changes an approved item without asking.
7. **Where an item starts.** Every run starts from a new copy of the repository, so an item that builds on an earlier item must get that item's work. There are two ways, and the plan says for each item which one it uses: it starts from the default branch, so the earlier item's work is merged before this item starts (small pull requests, one merge for each; where a merge deploys, a feature can be live before it is complete); or it starts from the branch that the earlier item pushed, so the items stack and one pull request at the end holds them all (nothing is live before the end; the last pull request is large). The research chooses for each item from the repository's rules. It is told that starting from an earlier item's branch works with every saved workflow, and that where a merge deploys or publishes, an unfinished feature is not delivered piece by piece: its items are stacked on one branch with one delivery item at the end, unless a piece is complete and useful on its own. (The first real plan after items were made small proposed a merge, and so a deployment, after each of ten items; this is why.) The person sees the choice on the item and can change it before approving.
8. **A blocked item stops the plan there.** Later items wait. The person can: start the item again as it was approved (the same workflow, inputs and allowed outside actions, in a new Inbox message, from the start; no model chooses anything); reply in the item's thread, which continues from what that run already changed and chooses a workflow for it again, as for any message; ask for a revised item; or remove it.
9. **Revising.** A note on an item asks Draken to revise it: a new research run that starts from the saved plan and the note. An item keeps its short name (key) through revisions. One that did not change keeps its approval, in whatever order its fields were written, and keeps its pictures without their being made again; a changed or new one waits for approval; one that is no longer in the plan is removed; one whose work started is left as it is. An item whose work ended without success can be revised too: it is taken back and proposed again, and its earlier thread stays in the Inbox. The person can also change an item themselves (its text, its inputs, what it allows, where it starts) or move it; a change that would make the plan wrong is refused with its reason.
10. **A plan is a saved result.** The page shows it from the database. Opening it starts no work, asks no model and reads no session file. The plan holds text that Draken wrote and pointers to sessions, never copies of session content.
11. **Cost is shown.** The research run, each revision and each check before an item have their cost on the page, with the cost of each item's runs and the total.
12. **Plans are listed.** A Plans page lists them with their state; the Inbox shows on a message which plan and item it belongs to.

### The form of a plan that Draken checks

The research run returns the plan as data. Draken refuses a plan when: it has no item; an item names a workflow that is not saved, or is disabled, or belongs to another repository than the item says; an item gives inputs the workflow does not declare, or leaves a required one empty; an item allows an outside action the workflow does not have; an item depends on a later item or on itself; a decision has no reason; an item names a picture that is not there or is not a PNG, JPEG or WebP image. The research run has this check itself and repairs its plan until the check passes; Draken checks once more when the run ends and saves nothing that fails.

### How this differs from a foreman

A foreman that directs several workers was considered before and not adopted. A plan is not that:

- It proposes; a person approves each item before it runs.
- It makes no decision while work is going. When what happened differs from the plan, it proposes a change and waits (rule 6).
- Every item is one ordinary workflow run, with the permissions the person approved.

If a later change lets the plan start or change work without a person, it has become the foreman, and that needs its own decision.

### Not in the first version

- **Several items at the same time.**
- **Research in several repositories.** The research run reads one repository. For a feature in two, the plan is made from one of them; for the other it uses its saved workflows and the history, and says what it could not read. Reading the other repository can later be a call block from the research run.
- **Plans that write workflows.** Missing workflows are named (rule 4), not created.
- **A research instruction of the repository's own.** The instruction is Draken's. A repository shapes its plans through its `AGENTS.md` and its saved workflows.
- **Asking in chat, voice or the Inbox.** A plan is asked for on the Plans page. Recognising "plan this" in a conversation or a message, and answering with the plan's address, comes next; it changes the prompts that decide what a message asks for, so it is tested against a real model on its own.
- **Searching the history again for a revision.** The history is searched once, for the first research. A revision starts from the saved plan.

### Decisions of the owner

1. **Approval.** Per item, with one button for all proposed items (rule 2).
2. **When what happened differs from the plan.** Draken checks each item before it starts and asks when it changed (rule 6).
3. **Order.** One item at a time in the first version (rule 5). With no fixed number of items a long plan takes long this way; items at the same time are the first thing to add after it.
4. **No workflow for a part.** The item is marked and waits; Draken does not make up a procedure (rule 4).
5. **Several repositories.** Research reads one repository in the first version and says what it could not read.
6. **Where an item starts.** The plan says it for each item, and the person sees and can change it before approving (rule 7). Neither "every item ends merged" nor "one pull request at the end" is fixed for all plans; the right one depends on the repository and on the item.
7. **Revising.** A note on an item starts a new research run from the saved plan and the note (rule 9).
8. **The research instruction.** Draken provides it. The repository's `AGENTS.md` is given to the research run with it.
9. **Number of items.** Not fixed. The research is told that each item must be easy for a person to review.

### Evidence from a real run

Tests show the form checks, the order, approval, revision and the page. They cannot show that a plan is good. Real runs so far (a second Draken instance from the branch, real Docker, a real model) used a small trial repository with its own `AGENTS.md`, two saved workflows and an address to push to. A real feature of the owner's, in the owner's repository, has not been planned and carried out yet.

| Case | Required result | Shown by a real run |
|---|---|---|
| A feature in one repository | The plan follows the repository's `AGENTS.md`. Its items are small and in a sensible order; each names its workflow, inputs and outside actions; its decisions name the other choice and the reason | Yes, on the trial repository: "two new options, then into main" became three items (first option, second option stacked on the first one's branch, one merge), following the repository's rule of one behaviour for each branch. It named a choice the request had left open (what the two options do together) as a decision |
| Research is honest about what it cannot see | It says so instead of guessing | Yes: asked to change a feature that was not in the commit it read, the plan said that the feature was absent and that the item could not be done until it exists |
| Approve some, revise one | The revised item changes; approved items stay approved; nothing ran before approval | Yes: a note changed one item's decision; the other item kept its approval |
| Execute | Each approved item becomes one Inbox message with the fixed workflow, inputs and permissions; items run in order; the page shows each state and the total cost | Yes: three items ran in order, the second from the branch the first pushed, the third merged into main; two checks before items found that they still held |
| Evidence from history | At least one item relies on something decided earlier and links to that session | Partly: an item linked to earlier work found in the history. Not yet with the owner's real history |
| What happened differs from the plan | Before the next item starts, Draken proposes the changed item with its reason and waits | Not yet (unit tests only) |
| A part with no saved workflow | The item says what is missing and cannot be approved | Not yet (unit tests only) |
| A blocked item | Later items wait; a reply in the thread continues it; the page shows it | Not yet (unit tests only) |
| A real feature of the owner's | The owner can judge each item without opening the code, and the result is what was approved | Not yet |
