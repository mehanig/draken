# Factory: saved workflows, one execution session

See [the Factory plan](factory-plan.md) for the product design. Discover → enrich during preparation → save → display → run the selected workflow. Opening Factory reads persisted workflow presentation and enrichment from the database only. It does not reopen historical sources, check their current validity, reconstruct task membership or start model calls. Run uses saved guidance, concrete workflow-defined inputs and the selected repository ref; it does not regenerate enrichment.

## Create from the current sync conversation

Version 0.13.0 supports requests in the existing text chat or native voice call, such as “Make a workflow from that parser fix, ending at a review-ready PR.” No separate chat or creation switch is needed. This capability is not available in 0.12.0.

The existing evidence planner recognizes the current user's request and selects permitted originals across sessions. Shared process validation reconstructs the task; current-user changes to scope/endpoints stay separate from historical facts. One task is enough and is labelled **Derived from one task**, not recurring practice. If the task is ambiguous or its method cannot be established, the conversation asks for clarification or reports missing evidence instead of saving a generic template.

The operation checks existing workflows, saves or reuses a discovery, then prepares enrichment under the same turn's invocation allowance. The reply contains a Factory link and the real preparation state. Creating a workflow never runs it. A failed enrichment retains the discovery and attempt; use Factory's existing retry button. Status reads, transport retries and repeated native history callbacks do not start creation again.

Text and voice share the same application operation. Native history lookup remains read-only; only an actual user turn can initiate creation, and voice receives a separate application result. Stop, a new voice turn and call end cancel owned work without deleting committed discoveries or paid-call records. Conversation usage is recorded separately from briefing-preparation cost. No unrelated background-learning error is cleared.

## Start a saved workflow from chat or voice

Ask in chat or voice to run a saved workflow, giving the branch or commit, any required inputs and the delivery scope. For example: “Run the implementation workflow on feature/chat-launch; validate only, do not deploy.” Draken asks a question if a detail is missing or more than one workflow fits.

Text and voice both use `src/factory/start-from-chat.ts`, which picks a workflow from the saved catalog and calls the same start operation as the Run button. The final model makes the answer/create/start/clarify decision for each user turn and picks the workflow, using the conversation's call allowance. The reply contains the run ID and a Factory link; an accepted run is not a finished run. Each attempt is saved in `workflow_launch_requests` (without the login token), so a repeated delivery does not pay for selection again or start a second run.

Runs have no model-call limit unless one is set in Factory → Execution settings.

Stop or a newer turn before launch cancels the request. After launch, closing the chat or call does not cancel the run; use Factory's Cancel button.

## Background task reconstruction

The development version after 0.14.0 reconstructs historical tasks before comparing reusable workflows. The preparation model uses concrete task details and verified originals to join fragments across chunks or sessions, or distinguish separate attempts in the same session. Uncertain assignments are retained without treating them as independent examples. Different task IDs alone do not prove independence: matching requires a reconstruction that considered the other task's member fragments and kept them separate. Tasks missed by the candidate window are not assumed to be different. One task still does not establish recurrence.

Reconstruction uses the configured final model with the existing background owner, invocation allowance and cancellation. It considers up to 24 candidate groups and 64 fragments per request, admitting only groups that fit the model's existing input limit and never truncating an existing group's membership to make it fit. It sends up to 12 original excerpts for the new fragment and 2 short excerpts per candidate, prioritizing cited boundaries and user records, and keeps each request under about 32,000 tokens; long excerpts show their start and end and mark the omitted middle. Candidates' step data is always included. Omitted-record counts are supplied to the model. When reconstruction needs original excerpts, it reads them through stored pointers. Permission checks after inference use current metadata, including uncited context and unselected candidates, without reopening the same original text. Reads of prepared task inputs reuse stored fragments and reconstruction results rather than replaying their old prompts or checking original bytes again. Saved task revisions retain their source links for evidence preparation. Displaying saved workflows does not recheck those links. New continuation fragments can extend or join tasks without rewriting earlier revisions. A response that would partially split an existing task fails visibly and retains its output rather than silently changing the old membership.

Completed legacy fragments and existing proposals are not automatically reprocessed or consolidated by this change. Matching against existing workflow identities and cleaning up old duplicate proposals remain separate work. Opening Factory and running a workflow do not reconstruct tasks or start preparation.

## Workflow graphs

Rules: [Factory plan](factory-plan.md), section 4. Reasoning and trials: [proposal](proposals/workflow-graphs.md).

**Learning.** Background preparation learns a graph for each workflow Factory shows that has none, after enrichment, from saved task records only and with the final model. One call groups the tasks' steps into blocks; it may make a block that calls another saved workflow of the same repository. Draken counts how tasks moved between blocks, separating tasks whose start and end were recorded from cut-off ones, and a second call draws the main and optional arrows with those counts. Optional arrows are for repeated or clearly needed moves; arrows for stopping or reporting failures are not drawn, because every run block can stop on its own. One request handles at most 250 steps: grouping sees the workflow's original tasks and its most recent others up to that size, and the rest are placed into the blocks afterwards in batches. A workflow created from a conversation learns its blocks in the same turn. A graph that fails the checks is a recorded preparation failure; it waits for Retry and does not block other work.

**Factory** draws each graph with Graphviz from the saved graph; optional arrows taken by at most one past task are hidden until **Show all arrows**. Steps, block text and guidance fold under **Steps and guidance**.

**Files.** Each workflow is a DOT file in `~/.draken/workflows/<repository>-<path hash>/<workflow>-<id>.dot`. Each attempt is a row in `workflow_graphs` (kind `learn`, `rebuild`, `update` or `edit`) with the model outputs, the evidence counts, the graph Factory shows, the file path, its SHA-256 and the reason for the change. Evidence counts stay in the database, so new evidence alone does not rewrite the file.

**Keeping current.** When matching reuses a workflow's identity for a new task, the next preparation places that task's steps into the existing blocks (one call). If every move is already an arrow, nothing changes except the counts. Otherwise a second call adds the smallest change: new blocks and optional arrows only, with its reason, saved as a new revision of the same file. **Relearn blocks** in Factory queues a rebuild from all saved tasks at the next preparation.

**Skills.** When history shows a pi skill call, models see `Used skill "X" (path)` instead of the skill's instructions; saved text and pointers are unchanged. Blocks list the skills their steps used (`draken_skills` in the file; shown on the block in Factory). At run start the workspace script finds them: project skills in the repository's `.pi/skills`, `.claude/skills`, `.agents/skills` and `.codex/skills` first, then skills pi has installed (its resource loader: global and package skills). It records their sources in `work/skills.json`, copies each skill's folder (or single file) to `/workspace/skills/<name>` (read-only for the file tools), and gives the skill to the block that uses it, once per session. A skill that is neither in the repository nor installed for pi stops the run before it starts, with a message saying to install it for pi or add it to the repository.

**Hand edits.** The file can be edited. When a run next starts, Draken reads it; a changed file is checked and saved as a new revision (`Edited by hand`), and a broken file stops the run before it starts with the reason. Factory itself never opens the files.

**Running.** A run requires learned blocks, like it requires enrichment. It copies the workflow file (and any called workflows' files) into the run folder and resolves calls into one graph. The agent session gets the enrichment and inputs with the first block, then one block per prompt. Each block ends with its status, the chosen next block and, for an optional arrow, why. Every block can also choose **Stop and report**, which ends the run as blocked with its reason. Draken accepts only the graph's arrows, stops at a block that answers outside them or not as JSON, and ends the run as blocked after the 4th visit to the same block. Outside-effect blocks are offered only if the run allows them: checkboxes in the Run form, or the actions the chat request authorizes. If the next main block is an action the run does not allow, the agent can stop at Done there. Each block appears as a run stage, and its answer is saved as `work/agent/block-<n>-<id>.json`.

## Execution

The host creates a Docker workspace from the selected committed revision and its reachable Git history. The revision and its history are written as one Git pack file in the run's folder (`source.pack`), which the container reads through a read-only mount; a repository of any size can be copied, and nothing the size of the repository is held in memory or sent in a message. The run's changes are collected by comparing its files with that commit directly, without storing a second copy of them. They are written straight to `changes.patch`, and a run that continues another reads that file through a read-only mount, so the changes of a run can be of any size too. Dirty/untracked host files, host Git configuration, hooks and credentials are not copied. Committed filenames are not filtered. Submodules and LFS declarations are not rejected: the workflow can initialize/fetch their content using ordinary Git tools, its configured remote and credentials.

The committed `.draken/environment.json` names a Docker image, optional setup commands and optional suggested checks. The image is any image name, with a tag (`node:22`) or a digest. Draken uses the copy already on the machine and downloads the image only when it is not there, so a tag changes only when you run `docker pull` yourself. Each run saves the ID of the image it used in `image.json`. Draken's own file uses Microsoft's Playwright image (Node 26 with Chromium, Firefox and WebKit installed), so runs can execute the browser tests; its Playwright version must match `@playwright/test` in `package.json` (1.64.1). The SQLite addon is downloaded prebuilt because the image has no compiler. Setup runs before the agent. **Checks, review, repair and delivery belong to the workflow**, not a fixed host-side baseline/patch-verification sequence. The agent receives the suggested checks and decides how they apply. Required checks must precede dependent delivery actions.

One Pi session executes the complete user-approved workflow, one block at a time. Pi itself runs inside the container, next to the checkout, and uses its own read/write/edit/bash tools there; Draken does not forward tool calls and there is no host fallback. When the model provider refuses a request as overloaded before doing any work (no output, no cost), Pi sends it again: up to 8 times, waiting 5, 10, 20 and 40 seconds and then 60 seconds each time, a little over five minutes in all. Each refusal is recorded as a refused call that costs nothing. Any other failed request is not sent again, because what it used is not known, and the run stops with the provider's message.

- **Pi in the image.** The first run builds an image with Pi on top of the environment's image (`npm ci` from `runtime/factory-pi`, which pins the exact Pi version). That build downloads Pi from npm and needs Node 22.19 or newer with npm in the base image. Later runs reuse it. `npm run factory:pi -- <version>` changes the pinned version; the next run builds the new image by itself.
- **Model login.** The container gets only the provider's current access token, written into its temporary storage. It works for about an hour. Pi on the host keeps the refresh token and refreshes as usual; Draken writes each new access token into the running container, and the session picks it up. Code in the container can read that access token. The provider must be signed in to pi with OAuth (`/login`); an API-key login is refused with that reason.
- **Records.** The agent's accounting, block results and session are written straight into the run's folder and into `draken-factory/<run-id>/` among the pi sessions. Both folders are mapped into the container and stay closed to other users; `setfacl` gives Draken's user and the container's user access.

Any repository file may be edited, including tests, manifests, scripts and CI. Ordinary Git, HTTP, npm and other installed clients can push, create PRs, publish or deploy when those actions belong to the selected workflow. No action catalog or special PR/release executor exists.

The container uses normal Docker bridge networking, without application domain, destination or HTTP-method filters. Rootless Docker, non-root/read-only container roots, dropped capabilities and CPU/memory/PID limits remain. The repository volume and temporary directory are writable. The only host folders mapped in are the two that hold this run's records; other host files and the Docker socket are not. Containers share the host kernel and volumes have no disk quota. Network access can transmit repository data and reach services available through Docker.

## Saved execution history

Runs appear under their workflow in Factory, with status, stages and View log. Run files are in `~/.draken/factory-workspaces/<run-id>/`.

Runs and workflows are matched to the repositories saved in Settings → Repositories by their canonical paths. Runs of a repository that was removed from that list are no longer shown; their files stay. Older runs without a saved path use the path from their source snapshot or workflow. History and logs stay visible when Docker or the agent is unavailable.

## Repositories

Set in Settings → Repositories and saved in the database. Factory runs workflows in each repository listed there.

- **Folder**: the Git repository on this machine. A folder inside it, a symlink to it or one of its worktrees is the same repository.
- **GitHub address**: optional. It is configured as `origin` inside the workspace, and the GitHub connector reads the repository's issues there. Use a credential-free URL. Host Git configuration is not copied.
- **Credentials file for the agent**: optional private Docker-format environment file, explicitly supplied to the task container. Use it for workflow credentials and configuration, such as `GH_TOKEN`, registry settings or Git identity. Bash inherits the container environment. The host's ambient environment is not forwarded. Container inspection receipts omit environment values. Tools can use these credentials, so supply only credentials appropriate to the approved work; do not print them in command output.
- **Credentials file for script blocks**: optional private Docker-format environment file given only to the containers that run a workflow's script blocks, never to the agent's container. Put a credential here, and not in the agent's file, when only fixed scripts should be able to use it.

Only the paths of the two files are saved; their contents are read by Docker when a run starts. Each run gets the address and files of its own repository.

`DRAKEN_WORKSPACE_REPO`, `DRAKEN_WORKSPACE_REMOTE`, `DRAKEN_WORKSPACE_ENV_FILE` and `DRAKEN_WORKSPACE_SCRIPT_ENV_FILE` are no longer settings. A repository named by them before the upgrade is copied into Settings → Repositories once.

## Host configuration

- `DRAKEN_DOCKER_BIN`, `DRAKEN_DOCKER_HOST`: Docker CLI and local rootless socket.
- `DRAKEN_FACTORY_PI_SDK`: `dist/index.js` of the pi SDK installed on this machine. Draken uses it to keep the model login fresh and to find installed skills; any version with `ModelRuntime.getAuth` works. The agent itself runs with the Pi in the run image.
- `DRAKEN_FACTORY_PI_RUNTIME`: optional folder with a `package.json` and `package-lock.json` to install into run images instead of the packaged `runtime/factory-pi`.
- `setfacl` (package `acl`) and an entry for Draken's user in `/etc/subuid`, which rootless Docker already requires.
- `DRAKEN_GITHUB_TOKEN`: optional token the GitHub connector reads issues with. Without it the connector uses the GitHub CLI's sign-in of the server's user (`gh auth token`). It is used by the server only and is not given to runs.
- Model selection uses the normal final model: `DRAKEN_PI_FINAL_MODEL`, then `DRAKEN_PI_MODEL`, then `openai/gpt-6-astra`.

The `.draken/environment.json` file remains required on the selected commit. Missing tools or credentials are specific prerequisites to report, not unsupported Factory action types. No automatic image inference or credential discovery occurs. The execution scripts and the pinned Pi manifest are included in the package file list; execution still requires the above configuration.

## Public websites and orders

A workflow with a publish block can put a website online. Set these for the server and restart it:

- `DRAKEN_SITES_PORT`: port of the public listener, for example 40380. It listens on 127.0.0.1 and serves published sites and orders only. Unset means off.
- `DRAKEN_SITES_ADDRESS`: the address of a site, with `*` for its name. With `*-draken.example.com` the site `cafe` is at `cafe-draken.example.com`, and the listener answers no name without `-draken`.
- `DRAKEN_SITES_DIR`: optional folder for the sites; otherwise `sites/` in the data directory. One folder is one site. Delete a folder to take its site down.
- `DRAKEN_ORDERS_ORIGIN`: optional website, such as `https://example.com`, whose form may send orders: a `POST` to the site name `orders`, such as `https://orders-draken.example.com/`, with JSON `name`, `wish` and `contact`. An order is an Inbox message that waits for Approve.

With Cloudflare Tunnel on the same machine, add the public hostname `*.example.com` to `http://127.0.0.1:<DRAKEN_SITES_PORT>`. A wildcard stands for a whole label, so Cloudflare cannot match `*-draken` itself; Draken answers 404 to every other name. A name with a DNS record of its own keeps that record, now or later. If the dashboard makes no DNS record for the wildcard, add a proxied CNAME `*` to `<tunnel id>.cfargotunnel.com`. **Never point a public hostname at `DRAKEN_PORT`.** Cloudflare's free certificate covers `*.example.com` but not `*.works.example.com`; that needs its Advanced Certificate Manager.

## Results and ownership

The agent records checks and external outcome evidence in its session and reports `completed` or `blocked`. A missing PR, publication or other required endpoint is not completion merely because local tests pass. Same-session review is self-review, not independent review. A blocked result remains blocked in the run and stage display.

After execution/cancellation, the supervisor stops the task container and collects a binary patch using fresh Git metadata and a read-only mount. This preserves committed and uncommitted task edits relative to the starting commit; it is a receipt, not a second acceptance stage. There is no protected-filename rejection or automatic post-session verifier. External actions already performed are not undone by cancellation, and unknown outcomes must be inspected before retrying them.

Source consent/revocation is checked when a run starts, each time the agent starts a block, and before serving saved source-derived content; a run that is no longer allowed is stopped. Requests are durable and idempotent. One execution owner prevents overlapping runs and blocks starts when cleanup is uncertain; legacy receipts remain retained. Cancellation asks the agent to stop, so it records what it has, and removes the container if it has not ended in 15 seconds. Failed collection retains the volume for inspection.

Provider requests are reserved durably and reconciled with usage; unknown usage is not zero. Automatic retries, compaction and cache warming are disabled. By default a run has no model-call limit and no overall time limit; Execution settings can set an optional call limit, saved with each new run. Use Cancel in Factory to stop a run. Setup commands keep their four-minute limit; the agent's own commands follow Pi's bash tool. Container resource limits remain. Preparation has separate accounting; no background learning error is cleared implicitly.

## Preparation and compatibility

Saved enrichment belongs to the discovery revision, host-policy version and prompt revision. Host policy v4 removes the old publication/file bans and fixed checking sequence. Prior enrichment must be explicitly prepared under the current policy; old rows and failed paid attempts remain intact. Run never silently refreshes enrichment or reruns an earlier execution.

Normal preparation and explicit enrichment use the existing owner, source checks and accounted model callback. Discovery observations and model-added guidance remain separate. Real execution sessions can enter normal history ingestion only under ordinary source consent; agent claims are not automatically verified outcomes.

## Implementation and tests

- `src/factory-enrichment/`: portable contracts, saved guidance validation and task binding.
- `src/factory/`: discovery/enrichment persistence, source checks, run settings and ownership.
- `scripts/factory-workspace.cjs`: snapshot, images, container, model login, starting the runner, patch collection and cleanup.
- `scripts/factory-workspace/runner.cjs`: runs in the container: the Pi session, the graph walk and accounting. `worker.cjs`: checkout/setup and patch collection, also in the container. `host-pi.cjs`: login and skill lookups with pi on the host.
- `runtime/factory-pi/`: the Pi version installed into run images.

The former checks-only CLI, baseline/fresh-verification runner, filename classifier and snapshot file-type bans have been removed. Tests cover ordinary networking, configured environment propagation without ambient host secrets, Git history/remote setup, edits to formerly forbidden files, blocked outcomes, source checks, accounting, cancellation and patch retention. `tests/factory-pi-contract-live.cjs` runs the runner against the real pinned Pi with scripted model answers; `tests/factory-agent-live.cjs` runs the whole path in real Docker with a stand-in Pi. Neither is in CI, and neither establishes real model task quality. Claim an external endpoint only when a real run supplies its evidence.
