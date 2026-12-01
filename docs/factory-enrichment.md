# Factory: saved workflows, one execution session

See [the Factory plan](factory-plan.md) for the product design. Discover → enrich during preparation → save → display → run the selected workflow. Opening Factory reads persisted workflow presentation and enrichment from the database only. It does not reopen historical sources, check their current validity, reconstruct task membership or start model calls. Run uses saved guidance, concrete workflow-defined inputs and the selected repository ref; it does not regenerate enrichment.

## Create from the current sync conversation

Version 0.13.0 supports requests in the existing text chat or native voice call, such as “Make a workflow from that parser fix, ending at a review-ready PR.” No separate chat or creation switch is needed. This capability is not available in 0.12.0.

The existing evidence planner recognizes the current user's request and selects permitted originals across sessions. Shared process validation reconstructs the task; current-user changes to scope/endpoints stay separate from historical facts. One task is enough and is labelled **Derived from one task**, not recurring practice. If the task is ambiguous or its method cannot be established, the conversation asks for clarification or reports missing evidence instead of saving a generic template.

The operation checks existing workflows, saves or reuses a discovery, then prepares enrichment under the same turn's invocation allowance. The reply contains a Factory link and the real preparation state. Creating a workflow never runs it. A failed enrichment retains the discovery and attempt; use Factory's existing retry button. Status reads, transport retries and repeated native history callbacks do not start creation again.

Text and voice share the same application operation. Native history lookup remains read-only; only an actual user turn can initiate creation, and voice receives a separate application result. Stop, a new voice turn and call end cancel owned work without deleting committed discoveries or paid-call records. Conversation usage is recorded separately from briefing-preparation cost. No unrelated background-learning error is cleared.

## Start a saved workflow from chat or voice

Development change after 0.15.5: explicitly request a saved workflow, its branch/ref, required inputs and delivery scope in the existing conversation. For example: “Run the implementation workflow on feature/chat-launch, with these acceptance criteria; validate only, do not deploy.” Missing details or ambiguous workflow choices produce a clarification. A complete explicit request needs no additional confirmation.

Text and voice share `src/factory/start-from-chat.ts`, which selects from saved Factory records and invokes the same start operation as the Run button. It does not search original history to select a saved workflow, create/enrich another workflow, change the configured repository, or expand execution scope. Normal chat/call readiness and authenticated Factory/Docker/Pi configuration still apply. Actual user turns require an explicit answer/create/start/clarify decision from the configured final model. Asking to do engineering work can select a workflow without saying the word “workflow”; saving a reusable procedure is a separate action. Missing or invalid decisions fail rather than silently becoming history questions. Action recognition and workflow selection use the conversation allowance, with no additional routing call; evidence selection remains on the summary model. The execution session retains its existing separate allowance.

The application returns the actual run ID, status and Factory link. Starting is not completion. Durable `workflow_launch_requests` records bind attempts to actual user turns and retain model responses, selected inputs and results without storing authentication tokens. Repeated delivery never automatically repeats a paid selection or launch; an interrupted attempt without a confirmed run remains explicit rather than being replayed.

Stop or a superseding turn before launch prevents execution. Once Factory accepts the run, its lifetime is separate: closing chat, ending voice or stopping speech does not cancel it. Use Factory's existing cancellation controls. No conversational cancellation, progress narration or automatic completion announcements are added. The native history backend remains read-only; only actual user turns can authorize this separate application action.

## Background task reconstruction

The development version after 0.14.0 reconstructs historical tasks before comparing reusable workflows. The preparation model uses concrete task details and verified originals to join fragments across chunks or sessions, or distinguish separate attempts in the same session. Uncertain assignments are retained without treating them as independent examples. Different task IDs alone do not prove independence: matching requires a reconstruction that considered the other task's member fragments and kept them separate. Tasks missed by the candidate window are not assumed to be different. One task still does not establish recurrence.

Reconstruction uses the configured final model with the existing background owner, invocation allowance and cancellation. It considers up to 24 candidate groups and 64 fragments per request, admitting only groups that fit the model's existing input limit and never truncating an existing group's membership to make it fit. It sends at most 12 original excerpts per fragment, prioritizing cited boundaries and user records; long excerpts show their first and last 500 characters and explicitly mark the omitted middle. Omitted-record counts are supplied to the model. When reconstruction needs original excerpts, it reads them through stored pointers. Permission checks after inference use current metadata, including uncited context and unselected candidates, without reopening the same original text. Reads of prepared task inputs reuse stored fragments and reconstruction results rather than replaying their old prompts or checking original bytes again. Saved task revisions retain their source links for evidence preparation. Displaying saved workflows does not recheck those links. New continuation fragments can extend or join tasks without rewriting earlier revisions. A response that would partially split an existing task fails visibly and retains its output rather than silently changing the old membership.

Completed legacy fragments and existing proposals are not automatically reprocessed or consolidated by this change. Matching against existing workflow identities and cleaning up old duplicate proposals remain separate work. Opening Factory and running a workflow do not reconstruct tasks or start preparation.

## Execution

The host creates a Docker workspace from the selected committed revision and its reachable Git history. Dirty/untracked host files, host Git configuration, hooks and credentials are not copied. Committed filenames are not filtered. Submodules and LFS declarations are not rejected: the workflow can initialize/fetch their content using ordinary Git tools, its configured remote and credentials.

The committed `.draken/environment.json` chooses an approved pinned image, optional setup commands and optional suggested checks. Setup runs before the agent. **Checks, review, repair and delivery belong to the workflow**, not a fixed host-side baseline/patch-verification sequence. The agent receives the suggested checks and decides how they apply. Required checks must precede dependent delivery actions.

One host-side Pi session executes the complete user-approved workflow. Its read/write/edit/bash tools run inside the container, with no host fallback. Any repository file may be edited, including tests, manifests, scripts and CI. Ordinary Git, HTTP, npm and other installed clients can push, create PRs, publish or deploy when those actions belong to the selected workflow. No action catalog or special PR/release executor exists.

The container uses normal Docker bridge networking, without application domain, destination or HTTP-method filters. Rootless Docker, non-root/read-only container roots, dropped capabilities and CPU/memory/PID limits remain. The repository volume and temporary directory are writable; host files and the Docker socket are not mounted. Containers share the host kernel and volumes have no disk quota. Network access can transmit repository data and reach services available through Docker.

## Saved execution history

Factory shows runs under the workflow's execution section, including status, stages and View log. Execution receipts remain in `~/.draken/factory-workspaces/<run-id>/`; conversational launch attempts are stored separately in `workflow_launch_requests` and are not the final execution status.

The configured repository's canonical path associates runs and workflows. Device numbers, inodes and creation timestamps no longer determine identity. Existing run receipts are not rewritten: older runs use the repository path in their saved snapshot metadata, or stored workflow location when no snapshot exists. History and logs remain readable when Docker or the execution agent is unavailable. Linked worktrees share their common repository; unrelated clones do not.

## Host configuration

- `DRAKEN_WORKSPACE_REPO`: the Git repository available for runs.
- `DRAKEN_DOCKER_BIN`, `DRAKEN_DOCKER_HOST`: Docker CLI and local rootless socket.
- `DRAKEN_WORKSPACE_ALLOWED_IMAGES`: JSON array of approved digest-pinned images.
- `DRAKEN_FACTORY_PI_SDK`: qualified Pi SDK 1.4.0 `dist/index.js`.
- `DRAKEN_WORKSPACE_REMOTE`: optional remote URL to configure as `origin` inside the workspace. Use a credential-free URL. Host Git configuration is not copied.
- `DRAKEN_WORKSPACE_ENV_FILE`: optional private Docker-format environment file, explicitly supplied to the task container. Use it for workflow credentials and configuration, such as `GH_TOKEN`, registry settings or Git identity. Bash inherits the container environment. The host's ambient environment and Pi provider credentials are not automatically forwarded. Container inspection receipts omit environment values. Tools can use these credentials, so supply only credentials appropriate to the approved work; do not print them in command output.
- Model selection uses the normal final model: `DRAKEN_PI_FINAL_MODEL`, then `DRAKEN_PI_MODEL`, then `openai/gpt-6-astra`.

The environment file remains required on the selected commit. Missing tools or credentials are specific prerequisites to report, not unsupported Factory action types. No automatic image inference or credential discovery occurs. The execution scripts are included in the package file list; execution still requires the above configuration and an installed qualified SDK.

## Results and ownership

The agent records checks and external outcome evidence in its session and reports `completed` or `blocked`. A missing PR, publication or other required endpoint is not completion merely because local tests pass. Same-session review is self-review, not independent review. A blocked result remains blocked in the run and stage display.

After execution/cancellation, the supervisor stops the task container and collects a binary patch using fresh Git metadata and a read-only mount. This preserves committed and uncommitted task edits relative to the starting commit; it is a receipt, not a second acceptance stage. There is no protected-filename rejection or automatic post-session verifier. External actions already performed are not undone by cancellation, and unknown outcomes must be inspected before retrying them.

Source consent/revocation is checked before model/tool work and before serving saved source-derived content. Requests are durable and idempotent. One execution owner prevents overlapping runs and blocks starts when cleanup is uncertain; legacy receipts remain retained. Cancellation stops actual container processes. Failed collection retains the volume for inspection.

Provider requests are reserved durably and reconciled with usage; unknown usage is not zero. Automatic retries, compaction and cache warming are disabled. Execution settings set the call allowance once (1–64, initially 16), frozen per run. The existing 15-minute overall deadline, four-minute command maximum, output/file limits and resource limits remain. Preparation has separate accounting; no background learning error is cleared implicitly.

## Preparation and compatibility

Saved enrichment belongs to the discovery revision, host-policy version and prompt revision. Host policy v4 removes the old publication/file bans and fixed checking sequence. Prior enrichment must be explicitly prepared under the current policy; old rows and failed paid attempts remain intact. Run never silently refreshes enrichment or reruns an earlier execution.

Normal preparation and explicit enrichment use the existing owner, source checks and accounted model callback. Discovery observations and model-added guidance remain separate. Real execution sessions can enter normal history ingestion only under ordinary source consent; agent claims are not automatically verified outcomes.

## Implementation and tests

- `src/factory-enrichment/`: portable contracts, saved guidance validation and task binding.
- `src/factory/`: discovery/enrichment persistence, source checks, run settings and ownership.
- `scripts/factory-workspace.cjs`: snapshot, setup, one agent session, patch collection and cleanup.
- `scripts/factory-workspace/agent.cjs`: Pi tools, session and accounting; `tool.cjs`: container operations; `worker.cjs`: checkout/setup and patch collection.

The former checks-only CLI, baseline/fresh-verification runner, filename classifier and snapshot file-type bans have been removed. Tests cover ordinary networking, configured environment propagation without ambient host secrets, Git history/remote setup, edits to formerly forbidden files, blocked outcomes, source checks, accounting, cancellation and patch retention. Actual SDK protocol tests use simulated responses; Docker fixtures establish runtime mechanics, not real model task quality. Claim an external endpoint only when a real run supplies its evidence.
