# First run and private pi setup

Draken uses **pi for summaries, preparation recaps and text discussion**, regardless of which coding agent produced the imported history. It does not implement provider OAuth, translate another agent's credentials, or run Claude/Codex to summarize.

> This guide is for **Draken 0.18.0**. Versions **0.1.6 and earlier** are the old task dashboard. Before upgrading, back up your original agent logs and Draken data; see [what changed](CHANGELOG.md#01513).

## Install and start

Install Node.js **22.19+** with npm, then run:

```sh
npm install -g draken
draken
```

Installation does not launch a server or register a background service. `draken` runs in the foreground, prints its address and next steps on **every launch**, and serves the browser UI. Keep that terminal open; **Ctrl+C stops Draken**, while closing the browser does not. Run commands below in another terminal, or stop the server and restart afterward.

- `draken tray`: optional macOS/Windows desktop preview. Starts a detached tray companion with Open and owned-server Start/Stop controls, so the terminal can close after readiness. An existing server stays with its original launcher. There is no automatic login registration, setup/login, or Linux tray. See [TRAY.md](TRAY.md) for lifecycle and qualification details.
- `draken --history-days 30` or `draken --history-days all`: save the session activity window and start the server. Accepts whole numbers from 1 to 36500, or `all`. Widening asks for confirmation; append `--yes` to accept possible extra preparation costs in a script. Without the flag, the saved choice remains in effect (7 days on first use). The server must be stopped first; a second launch cannot change settings. The flag is applied after port binding and directory ownership succeed, before any scan or background preparation. It does not enable automatic preparation or clear a paid failure pause.
- `draken status`: finds this data directory’s last successfully started server automatically—including LAN binds and custom ports—and checks its live instance identity. It also prints the HTTPS browser URL when available. You do not need to repeat `DRAKEN_HOST`/`DRAKEN_PORT`; explicit overrides still work. For a nondefault data directory, use the same `DRAKEN_DATA_DIR`. This is connectivity, not model/voice readiness or a process-management command.
- The server atomically saves a private, credential-free `server-state.json` after binding successfully. The record stays after shutdown so status checks the last address, but a saved PID/address alone never counts as running. Stale records and mismatched live instances fail visibly.
- Failures that the server can only report on its terminal (an unexpected request error, a Factory run or inbox result that could not be recorded) are also appended to `errors.jsonl` in the data directory, one JSON object per line with the time and the affected run or message. Past 1 MiB the file is renamed to `errors.jsonl.1` and a new one starts.
- `draken doctor`: checks the selected pi executable, version and configured model credentials. It does not create the application database, generate text or verify provider access/billing. A non-ready result exits nonzero.
- A duplicate launch on an occupied HTTP/HTTPS port exits **before opening the database or recovering interrupted runs**.

**Automatic preparation is on by default for new installations.** While the server runs, it checks enabled sources once a minute. Idle checks index any new or changed activity, including small tails, without requiring an active conversation. The local indexing stage accumulates searchable history without provider calls; the following summary stage uses configured quota/API billing. Neither stage creates a sync or briefing. Local embeddings use CPU, memory and disk; first use may download about 136 MB of pinned search model files. **Settings → Automatically prepare history** controls indexing and paid summary caching together. Existing installations keep their saved indexing choice, including off. User turns and foreground work take priority and drain owned indexing; connected idle voice permits local work between turns, never during a pending response or context delivery. Disabling cancels both stages and retains completed embeddings and summaries. Local failures back off for at least five minutes, with **Retry automatic preparation** available in Settings. Source/session exclusions still apply, and Codex and Claude remain separately opt-in. Only your explicit **Sync with Draken** or **Chat instead** action starts a new snapshot and briefing using configured models and their quota or API billing. Existing snapshots and notes remain untouched; no call, microphone or review starts automatically. **Settings → Preparation usage** retains preparation-only cost estimates, including paid background summaries and past automatic work, not total spending or quota. Completed batches count explicit snapshots' first successful briefings, not cached preparation.

**Background summaries follow local indexing in the same pipeline.** Saved opt-outs remain unchanged until you explicitly enable the combined control; existing indexing-only consent stays local-only. This sends eligible accumulated entries to the configured summary model within the same `max_invocations` allowance, with no provider/model fallback. Once-minute idle checks prepare new or changed eligible activity, including small tails, independently of the embedding checkpoint. It warms validated summary leaves, reconciliation and compact final input, not a snapshot, final briefing, recap or review. The Factory execution prototype also prepares reusable workflow enrichment using the configured final model within this same allowance; it does not start task execution. Unchanged prepared input makes no further calls. Completed batches, including completed partial tails, remain reusable across appends and combined snapshots. Uncovered or changed inputs and aggregate reconciliation for a different combined input may still need work at **Start chat**, and the final briefing is always explicit—not a zero-wait promise.

Foreground work cancels and awaits owned background provider work. Valid cache survives cancellation/restarts, with invocation spending retained for the same interrupted input. Paid failures pause until explicit retry, unlike local indexing's five-minute retry delay. Paid failure pauses appear in the shared Home/Settings status, never as a healthy waiting pipeline. Explicit retry clears the pause for both stages without erasing invocation spending. See [the durable preparation policy](MEMORY.md#optional-paid-summary-preparation).

Loopback (`http://127.0.0.1:40333`) needs no dashboard login by default. LAN exposure still requires configured dashboard authentication and trusted HTTPS for microphone access. There is no automatic firewall change or certificate trust installation.

## Upgrade to 0.18.0

Version 0.18.0 runs several Factory workflows at once, puts the agent inside each run's container, and keeps saved workflows current with repository changes. New tables are created on start; existing data is unchanged. The first Factory run after upgrading builds an image with pi inside it, once per environment image; that build downloads pi from npm.

<a id="upgrade-to-0171"></a><!-- Preserve previous upgrade links. -->

Version 0.17.1 lets an Inbox thread's next run continue the previous run's changes and records run results reliably. No data migration.

<a id="upgrade-to-0170"></a><!-- Preserve previous upgrade links. -->

Version 0.17.0 adds the Inbox. Its tables are created on start; existing data is unchanged.

- Inbox runs need dashboard sign-in (the run checks its permissions with the sender's token), so local mode cannot start them; it says so in the thread.
- A workflow graph saved earlier whose calls go in a circle is shown with the circle and cannot run. Use **Relearn blocks** on one of the workflows in the circle.
- If you run Factory on the Draken repository itself, add Microsoft's Playwright image to `DRAKEN_WORKSPACE_ALLOWED_IMAGES` (the digest is in `.draken/environment.json`), keeping the previous image for older commits.

<a id="upgrade-to-0164"></a><!-- Preserve previous upgrade links. -->

Version 0.16.4 draws each run's route on the graph it used. No data migration.

<a id="upgrade-to-0163"></a><!-- Preserve previous upgrade links. -->

Version 0.16.3 adds Factory's Runs tab and updates the page layout. No data migration.

<a id="upgrade-to-0162"></a><!-- Preserve previous upgrade links. -->

Version 0.16.2 always copies skills kept in the repository (`.pi/skills`, `.claude/skills`, `.agents/skills`, `.codex/skills`) into runs; other skills must be installed for pi. No data migration.

<a id="upgrade-to-0161"></a><!-- Preserve previous upgrade links. -->

Version 0.16.1 recognises pi skills in history, keeps them on workflow blocks and copies them into run containers. Runs need the skills a workflow uses to be installed for pi on the same machine. No data migration.

<a id="upgrade-to-0160"></a><!-- Preserve previous upgrade links. -->

Version 0.16.0 learns each saved workflow as a graph of blocks and runs it one block at a time. After upgrading, the first background preparation learns graphs for existing workflows (two final-model calls per workflow, plus placing already matched tasks); runs become available for a workflow once its blocks are learned. New tables are added automatically; no other data migration.

<a id="upgrade-to-01514"></a><!-- Preserve previous upgrade links. -->

Version 0.15.14 halves the cost of workflow-learning task rebuilds and shows each briefing's measured coverage. A nullable column is added automatically; no other data migration.

<a id="upgrade-to-01513"></a><!-- Preserve previous upgrade links. -->

Version 0.15.13 stops workflow learning from creating a new workflow for each delivery ending. Existing duplicates stay until merged. No data migration.

<a id="upgrade-to-01512"></a><!-- Preserve previous upgrade links. -->

Version 0.15.12 is a layout update: info icons sit on the line they explain. No data migration.

<a id="upgrade-to-01511"></a><!-- Preserve previous upgrade links. -->

Version 0.15.11 shortens UI text, removes the sync page's Preparation details block and gives the tray helper more time to start. No data migration.

<a id="upgrade-to-01510"></a><!-- Preserve previous upgrade links. -->

Version 0.15.10 reduces rejected preparation results and shows each failing preparation operation once. Earlier failures stay recorded and are not retried automatically. No data migration.

<a id="upgrade-to-0159"></a><!-- Preserve previous upgrade links. -->

Version 0.15.9 removes the default call and time limits for Factory runs and improves workflow selection from chat. If you never saved a call limit, runs now have none; set one in Factory → Execution settings if you want it. No data migration.

<a id="upgrade-to-0158"></a><!-- Preserve previous upgrade links. -->

<a id="upgrade-to-0157"></a><!-- Preserve previous upgrade links. -->

<a id="upgrade-to-0156"></a><!-- Preserve previous upgrade links. -->

Version 0.15.6 adds chat/native-voice launch of saved workflows through the existing executor. Supply a branch/ref, required inputs and delivery scope; missing details are clarified. Accepted runs continue after the conversation closes. Canonical repository paths restore old run history without rewriting receipts. Saved preparation is reused, with current source permission checks kept separate from original-content reading. Upgrading does not execute workflows or retry failed paid work. Deterministic execution tests passed; real-model recognition and spoken-audio evaluation remain outstanding.

<a id="upgrade-to-0155"></a><!-- Preserve previous upgrade links. -->

<a id="upgrade-to-0154"></a><!-- Preserve previous upgrade links. -->

Version 0.15.5 describes conditional delivery in ordinary workflow steps and uses the existing workflow-input mechanism for delivery scope. No branch schema, UI or executor is added. Existing workflows are not rewritten or consolidated automatically. Saved guidance and failures remain usable without regeneration or paid retry. Real-model recognition and conditional execution remain unverified.

<a id="upgrade-to-0153"></a><!-- Preserve previous upgrade links. -->

Version 0.15.4 clarifies matching of partial workflow history and preserves saved aliases when presentation is refreshed. Earlier comparison receipts remain readable. It does not automatically consolidate your catalog or retry failed preparation. Real-model evaluation of the revised matching instructions remains outstanding.

<a id="upgrade-to-0152"></a><!-- Preserve previous upgrade links. -->

Version 0.15.3 adds reusable workflow identity, final-model workflow preparation and model/operation usage filters. It removes arbitrary enrichment text and list size limits. It does not repair or retry earlier failed enrichments automatically. Session storage remains pointer-only; saved workflows, aliases, receipts and spending are retained. No content migration or automatic catalog consolidation runs.

<a id="upgrade-to-0110"></a>
<a id="upgrade-to-0100"></a>
<a id="upgrade-to-092"></a>
<a id="upgrade-to-091"></a>
<a id="upgrade-to-090"></a>
<a id="upgrade-to-089"></a>
<a id="upgrade-to-086"></a>
<a id="upgrade-to-081"></a>
<a id="upgrade-to-070"></a><!-- Preserve links from historical release notes. -->

A database from a development build older than 0.2.0 is no longer converted. If Draken says so at start, install 0.18.0 once (`npm install -g draken@0.18.0`), start it so it converts the database, then upgrade. Databases created by any published release from 0.2.0 on upgrade directly.

1. Back up original agent logs and the private Draken data directory. Preserve existing histories, conversations, notes, review coverage and frozen snapshots; do not replace them with an old database.
2. Finish active calls/preparation, stop the server, and quit any tray that owns it. Install the released version with `npm install -g draken@0.18.0`, then restart using the same user, environment and `DRAKEN_DATA_DIR`.
3. Check **Settings → Runtime & sign-in**. Existing pi/voice accounts and selected runtimes are unchanged; upgrading does not silently install or sign into a replacement runtime.
4. Open **Settings** in the header (or visit `/settings`). The page supports direct links, reload and browser Back. In **Settings → Agents & sessions**, review the **7-day session activity window**. Widening it requires confirmation before additional sessions can be prepared. Ignored sessions are hidden by default; use **Show ignored sessions** below each agent list to inspect their dates, previews and inclusion settings. Lists scroll with the page. Showing ignored sessions does not enable them; cached work and saved history are kept. Review **Automatically prepare history** in Settings. Enabling it starts both local indexing (no model API) and model-backed summary/workflow preparation using configured quota/API billing. Saved opt-outs and failure pauses survive upgrades. Status identifies the active or failed model step separately from local indexing. Failures show the saved cause and attempt call count when available; missing causes are stated as unknown, not guessed. Old failures are explained from saved database records without reopening original history. **Retry automatic preparation** can make further model calls; it does not execute saved workflows.
5. Reload the browser to load the new client. Sync pages no longer download the evidence archive: citation inspection reads one bounded excerpt. The bulk evidence browser is removed. Start a sync/chat explicitly for the initial briefing and history preparation. Active conversations then adopt newly prepared H history between turns. Their initial snapshot, E/C references, briefing, existing transcript and notes are not rewritten. Updates neither interrupt replies nor disable already-prepared chat; damaged captured originals still fail closed, and unavailable extra archive context must be disclosed.
6. Expect **Session ended** after 30 minutes without a real user chat message or voice turn (creation is initial intent; an ongoing reply finishes first). Polling, background updates, assistant responses and connection heartbeats do not extend it. The transcript remains readable; notes/review remain explicit. Return home and **Start new sync** to chat again. Idle ending is not review and creates no recap.

Project text chat normally needs **three invocations per message**: the configured final model plans the operation, the summary model selects evidence for an answer, then the final model answers. The existing citation correction can use a fourth. Early unrelated or unclear decisions stop after planning without searching or calling the text answer model. An empty candidate set still needs selection; missing matches are not proof of absence. Project advice should cite its factual premises and distinguish recommendations from recorded decisions. Existing limits are not raised automatically; invalid plans or selections fail visibly without an answer or automatic retry. Voice uses the same planner and selector, with its existing native answering model. Up to three distinct voice lookups share the turn's invocation allowance; repeated identical lookups are reused. Stop, a new question and ending a call cancel planning and selection. Version 0.9.2 added session activity metadata while retaining existing embeddings and caches. Version 0.9.3 changed only the session-list presentation. Version 0.10.0 adds process-record tables for Factory without deleting existing data. New summaries can feed workflow matching through the existing automatic-preparation allowance. Existing cached summaries are not automatically reprocessed. Factory groups proposals by recorded repository or non-Git folder. Version 0.11.0 adds saved workflow-enrichment attempts and guidance. Version 0.12.0 includes execution scripts in the npm package and removes blanket action/file-edit restrictions and the fixed checking sequence. Configure Docker, the approved image, qualified Pi SDK, and any workflow remote/credentials as described in the [Factory operating guide](docs/factory-enrichment.md). Existing workflows require explicit preparation under host policy v4; this upgrade does not rerun workflows or clear background-learning errors. Version 0.13.0 adds source-backed workflow creation and enrichment from the existing text chat and native voice call, using the current turn's allowance and cancellation. A workflow may come from one task without claiming recurrence; creating it does not execute it. Background comparison can correct invalid output once within its existing allowance, retaining the rejected response and error. Existing stopped preparation still requires an explicit retry in Settings. Version 0.14.0 shows Factory workflows as compact numbered rows, collapsed by default. Expand a row to inspect its details or run it. Saved proposals remain intact; that presentation change did not fix duplicate workflow discovery. Version 0.15.0 adds task reconstruction before matching and support for explicit consolidation. Factory displays saved database records without revalidating historical sources, and renders large details only when opened. The first startup saves presentation for existing workflows from database contents only. Source changes or exclusions no longer hide already saved workflows; new evidence preparation still respects consent and original bytes. Upgrading does not automatically consolidate existing lists or retry failed preparation. Version 0.15.1 separates local indexing from model-preparation status, reports the actual failed step and known cause from saved records, and clarifies model costs and retry behavior. In 0.15.1, existing errors remained paused until an explicit retry. Version 0.15.2 removes the global preparation error pause: failed operations retain their diagnostics, while independent work continues. If automatic preparation is enabled, upgrading resumes independent work and may make model calls under the configured allowance. Saved opt-outs remain off, failure receipts and spending are preserved, and upgrading does not execute workflows. Status reads never start model work.

The existing additive conversation lifecycle migration persists last user activity and the ended marker separately from open/completed/discarded review status. Existing activity is derived from stored real user turns; inactive older sessions may end and release unreviewed reservations for the next explicit sync. No histories, notes, snapshots or review records are deleted. No dependencies change in this release. Do not run an older binary to undo schema changes.

### Release qualification and website ordering

Production dependencies in the app, client and private runtime must pass the strict audit gate. The one exception is [GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf) (picomatch in knip/Vite), allowed only in development dependencies until a fix is released. `runtime/pi/package.json` uses npm `overrides` to install patched `cross-spawn`, `minimatch` and `ws` versions that Pi pins or allows; remove an override once Pi ships the fix itself.

For a source release, build and test sequentially once the backend/client changes are ready. Run conversation lifecycle and append-safe readiness tests (`tests/conversation.test.cjs`, `tests/live-history-readiness.test.cjs`), voice live-update/activity coverage (`tests/voice-live-updates.test.cjs` and existing activity tests), and the existing local-indexing/paid-cache suites against the new server build. Run `tests/ui/live-conversation.spec.ts` after the complete build, then `node --test tests/site-browser.cjs` and `node tests/package-smoke.cjs` with the complete package build. The site check serves static files and needs Playwright/Chromium, not an application build or provider. The package smoke requires built `dist/` and `public/` and installs an isolated production-only tarball; it must observe metadata-only settings GETs and no background runs/provider activity in the isolated empty-home installation. Synthetic tests do not establish provider latency, quality or account billing.

Publish npm only through the separately authorized release process. The existing website workflow checks `scripts/site-release.cjs`: copy must match the package version and npm `latest` must be 0.18.0 before the site is deployed. Do not bypass this gate to publish release copy early. Updating docs/version/site files is not a merge, npm publication or live deployment.

## When pi is not installed

Run these **on the server, as its operating-system user, with the same environment**—especially `DRAKEN_DATA_DIR`, `DRAKEN_PI_BIN` and model settings:

```sh
draken setup
draken login
```

`draken setup` explains the destination and asks for confirmation. In an unattended terminal, `draken setup --yes` is explicit installation consent; npm package installation, server startup and browser requests never run it automatically.

The installer uses the shipped `runtime/pi/package.json` and **package-lock.json**, with pi **1.5.0**, resolved npm dependency versions and integrity hashes. It runs `npm ci --ignore-scripts --omit=dev`, without audit/funding requests or user npm configuration. No global packages or PATH entries are changed. Dependencies come from the npm registry; this is an explicit network download, not a model request.

The 1.5.0 lock replaces the previously shipped 1.4.0 lock with affected `undici`/`minimatch` dependencies. Updating Draken does **not** silently replace an already selected runtime: run `draken setup` explicitly to select the new private runtime while retaining the same private credential directory. External pi installations remain operator-managed. A clean audit of the shipped lock does not certify an older selected or external installation.

Default layout (under `DRAKEN_DATA_DIR` when overridden):

```text
~/.draken/pi/
  runtime/1.5.0-<lock-hash>/   immutable selected runtime directory
  selected.json              small, atomically replaced runtime selection
  agent/                     pi's private configuration and auth.json
  home/                      private child HOME and npm cache
  workspace/                 empty, non-project login working directory
```

Installation is staged and exclusively locked. Selection changes only after successful installation and executable checks. Re-running setup reuses the qualified runtime. Existing credentials and previous runtime directories are retained; a failed install never substitutes an unrelated runtime. Unexpected symlinked private directories/configuration are refused. This is configuration separation, **not an operating-system sandbox**.

## Let pi own login

`draken login` opens pi's existing terminal interface, using the selected runtime/profile. It requires a real interactive terminal. Inside pi:

```text
/login
```

Choose the provider/method offered by pi and follow its prompts. For Draken's default OpenAI models, `/login openai` selects that provider's flow. On a headless server, follow pi's printed URL and paste the redirect/code when pi asks. Finish with:

```text
/quit
```

Draken does **not** pass `/login` as a model prompt, capture the login transcript in its database, or provide its own credential form. Pi handles the provider's OAuth/API-key flow, persistence and subsequent refresh. Managed processes use `PI_CODING_AGENT_DIR=<data>/pi/agent` and a private HOME; unrelated provider keys, pi session ownership, custom environment overrides and preload hooks are not inherited. Managed login and generation disable tools, MCP, extensions, skills, project instructions and session persistence. These login sessions are not imported as engineering evidence.

Afterward, run `draken doctor`, or click **Check setup again** on Home or in Settings. Checks use pi's bounded `auth check --model … --json --no-refresh` protocol, never its credential-printing options. **Credentials configured is not proof that the provider will accept them, that a particular model is available to the account, or that usage is free.** The actual request can still fail normally.

Draken's summary/final model configuration remains unchanged. Signing in to an unrelated provider does not automatically replace the selected models. Use the existing advanced `DRAKEN_PI_SUMMARY_MODEL` and `DRAKEN_PI_FINAL_MODEL` settings if required; restart with the same environment for diagnostics and generation.

## Existing pi users

Starting Draken does not switch an existing installation or copy its credentials:

1. An explicit `DRAKEN_PI_BIN` always wins, including its existing `PI_CODING_AGENT_DIR` configuration. Private setup refuses to replace this override; fix/unset it first if you want managed pi.
2. Without that override, an explicitly selected private runtime is used.
3. Otherwise Draken uses `pi` on PATH, retaining its normal configuration.

`draken setup` explicitly selects managed pi; it does not import the existing profile. `draken login` identifies the selected profile before opening it. A broken private selection fails visibly instead of silently falling back to global pi or another provider. The server reads the selection for subsequent requests; changing runtime does not rewrite in-flight requests or frozen snapshots.

## Native voice is separate

For the main sync-and-call action:

```sh
draken voice setup
draken voice login
draken voice status
```

These commands install the pinned native helper, open its official ChatGPT device login, and check local prerequisites. No development tools are needed. Voice keeps its existing dedicated account under `~/.draken/realtime`; **pi tokens are not copied or converted**. Status is structural helper/sign-in metadata, not a real audio/provider qualification. Optional developer audio probes are documented in [CONTRIBUTING.md](CONTRIBUTING.md) and require explicit provider consent.

## Browser instructions and history

Home shows first-run guidance when no syncs exist, and a setup notice whenever summary/voice prerequisites cannot be confirmed. Settings always exposes **Runtime & sign-in**. The main Sync action waits for configuration and rejects known-missing summary prerequisites before scanning/freezing a new snapshot. Existing evidence, source scanning, notes and history remain accessible.

Choose **Settings → Agents & sessions**. Enable the history sources you want and use **Scan enabled agents**, or let the next explicit sync scan them. Source roots and permissions are independent of the private summarization runtime: installing pi does not enable Codex/Claude histories or change the original pi archive. See [SOURCES.md](SOURCES.md).

Opening these instructions checks local metadata only. It does not install packages, refresh OAuth tokens, download embeddings, generate a summary, create a snapshot, acquire a microphone, or mark work reviewed. Enabled automatic local indexing runs independently of these instructions; it is on by default for new installations and can be turned off in Settings. Local indexing alone never creates snapshots or runs summary/briefing models. If enabled, paid summary preparation follows indexing independently of browsing, but never creates snapshots or final briefings. Opening these instructions or settings GETs cannot grant that consent.

## Recovery and maintenance

- Incomplete setup: retry the explicit command. If a `setup.lock` remains after a crash, inspect its PID and confirm no setup process is running before removing **that lock only**. Remove abandoned `.install-*` staging directories only after the installer has stopped.
- An incomplete versioned runtime is never overwritten under a running process. Move the indicated runtime directory aside, then retry setup. **Do not delete `agent/` to repair runtime code.**
- Private dependency upgrades belong to a qualified Draken update and a new shipped lockfile—not an automatic `pi update`. Old runtime directories are retained until explicitly cleaned up.
- Back up private credentials securely along with Draken state and the original source archives. Do not commit them, include them in npm packages, or paste them into diagnostics.

For source builds and automated qualification, see [CONTRIBUTING.md](CONTRIBUTING.md). Normal installation does not require cloning the repository or building the application.
