# Proposal: workflows as Graphviz DOT graphs

Status: **proposal, not approved.** It changes rules in [the Factory plan](../factory-plan.md); see "Plan changes" below. Nothing here is implemented.

## Summary

Each saved workflow becomes a DOT file in the subset defined by StrongDM's [Attractor specification](https://github.com/strongdm/attractor/blob/main/attractor-spec.md). Nodes are steps, edges are the order, and edge conditions replace today's prose such as "only for publication". A node can call another saved workflow, so release can reuse "submit changes" and "verify a release" instead of repeating them.

The run is still **one Pi session**: every step node shares one `thread_id`. What changes is that the host walks the graph, sends one step at a time, records each step's outcome and evidence, and picks the next edge itself. Today the agent receives the whole workflow as one JSON blob and only its final report is recorded.

## Why

Today a workflow is `factory-workflow-enrichment-v4` JSON in `workflow_enrichments.output_json`. A run pastes it into the first prompt (`scripts/factory-workspace/agent.cjs`). Problems seen in the saved data:

- **Branches are prose.** In "Release Draken", 7 of 12 steps start with conditions like "Only for publication delivery_scope…" or "Only when delivery_scope requests website delivery…". Nobody checks which branch was taken.
- **Workflows repeat each other.** Release step 4 is the "Submit or advance prepared changes through PR checks" workflow; steps 8–9 are "Independently verify an already published release". The verify workflow's 3 tasks are the same 3 tasks the release workflow learned from (identical timestamps).
- **Only the end is recorded.** The host stores the agent's final `{status, summary}`. A failure at "verify" can't show that "push tag" already succeeded, so a retry risks repeating external actions.
- **Cross-cutting rules are copied into every workflow.** Release step 11 ("use ordinary container tools… report missing credentials") is the same in every enrichment and already in the fixed system prompt.

## What the history supports

Measured on the author's database (38 dated task instances in 11 workflows, all in the draken repository):

- **Chains happen inside one task**, not between tasks. One saved 0.9.2 task runs "merge the release change, tag, push" then "watch the release run" then "install the published package and check contents". These stage sequences are the reliable source for edges.
- **Tasks rarely follow one another as separate workflows.** The most frequent handoff from one workflow to another occurred 3 times, and those 3 are the same task saved under two workflows. Implement then release occurred twice.

So this proposal learns edges **within** a workflow from stage order and delivery endings, and links workflows by **calling** shared parts. It does not try to learn "what usually comes next" between separate workflows yet; the data is too thin.

## File format

One file per workflow, Attractor's DOT subset: one `digraph`, bare node IDs, quoted strings, `->` edges, one `Mdiamond` start and one `Msquare` exit. Draken-specific attributes use a `draken_` prefix (Attractor allows custom attributes).

Example rendered from the saved "Release Draken" workflow, with prompts shortened:

```dot
digraph release_draken {
  graph [
    label="Release Draken",
    goal="Prepare and qualify a Draken release, carry out the requested delivery, and verify published artifacts and any requested local deployment.",
    draken_applies_when="A release is requested with its contents, version, branch, tag and acceptance criteria.",
    draken_workflow="6e6bc4e3…",
    default_fidelity="full"
  ]
  node [shape=box, thread_id="run"]

  start [shape=Mdiamond, label="Start",
    draken_inputs="release_contents,release_identity,acceptance_criteria,publish,site,local_deploy",
    draken_input_release_identity="Target version, release branch and tag name.",
    draken_input_publish="true to push, tag and publish; false to stop after validation."]
  exit [shape=Msquare, label="Done"]

  inspect  [label="Confirm inputs and inspect the checkout", prompt="Confirm release_contents, release_identity…"]
  align    [label="Update release files", prompt="Align package metadata, release notes, docs, site copy…"]
  validate [label="Review the diff and run checks", prompt="Run project tests, site tests, build and package qualification…",
            goal_gate=true, retry_target="align", draken_evidence="Commands run and their results"]
  publish_q [shape=diamond, label="Publish?"]
  submit   [type="draken.workflow", draken_call="submit-changes", label="PR checks and merge"]
  tag      [label="Push release and tag", draken_external=true, draken_evidence="Commit and tag"]
  ci       [label="Watch release CI", goal_gate=true, draken_evidence="CI run URL and conclusion"]
  site_q   [shape=diamond, label="Website?"]
  site     [label="Deploy website and check the live site", draken_external=true]
  verify   [type="draken.workflow", draken_call="verify-release", label="Verify the published package", goal_gate=true]
  deploy_q [shape=diamond, label="Deploy locally?"]
  deploy   [label="Back up data and restart the local server", draken_external=true]
  report   [label="Report each endpoint separately"]

  start -> inspect -> align -> validate -> publish_q
  publish_q -> report [condition="context.publish!=true", label="Validate only"]
  publish_q -> submit [condition="context.publish=true",  label="Publish"]
  submit -> tag -> ci -> site_q
  site_q -> site   [condition="context.site=true"]
  site_q -> verify [condition="context.site!=true"]
  site -> verify -> deploy_q
  deploy_q -> deploy [condition="context.local_deploy=true"]
  deploy_q -> report [condition="context.local_deploy!=true"]
  deploy -> report -> exit
}
```

Choices this example fixes:

- **Delivery scope becomes boolean inputs** (`publish`, `site`, `local_deploy`). Attractor conditions only support `=`, `!=` and `&&`, so a single prose `delivery_scope` can't drive edges. The Run form shows them as checkboxes; chat fills them from the request.
- **Nodes are coarse.** About 6–10 per workflow, not one per sentence. Each node's `prompt` keeps the enriched guidance for that part.
- **`draken_external=true`** marks steps with outside effects (push, publish, deploy). On a resumed or repeated run, the prompt for these nodes says to inspect current state before acting.
- **`draken_call`** names another workflow file in the same repository. It is inlined when the graph is loaded, in the same session. Cycles and missing files are rejected.
- **Evidence stays in the database.** The file carries `draken_workflow`; past tasks, gaps and accounting are still looked up by workflow ID as today.

## Storage

- Files live in `~/.draken/workflows/<repo-name>-<key8>/<slug>.dot` (see open question 1). Draken writes them atomically and never rewrites history: a new revision is new content with a new SHA-256.
- A database table keeps **pointers and display metadata only**: workflow ID, file path, revision hash, label, goal and the input list for the Run form. Opening Factory reads this table, never the files, so the page stays under 100 ms.
- A run copies the exact DOT file into its run folder (`work/workflow.dot`) and records the revision. Run history never depends on the current file.
- Hand edits are allowed (open question 2). At run start Draken reads the file, and if its hash differs from the saved revision it parses and validates it and records the new revision. This check belongs to the run start, which needs the file anyway; page loads don't do it.

## How learning produces the file

1. **Discovery, matching and consolidation stay as they are.**
2. **Enrichment returns nodes and edges as JSON**, validated like today's output: unique IDs, one start and exit, every node reachable from start and able to reach exit, conditions only on declared inputs, `draken_call` only to existing workflows. The host renders the DOT file from that JSON. The model never writes DOT text directly, so output errors stay JSON-validation errors.
3. **Shared parts become calls.** If an enriched sequence matches an existing saved workflow, enrichment uses `draken_call` instead of copying the steps. That's how release reuses "submit changes" and "verify release".
4. **Cross-cutting rules leave the workflow.** Rules that apply to every run (tools, networking, credentials, reporting honesty) stay in the fixed system prompt only.

## How a run executes

- One Pi session, as today. The host loads the graph, inlines calls, sets `context` from the run inputs and starts at `start`.
- For each box node the host sends that node's prompt in the same session. The agent ends the node with `{"status":"success"|"partial_success"|"fail","evidence":"…"}`. The host writes `nodes/<id>/status.json` in the run folder, as in Attractor.
- Diamond nodes are evaluated by the host from `context` and the last outcome, following Attractor's edge selection.
- **Goal gates:** the run can't end as completed while a `goal_gate` node has failed. It ends as blocked, with that node named. `max_retries` defaults to 0: no automatic repeat of paid or external work, as the plan requires. `retry_target` is used only within the run's call allowance.
- Cancellation, accounting, the container, networking and credentials are unchanged.
- **Honesty about evidence:** node status is still the agent's report. Per-node records make it checkable and resumable, but they are not independent verification.

## Factory and chat

- A workflow's detail view lists its nodes in order, with branch labels and called workflows, plus "Download .dot" to view it with Graphviz. No graph-drawing library.
- A run view shows each node's status and evidence.
- Starting from chat or voice is unchanged. The model picks the workflow and fills inputs, including the delivery booleans.
- Later, not in this proposal: "Resume from node" for blocked runs, using a fresh session with a summary of finished nodes (Attractor's fidelity downgrade on resume).

## Plan changes this needs

| `docs/factory-plan.md` today | Change |
|---|---|
| §1: "Keep one saved workflow, its existing input definitions and one Pi session—no variant objects, branch schema, special UI or additional executor." | Allow branch conditions and calls inside the workflow file, and a host-side graph walk. Keep one saved workflow per procedure and one Pi session. |
| §1: delivery choice through a required `delivery_scope` input | Delivery choice through boolean inputs used in edge conditions |
| §2: enrichment saved in the database | Enrichment rendered to a DOT file; the database keeps a pointer, revision and display metadata |
| §3: "One persistent Pi session owns the entire execution" | Unchanged; all nodes share one `thread_id` |
| §4: completion is the endpoint with evidence | Unchanged, plus per-node evidence and goal gates |

## Migration and cost

- **Linear conversion, no model calls:** every saved enrichment can be rendered now as `start -> step1 -> … -> exit` with the existing prose. Runs behave as today, one node at a time.
- **Branches and calls need re-enrichment:** one final-model call per workflow, 11 locally. Measure one first and report the cost before running the rest.
- Remove after migration: the v4 guidance renderer and run prompt, per-workflow `requirements`, and the prose `delivery_scope` input. No compatibility path is kept once all saved workflows are converted.

## Phases

1. DOT subset parser and renderer, file storage and pointer table, linear conversion of existing workflows. Runs send nodes one at a time and record node status. **Check:** a validate-only run of the release workflow finishes with per-node records, and Factory still opens in under 100 ms.
2. Branches and goal gates from re-enrichment, and delivery booleans in the Run form and chat. **Check:** validate-only and publish runs on a test repository take the expected branches.
3. `draken_call` between workflows, and matching that replaces copied sequences with calls. **Check:** release calls verify; the separate verify workflow no longer duplicates release's tasks.

## Open questions

1. **Where files live.** Recommended: the data directory, as above. The alternative, committed `.draken/workflows/` in the repository, makes workflows reviewable and shareable, but Draken would then have to change the repository (through a PR) to save what it learns.
2. **Hand edits.** Recommended: allowed, validated at run start. The alternative is read-only files that only enrichment writes.
3. **Delivery as booleans or as a chosen end node.** Booleans fit Attractor's condition language; an end-node choice would need a Draken extension.
4. **Parser.** Recommended: a small parser for Attractor's strict subset, about the size of one module, instead of a general DOT dependency. The subset rejects most of DOT anyway.
