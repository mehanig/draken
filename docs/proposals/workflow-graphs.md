# Proposal: workflows as learned graphs (Graphviz DOT)

Status: **proposal, not approved.** It changes rules in [the Factory plan](../factory-plan.md); see "Plan changes". Nothing here is implemented except one-off trials on saved data.

## Summary

A saved workflow stops being one block of instructions. It becomes a **graph of smaller blocks learned from past tasks**, such as inspect, change code, run checks, deliver. Every block is still a model step. The **learner decides the graph**: the blocks, and for each block one **main arrow** (what normally comes next) plus **optional arrows** (detours such as going back to fix, or delivery steps only some runs ask for).

The graph is stored as a DOT file in the subset defined by StrongDM's [Attractor specification](https://github.com/strongdm/attractor/blob/main/attractor-spec.md). A run is still **one Pi session**; all blocks share one `thread_id`. Draken sends one block at a time; the agent follows the main arrow unless it names an optional one and says why.

## Why

Today a workflow is `factory-workflow-enrichment-v4` JSON. The whole thing goes into the agent's first message (`scripts/factory-workspace/agent.cjs`) and the agent decides the order. In the saved "Release Draken" workflow, 7 of 12 steps are prose conditions such as "Only for publication…". Draken records only the final report, so a failure can't show which parts were already done.

## How the graph is learned

1. **The learner (one final-model call per workflow)** reads the workflow's purpose and every past task's steps in order. It returns the blocks with instructions, which block each step belongs to, the start block, and the arrows: exactly one main arrow per block and any optional arrows, each with a short "when".
2. **Draken checks that it can run** (no model): every step assigned, one main arrow per block, every block reachable from start, every block able to reach Done. A graph that fails is rejected like any other invalid output.
3. **Draken records evidence** (no model): for each arrow, how many past tasks went that way. Counts are saved on the arrow (`draken_support`); they don't remove anything. Transitions that tasks show but the graph doesn't draw are recorded too.

## Trial on saved data

One final-model call per workflow, against the author's database. Script outside the repository; nothing saved.

| Workflow | Tasks | Steps | Blocks | Arrows (main + optional) | Arrows no task shows | Cost |
|---|---|---|---|---|---|---|
| Implement and validate | 14 | 131 | 9 | 27 (9 + 18) | 7 | $0.19 |
| Release Draken | 8 | 50 | 9 | 25 (9 + 16) | 14 | $0.13 |

Both graphs passed the checks in step 2. What the evidence counts showed:

- **Release mostly matches history.** Main path: prepare, validate, deliver, track CI, verify package, report (4–5 of 8 tasks for the middle arrows). Website and local deployment are optional arrows, each seen in real tasks.
- **Implement's main path is a textbook order, not the observed one.** The learner chose inspect, define scope, implement, prepare tests, validate, report. The most common real transitions are inspect then implement (9 of 14 tasks) and implement then repository delivery (7); the learner drew neither. Implement then validate (9) became optional.
- **The learner adds plausible arrows nobody took**: 7 in Implement and 14 in Release, such as "CI failed, go back to validate" (sensible) and a "Resolve access requirements" block no task used.

So the learner produces runnable graphs, but without the evidence in front of it, it partly describes how the work *should* go rather than how it *did* go. Open question 1 covers what to do about that.

## File format

One file per workflow. Attractor rules: one `digraph`, bare node IDs, `Mdiamond` start, `Msquare` end, `->` edges, quoted strings. The main arrow has a higher `weight` (Attractor's preference among eligible edges). Draken attributes start with `draken_`.

Part of the Release file from the trial, instructions shortened:

```dot
digraph release {
  graph [label="Release Draken", draken_workflow="6e6bc4e3", draken_tasks=8]
  node [shape=box, thread_id="run"]
  start [shape=Mdiamond, label="Start"]
  done [shape=Msquare, label="Done"]
  prepare_release [label="Confirm scope and prepare", prompt="Confirm release contents, version, branch, tag, accepta…"]
  validate_release [label="Validate release changes", prompt="Review the diff and run applicable project tests, websi…"]
  publish_release [label="Deliver release changes", prompt="Perform only the authorized delivery: confirm required…", draken_external=true]
  monitor_release [label="Track release CI", prompt="Find the CI run matching the release commit and tag, in…"]
  deliver_website [label="Deliver and check website", prompt="When website delivery is requested, run the supported s…", draken_external=true]
  verify_package [label="Verify published artifacts", prompt="Using authorized access, check the matching release ent…"]
  deploy_local [label="Update local server", prompt="Only when requested, back up existing application data…", draken_external=true]
  check_access [label="Resolve access requirements", prompt="Check whether the required authorized access mechanism…"]
  report_results [label="Report observed results", prompt="Report validation, publication, package verification, w…"]
  start -> prepare_release [weight=10]
  validate_release -> publish_release [label="Deliver release changes", weight=10, draken_support="4 of 8"]
  publish_release -> monitor_release [label="Track release CI", weight=10, draken_support="5 of 8"]
  monitor_release -> verify_package [label="Verify published artifacts", weight=10, draken_support="2 of 8"]
  monitor_release -> deliver_website [label="Deliver and check website", draken_optional=true, draken_when="website delivery is requested", draken_support="3 of 8"]
  monitor_release -> validate_release [label="Validate release changes", draken_optional=true, draken_when="CI failure requires correction and revalidation", draken_support="0 of 8"]
  verify_package -> report_results [label="Report observed results", weight=10, draken_support="1 of 8"]
  verify_package -> deploy_local [label="Update local server", draken_optional=true, draken_when="local deployment is requested and package checks pass", draken_support="1 of 8"]
  report_results -> done [label="Done", weight=10, draken_support="0 of 8"]
  // … 16 more arrows
}
```

## How a run walks the graph

- Draken loads the file, copies it into the run folder and starts one Pi session, as today.
- For the current block, Draken sends its `prompt`, the run inputs, the main next block and the optional ones with their "when".
- The agent works the block (as many tool calls as it needs) and ends with `{"status":"success"|"fail","next":"<block>","why":"…"}`. `why` is required when `next` is optional. This uses Attractor's `preferred_label` edge choice.
- Draken saves `nodes/<block>/status.json` and moves on. A `next` that isn't one of the block's arrows, or an answer that isn't valid JSON, stops the run as failed at that block. No paid re-ask.
- Returning to the same block more than 3 times ends the run as blocked there (open question 2).
- Optional arrows into blocks with outside effects (`draken_external=true`: publish, deploy) are offered only when the run's inputs ask for that delivery.
- Statuses and choices are the agent's report, recorded per block: the path a run took becomes visible and resumable, but this is not independent verification.

## Workflows calling workflows

Implement's delivery blocks overlap the saved PR and Release workflows, and Release overlaps "Verify a published release" (all 3 of verify's tasks are also release tasks). A later phase lets a block be `type="draken.workflow"`, which inlines another saved workflow's graph in the same session instead of repeating it.

## Storage

- Files: `~/.draken/workflows/<repo-name>-<key8>/<slug>.dot` (open question 3). New content means a new revision (SHA-256).
- Database: pointer, revision, label, goal and Run-form inputs only. Factory reads this table and never the files, so it stays under 100 ms.
- Each run keeps its own copy (`work/workflow.dot`); run history never depends on the current file.
- Hand edits (open question 4) are checked at run start, which reads the file anyway, and saved as a new revision.

## Plan changes this needs

| `docs/factory-plan.md` today | Change |
|---|---|
| §1: "one Pi session — no variant objects, branch schema, special UI or additional executor" | Allow a learned block graph that Draken walks. Still one workflow per procedure and one Pi session |
| §1: delivery choice through a free-text `delivery_scope` input | Delivery inputs decide which optional delivery arrows may be offered |
| §2: enrichment saved in the database | Graph written as a DOT file; the database keeps a pointer |
| §3: one persistent Pi session | Unchanged; all blocks share one `thread_id` |
| §4: completion is the endpoint with evidence | Unchanged, plus a per-block record |

## Migration and cost

- One final-model call per workflow ($0.13–0.19 in the trial; 11 workflows here), or two if open question 1 picks the two-step option.
- Remove after migration: the v4 guidance format and its run prompt, per-workflow `requirements`, and the free-text delivery input.

## Phases

1. **Learn and show.** Learn graphs for saved workflows and show them in Factory with their evidence counts. Runs stay as today. **Check:** graphs pass the step-2 checks; Factory still opens in under 100 ms.
2. **Run by graph.** One block at a time, main and optional arrows, loop limit, per-block records. **Check:** a validate-only Implement run on a test repository follows the graph's arrows and leaves a record per block.
3. **Calls between workflows.** Inline shared workflows instead of repeating them. **Check:** Release calls Verify, and they no longer share tasks.

## Open questions

1. **Should the learner see the evidence first?** In the trial it drew Implement's textbook order and missed the two most common real transitions. Option A: keep one call and show the counts only to you. Option B: two calls. First the learner groups steps into blocks; Draken counts the real transitions; then the learner draws the arrows with those counts in front of it. It still decides, and can still add arrows nobody took, but it can't miss what happened in 9 of 14 tasks without noticing. Costs one more call per workflow.
2. **Loop limit.** Proposed: 3 returns to the same block.
3. **Where files live.** Recommended: Draken's data folder. Committing them as `.draken/workflows/` makes them shareable but means Draken would need a PR to save what it learns.
4. **Hand edits.** Recommended: allowed, checked at run start.
5. **Parser.** Recommended: a small parser for Attractor's strict subset rather than a DOT package.
