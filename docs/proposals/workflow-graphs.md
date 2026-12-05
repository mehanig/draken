# Proposal: workflows as learned graphs (Graphviz DOT)

Status: **proposal, not approved.** It changes rules in [the Factory plan](../factory-plan.md); see "Plan changes". Nothing here is implemented except one-off trials on saved data.

## Summary

A saved workflow stops being one block of instructions. It becomes a **graph of smaller blocks learned from past tasks**, such as inspect, change code, run checks, deliver. Every block is still a model step. The **learner decides the graph**: the blocks, and for each block one **main arrow** (what normally comes next) plus **optional arrows** (detours such as going back to fix, or delivery steps only some runs ask for).

The graph is stored as a DOT file in the subset defined by StrongDM's [Attractor specification](https://github.com/strongdm/attractor/blob/main/attractor-spec.md). A run is still **one Pi session**; all blocks share one `thread_id`. Draken sends one block at a time; the agent follows the main arrow unless it names an optional one and says why.

## Why

Today a workflow is `factory-workflow-enrichment-v4` JSON. The whole thing goes into the agent's first message (`scripts/factory-workspace/agent.cjs`) and the agent decides the order. In the saved "Release Draken" workflow, 7 of 12 steps are prose conditions such as "Only for publication…". Draken records only the final report, so a failure can't show which parts were already done.

## How the graph is learned

Decided: **two learner calls, with the evidence in between** (option B).

1. **Group (model call 1).** The final model reads the workflow's purpose and every past task's steps in order. It returns the blocks with instructions, which block each step belongs to, and which blocks have outside effects. It does not order anything.
2. **Count (Draken, no model).** For each task, Draken writes its steps as blocks and counts how many tasks went directly from block A to block B, where tasks with a recorded beginning started, and where tasks ended.
3. **Draw (model call 2).** The model gets the blocks and the counts and returns the start block and the arrows: one **main arrow** per block, and **optional arrows** with a short "when". The main path, followed from start, is one normal complete run: it reaches Done without repeating a block. Going back, retrying and skipping ahead are optional arrows. The learner decides; it may add arrows no task shows when the procedure needs them.
4. **Check (Draken, no model).** Every step placed in a block, one main arrow per block, the main path reaches Done without repeating a block, every block reachable from start and able to reach Done. A graph that fails is rejected like any other invalid output.
5. **Evidence (Draken, no model).** Each arrow keeps how many past tasks took it (`draken_support`). Nothing is removed because of a count.

## Trials on saved data

Final-model calls against the author's database; scripts outside the repository; nothing saved. Total spent on all trials: $1.08.

| | Implement (14 tasks, 131 steps) | Release (8 tasks, 50 steps) |
|---|---|---|
| **One call** (learner without counts), $0.32 for both | Main path: inspect, define scope, implement, prepare tests, validate, report. Missed the two most common real moves: inspect then implement (9 tasks) and implement then deliver (7). 7 arrows no task took | Main path matched history. 14 arrows no task took |
| **Two calls, main arrow by frequency**, $0.30 | Nothing seen in 3+ tasks missed; 3 arrows no task took. But the main arrows looped (validate back to implement, 5 tasks) and never reached Done | Main path skipped updating materials and validation (seen in 1 task) |
| **Two calls, main path must be a complete run** (current), $0.27 | Main path: inspect, plan, implement, write tests, validate, report. All real moves drawn; the most common ones (inspect then implement, implement then validate, 9 tasks each) are optional. 3 arrows no task took | Main path: confirm scope, update materials, validate, deliver, monitor, verify, report. Middle arrows seen in 2–6 tasks. 11 arrows no task took |

What this shows:

- **With the counts in front of it, the learner no longer misses what most tasks did.** In both final graphs, every transition seen in 3 or more tasks is drawn.
- **Release's main path now matches the real sequence.**
- **Implement's main path is the complete run** (inspect, plan, implement, write tests, validate, report), while many real tasks went straight from inspect to implement. That is the right default: when a factory picks work up from a signal, nobody is there to fill gaps, so the default is the complete run. The real shortcuts stay as optional arrows with their "when", and the agent takes one when the signal supports it, such as an issue that already states the exact change.
- **Grouping from scratch is not stable.** The three Implement runs produced different block sets (for example "commit local changes" appeared only once). So a workflow is learned from scratch only once; after that it is updated as described in "Keeping a workflow stable".

## Keeping a workflow stable

Once a workflow exists, Draken and the agent reuse it and change it only when evidence calls for it.

1. **Running never changes the graph.** A run uses the saved revision as is. It adapts to the job inside blocks, whose instructions are general, and through the arrows the agent picks.
2. **New tasks are placed into the existing blocks.** When new past tasks match the workflow, one model call assigns their steps to the existing blocks only. It may not rename, merge or regroup them. Draken then counts.
3. **No new evidence, no change.** If every move in the new tasks is already an arrow and every step fits a block, the graph stays as it is: no second call and no new revision. Only the evidence counts are updated.
4. **Otherwise, the smallest change.** If new tasks show a move the graph doesn't have, or steps that fit no block, the learner gets the current graph and exactly that evidence, and returns the smallest change: a new arrow, or a new block for the steps that didn't fit. Draken checks it like any graph and saves a new revision with what changed and why.

Learning from scratch (both calls) happens only for a new workflow, or when you explicitly ask to rebuild one.

## File format

One file per workflow. Attractor rules: one `digraph`, bare node IDs, `Mdiamond` start, `Msquare` end, `->` edges, quoted strings. The main arrow has a higher `weight` (Attractor's preference among eligible edges). Draken attributes start with `draken_`.

Part of the Release file from the final trial, instructions shortened:

```dot
digraph release {
  graph [label="Release Draken", draken_workflow="6e6bc4e3", draken_tasks=8]
  node [shape=box, thread_id="run"]
  start [shape=Mdiamond, label="Start"]
  done [shape=Msquare, label="Done"]
  confirm_scope_and_access [label="Confirm scope and access", prompt="Confirm the requested endpoint, release target, reposit…"]
  update_release_materials [label="Update release materials", prompt="Align version metadata, release notes, documentation, s…"]
  validate_release_changes [label="Validate release changes", prompt="Review the diff and run applicable tests, builds, and p…"]
  deliver_release [label="Deliver the release", prompt="Carry out only the authorized delivery actions after re…", draken_external=true]
  monitor_delivery [label="Monitor delivery", prompt="Inspect the matching release and deployment runs, job r…"]
  verify_delivered_artifacts [label="Verify delivered artifacts", prompt="Check release entries, registry metadata, distribution…"]
  deploy_local_server [label="Deploy the local server", prompt="Only when requested, back up existing application data…", draken_external=true]
  report_results [label="Report results", prompt="Report validation, publication, artifact verification,…"]
  start -> confirm_scope_and_access [weight=10]
  confirm_scope_and_access -> update_release_materials [label="Update release materials", weight=10, draken_support="0 of 8"]
  update_release_materials -> validate_release_changes [label="Validate release changes", weight=10, draken_support="2 of 8"]
  validate_release_changes -> deliver_release [label="Deliver the release", weight=10, draken_support="3 of 8"]
  deliver_release -> monitor_delivery [label="Monitor delivery", weight=10, draken_support="6 of 8"]
  monitor_delivery -> verify_delivered_artifacts [label="Verify delivered artifacts", weight=10, draken_support="2 of 8"]
  verify_delivered_artifacts -> report_results [label="Report results", weight=10, draken_support="1 of 8"]
  deploy_local_server -> verify_delivered_artifacts [label="Verify delivered artifacts", weight=10, draken_support="1 of 8"]
  report_results -> done [label="Done", weight=10, draken_support="0 of 8"]
  confirm_scope_and_access -> deliver_release [label="Deliver the release", draken_optional=true, draken_when="Release is already validated and delivery is authorized", draken_support="1 of 8"]
  deliver_release -> verify_delivered_artifacts [label="Verify delivered artifacts", draken_optional=true, draken_when="Delivery already has a recorded successful conclusion", draken_support="4 of 8"]
  monitor_delivery -> deliver_release [label="Deliver the release", draken_optional=true, draken_when="An authorized retry or remaining delivery step is needed", draken_support="4 of 8"]
  // … 12 more optional arrows
}
```

## How a run walks the graph

- Draken loads the file, copies it into the run folder and starts one Pi session, as today.
- For the current block, Draken sends its `prompt`, the run inputs, the main next block and the optional ones with their "when".
- The agent works the block (as many tool calls as it needs) and ends with `{"status":"success"|"fail","next":"<block>","why":"…"}`. `why` is required when `next` is optional. This uses Attractor's `preferred_label` edge choice.
- Draken saves `nodes/<block>/status.json` and moves on. A `next` that isn't one of the block's arrows, or an answer that isn't valid JSON, stops the run as failed at that block. No paid re-ask.
- Returning to the same block more than 3 times ends the run as blocked there (open question 1).
- Optional arrows into blocks with outside effects (`draken_external=true`: publish, deploy) are offered only when the run's inputs ask for that delivery.
- Statuses and choices are the agent's report, recorded per block: the path a run took becomes visible and resumable, but this is not independent verification.

## Workflows calling workflows

Implement's delivery blocks overlap the saved PR and Release workflows, and Release overlaps "Verify a published release" (all 3 of verify's tasks are also release tasks). A later phase lets a block be `type="draken.workflow"`, which inlines another saved workflow's graph in the same session instead of repeating it.

## Storage

- Files: `~/.draken/workflows/<repo-name>-<key8>/<slug>.dot` (open question 2). New content means a new revision (SHA-256).
- Database: pointer, revision, label, goal and Run-form inputs only. Factory reads this table and never the files, so it stays under 100 ms.
- Each run keeps its own copy (`work/workflow.dot`); run history never depends on the current file.
- Hand edits (open question 3) are checked at run start, which reads the file anyway, and saved as a new revision.

## Plan changes this needs

| `docs/factory-plan.md` today | Change |
|---|---|
| §1: "one Pi session — no variant objects, branch schema, special UI or additional executor" | Allow a learned block graph that Draken walks. Still one workflow per procedure and one Pi session |
| §1: delivery choice through a free-text `delivery_scope` input | Delivery inputs decide which optional delivery arrows may be offered |
| §2: enrichment saved in the database | Graph written as a DOT file; the database keeps a pointer |
| §3: one persistent Pi session | Unchanged; all blocks share one `thread_id` |
| §4: completion is the endpoint with evidence | Unchanged, plus a per-block record |

## Migration and cost

- Learning a new workflow: two final-model calls ($0.13–0.17 per workflow in the trials; 11 workflows here). Counting and checks are free.
- Keeping it current: one call to place new tasks' steps into the existing blocks, and a second only when they show something new.
- Remove after migration: the v4 guidance format and its run prompt, per-workflow `requirements`, and the free-text delivery input.

## Phases

1. **Learn and show.** Learn graphs for saved workflows and show them in Factory with their evidence counts. Runs stay as today. **Check:** graphs pass the step-2 checks; Factory still opens in under 100 ms.
2. **Run by graph.** One block at a time, main and optional arrows, loop limit, per-block records. **Check:** a validate-only Implement run on a test repository follows the graph's arrows and leaves a record per block.
3. **Calls between workflows.** Inline shared workflows instead of repeating them. **Check:** Release calls Verify, and they no longer share tasks.

## Open questions

1. **Loop limit.** Proposed: 3 returns to the same block.
2. **Where files live.** Recommended: Draken's data folder. Committing them as `.draken/workflows/` makes them shareable but means Draken would need a PR to save what it learns.
3. **Hand edits.** Recommended: allowed, checked at run start.
4. **Parser.** Recommended: a small parser for Attractor's strict subset rather than a DOT package.
