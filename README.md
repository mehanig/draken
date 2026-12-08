<p align="center"><img src="site/img/logo.png" width="100" alt="Draken"></p>

# Draken — engineering sync and workflows

Catch up on your **pi, Codex CLI and Claude Code sessions**, discuss what happened, and turn work requests into saved workflows. Draken keeps your engineering history local, uses pi for summaries and text chat, and offers optional ChatGPT live voice.

**Draken 0.18.0** runs several Factory workflows at once, with the agent working inside each run's container, and keeps saved workflows current as the repository changes. See the [release notes](CHANGELOG.md#0180).

## What you can do

- **Sync:** get a briefing across your coding sessions, ask follow-up questions by text or voice, and save decisions and next steps. Evidence links lead back to the original history.
- **Inbox:** send a work request, answer questions in its thread, and follow the chosen workflow, run and result in one place.
- **Factory:** discover reusable workflows from past tasks, inspect their block graphs and guidance, and run them with explicit inputs and delivery scope.
- **Search history:** find older work with local semantic and keyword search. Chat and voice can use prepared history for context.
- **Track preparation:** reuse cached summaries as history grows and inspect preparation status, failures and estimated costs in Settings.

### Inbox: a thread for each piece of work

Open **Inbox → New message** and describe the work, repository ref and desired endpoint—for example, validation only or a pull request. Factory automatically picks up the message, selects a saved workflow and asks in the thread when details are missing. Requests wait in order while another run is active; the result returns to the same thread.

Sending a request can start work, not just save a note. External actions such as pushing, publishing or deploying must be requested. If no workflow fits or setup is missing, the thread explains why it cannot start. Inbox execution requires Factory configuration and dashboard sign-in, even when ordinary local browsing needs no login.

### Factory: reusable workflows, explicit execution

Factory learns workflows from permitted task history and shows them as graphs of blocks, including skills used by those tasks. You can also ask in chat or voice to create a workflow from the work you discussed. Creating or viewing a workflow does not run it.

Start a saved workflow from Factory, Inbox, or an explicit chat or voice request. Runs reuse saved guidance and execute one block at a time in **one Pi session inside a Docker container**. Follow progress, logs and results in Factory; cancel a launched run there rather than merely closing the conversation. Runs have no call or time limit by default; an optional model-call limit is available in Factory's execution settings.

Execution needs additional Docker, Pi SDK, repository and credential configuration. See the [Factory guide](docs/factory-enrichment.md) for setup, workflow graphs, skills and execution details. Deterministic execution tests do not establish real-model recognition or live-audio quality; those evaluations remain outstanding.

## Install and start

Requires **Node.js 22.19+** and npm. Docker is needed for Factory execution, not for ordinary history review and discussion.

```sh
npm install -g draken
draken
```

Open **http://127.0.0.1:40333**. Keep the terminal open; Ctrl+C stops the server. A normal loopback launch needs no dashboard login.

Indexing and evidence review need no model. For generated briefings and text chat, use an existing configured **pi 1.4+**, or set up Draken's private runtime in another terminal:

```sh
draken setup      # Install/configure the private pi runtime
draken login      # In pi: /login, then /quit
draken doctor     # Check local runtime and credential prerequisites
draken status     # Check the saved server address and live instance
```

Run setup and login as the server's user. After signing in, use **Settings → Runtime & sign-in → Check setup again**. Local prerequisite checks do not prove provider access. See [SETUP.md](SETUP.md) for the full first-run and recovery guide.

For optional ChatGPT live voice, run `draken voice setup` and `draken voice login`. Voice uses a separate official ChatGPT sign-in and sends audio to OpenAI; microphone access needs localhost or trusted HTTPS. See [VOICE.md](VOICE.md). The optional `draken tray` companion supports macOS and Windows; see [TRAY.md](TRAY.md).

**Upgrading?** Back up both your original agent logs and Draken's private data first. Versions 0.1.6 and earlier are the retired task dashboard, not this application. Read [SETUP.md](SETUP.md) and the [release notes](CHANGELOG.md) before upgrading; do not use an old binary as a database rollback.

## Your first sync

1. In **Settings → Agents & sessions**, choose sources and scan enabled agents. pi sessions are supported by default; Codex CLI and Claude Code require explicit opt-in. The activity window defaults to the last **7 days**; widening it can require additional paid preparation. See [SOURCES.md](SOURCES.md).
2. Choose **Sync with Draken** to prepare a briefing and start voice, or **Chat instead** for text without voice setup. Preparation may use your provider's quota or API billing.
3. Discuss the work, inspect cited evidence, and explicitly save **Decisions** and **Carry into the next sync**. Each sync retains its own briefing, conversation and notes.
4. Use **Mark reviewed** when ready. Reading, chatting, saving notes and generating a recap do not mark evidence reviewed.

Later history can inform follow-up answers without changing the initial snapshot's review coverage. Conversations end after 30 minutes without a real user message or voice turn; ongoing replies finish first. History remains readable, and reopening a page never starts microphone capture. See [MEMORY.md](MEMORY.md) for conversation and review semantics.

## Preparation, privacy and cost

- **Automatic preparation is on by default.** **Settings → Automatically prepare history** controls scanning, local indexing and provider-backed summary preparation together. Saved opt-outs are preserved. Disabling it retains completed work; failed paid operations require an explicit retry.
- **Local-first does not mean model calls stay local.** Briefings and chat send selected history to your configured provider through pi. Voice sends audio and selected context to OpenAI. Local search uses local embeddings and downloads public model weights on first use.
- **Source logs can contain secrets.** Redaction is best-effort, not a guarantee. Inspect evidence and exclude sensitive sessions before provider use. Summary compression and citations are not independent proof of every claim.
- **Back up originals and private state.** Draken stores pointers, summaries, metadata and conversations in `~/.draken` by default; original agent logs remain the authoritative source archive. Missing originals can make evidence unavailable. Ordinary history preparation and discussion do not rewrite those logs; authorized Factory runs are a separate execution path.
- **Preparation usage is an estimate, not an invoice.** Settings shows recorded preparation requests and API-price estimates, with model and operation filters. Chat, voice and standalone conversation recaps are excluded; missing pricing stays unavailable or partial.
- **Keep remote access secured.** The server defaults to loopback. LAN bindings require authentication; use trusted HTTPS for remote access and voice. Environment variables are read from the process, not automatically from `.env`; see [.env.example](.env.example).

## Guides and development

| Guide | Covers |
|---|---|
| [Setup](SETUP.md) | Installation, authentication, upgrades and recovery |
| [Session sources](SOURCES.md) | Supported agents, source selection and log formats |
| [Memory and history](MEMORY.md) | Preparation, retrieval, citations and review coverage |
| [Factory](docs/factory-enrichment.md) | Saved workflows, graphs, execution and credentials |
| [Voice](VOICE.md) / [Persona](PERSONA.md) | ChatGPT voice, trusted HTTPS and the animated dragon |
| [Architecture](ARCHITECTURE.md) / [Visual guide](docs/architecture.html) | Code structure and design choices |
| [Contributing](CONTRIBUTING.md) / [Acceptance](ACCEPTANCE.md) | Source builds, tests and qualification |
| [Changelog](CHANGELOG.md) / [Roadmap](ROADMAP.md) | Releases, limitations and planned work |

## License

MIT
