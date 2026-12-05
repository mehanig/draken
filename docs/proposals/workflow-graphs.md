# Proposal: workflows as learned graphs (Graphviz DOT)

Status: **proposal, not approved.** It changes rules in [the Factory plan](../factory-plan.md); see "Plan changes". Nothing here is implemented except a one-off trial on saved data.

## Summary

A saved workflow stops being one block of instructions. It becomes a **graph of smaller blocks learned from how past tasks were actually done**: for example inspect, change code, run checks, deliver. Every block is still a model step. What becomes fixed is the **breakdown and the order**: which block can follow which, where work loops back, and where it can end.

The graph is stored as a DOT file in the subset defined by StrongDM's [Attractor specification](https://github.com/strongdm/attractor/blob/main/attractor-spec.md). A run is still **one Pi session**; all blocks share one `thread_id`. Draken sends one block at a time and allows only the next blocks the graph contains.

## Why

Today a workflow is `factory-workflow-enrichment-v4` JSON. The whole thing goes into the agent's first message (`scripts/factory-workspace/agent.cjs`) and the agent decides the order. In the saved "Release Draken" workflow, 7 of 12 steps are prose conditions such as "Only for publication…". Draken records only the final report, so a failure can't show which parts were already done, and nothing ties the order to how the work was really done.

## How the graph is learned

Saved tasks already record their steps in order (`stages[].action`, free text). Learning has three parts:

1. **Blocks (one model call per workflow).** The final model reads the workflow's purpose and every task's ordered steps, and returns 4–9 reusable blocks with instructions, plus which block each step belongs to. It does not order the blocks.
2. **Order (counted by Draken, no model).** For each task, Draken maps its steps to blocks, merges repeats in a row, and counts transitions: how many tasks went from block A to block B, where tasks started and where they ended.
3. **Cleanup (no model).**
   - Keep transitions seen in at least N tasks (open question 1).
   - Count a block as a start only for tasks whose opening request was recorded. Cut-off history otherwise makes work look like it starts in the middle.
   - Drop blocks that can't reach Done, and blocks Start can't reach.
   - Back edges (checks, then change code) are kept as loops.

The model groups steps; it never chooses the order. Every edge carries the tasks that support it.

## Trial on saved data

One call each on the final model, against the author's database. Script outside the repository; nothing saved.

| Workflow | Tasks | Steps | Blocks | Cost | Transitions seen | Seen in 2+ tasks |
|---|---|---|---|---|---|---|
| Implement and validate | 14 | 131 | 9 | $0.12 | 31 | 17 |
| Release Draken | 8 | 50 | 9 | $0.07 | 15 | 7 |

All 181 steps were assigned to a block. What it showed:

- **Release has a clear chain:** align materials, validate, publish, watch CI, deliver website, verify published artifacts, done (4 of 8 tasks end after verifying). The website and CI blocks loop in 2 tasks, probably because the site deploys through a CI job.
- **Implement has a clear backbone with real loops:** 9 of 14 tasks start with inspect; inspect then change code (9); change code then checks (9); checks back to change code (5); change code then deliver (5); 6 tasks end after delivery and 3 after checks.
- **Single-occurrence noise is large:** 14 of Implement's 31 transitions happen once.
- **Cut-off history distorts starts:** in Release, 2 tasks "start" at publish and 2 at confirm scope, because their opening request wasn't captured. "Confirm scope and access" then has no path to Done. Cleanup rules 2 and 3 above come from this.
- **Rare branches disappear:** local deployment happened in 1 of 8 release tasks, so a threshold of 2 drops it.

## File format

One file per workflow. Attractor rules: one `digraph`, bare node IDs, `Mdiamond` start, `Msquare` exit, `->` edges, quoted strings. Draken attributes start with `draken_`.

The Release file as the trial produced it, before cleanup, prompts shortened:

```dot
digraph release {
  graph [label="Release Draken", draken_workflow="6e6bc4e3", draken_tasks=8, draken_min_support=2]
  node [shape=box, thread_id="run"]
  start [shape=Mdiamond, label="Start"]
  exit [shape=Msquare, label="Done"]
  confirm_scope_and_access [label="Confirm scope and access", prompt="Confirm the requested version, release contents, delivery scope, accep…"]
  align_release_materials [label="Align release materials", prompt="Update package metadata, release notes, documentation, website copy, a…"]
  validate_release_changes [label="Validate release changes", prompt="Review the diff and run applicable project tests, website tests, build…"]
  publish_release_changes [label="Publish release changes", prompt="Only perform the requested, authorized delivery actions. Confirm requi…"]
  inspect_release_ci [label="Inspect release CI", prompt="Find the release CI run matching the release commit or tag and inspect…"]
  deliver_website [label="Deliver website", prompt="Run the supported website release step and purge the cache when needed…"]
  verify_published_package [label="Verify published artifacts", prompt="Check the matching release entry, registry version, intended distribut…"]
  start -> align_release_materials [draken_support="2 of 8"]
  start -> confirm_scope_and_access [draken_support="2 of 8"]
  start -> publish_release_changes [draken_support="2 of 8"]
  publish_release_changes -> inspect_release_ci [label="Inspect release CI", draken_support="5 of 8"]
  validate_release_changes -> publish_release_changes [label="Publish release changes", draken_support="3 of 8"]
  inspect_release_ci -> deliver_website [label="Deliver website", draken_support="3 of 8"]
  inspect_release_ci -> verify_published_package [label="Verify published artifacts", draken_support="3 of 8"]
  align_release_materials -> validate_release_changes [label="Validate release changes", draken_support="2 of 8"]
  deliver_website -> verify_published_package [label="Verify published artifacts", draken_support="2 of 8"]
  deliver_website -> inspect_release_ci [label="Inspect release CI", draken_support="2 of 8"]
  verify_published_package -> exit [label="Done", draken_support="4 of 8"]
}
```

- `prompt` is the block's instruction for the agent.
- `draken_support` records how many tasks showed the transition.
- An edge `label` is the name of the next block, so the agent can choose it (below).

## How a run walks the graph

- Draken loads the file, copies it into the run folder and starts one Pi session, as today.
- For the current block, Draken sends its `prompt`, the run inputs and **the list of next blocks the graph allows**.
- The agent works the block (as many tool calls as it needs) and ends with `{"status":"success"|"fail","next":"<one of the listed blocks>","summary":"…"}`. This uses Attractor's `preferred_label` edge choice.
- Draken saves `nodes/<block>/status.json` and moves to the chosen block. A choice that isn't in the list, or an answer that isn't valid JSON, stops the run as failed at that block. Draken does not re-ask, since that would be another paid call.
- **Loops are limited:** returning to a block more than 3 times (open question 2) ends the run as blocked at that block.
- **Delivery choices still come from the run inputs.** Blocks with outside effects (publish, deploy) are marked when learned (`draken_external=true`). Draken offers them as next blocks only when the run's inputs allow that delivery.
- Statuses and choices are the agent's report, recorded per block. That makes a run's path visible and resumable later, but it is not independent verification.

## Workflows calling workflows

Implement's "Deliver repository and release changes" block overlaps the saved PR and Release workflows, and Release overlaps "Verify a published release" (all 3 of verify's tasks are also release tasks). A later phase lets a block be `type="draken.workflow"`, which inlines another saved workflow's graph in the same session instead of repeating it. Learning which workflows usually follow each other is not proposed: across 38 dated tasks, the most frequent handoff between different workflows happened 3 times, and those were one task saved under two workflows.

## Storage

- Files: `~/.draken/workflows/<repo-name>-<key8>/<slug>.dot` (open question 3). New content means a new revision (SHA-256).
- Database: pointer, revision, label, goal and Run-form inputs only. Factory reads this table and never the files, so it stays under 100 ms.
- Each run keeps its own copy (`work/workflow.dot`); run history never depends on the current file.
- Hand edits (open question 4): validated at run start, which reads the file anyway, and saved as a new revision. Page loads don't check files.

## Plan changes this needs

| `docs/factory-plan.md` today | Change |
|---|---|
| §1: "one Pi session — no variant objects, branch schema, special UI or additional executor" | Allow a learned block graph and Draken walking it. Still one workflow per procedure and one Pi session |
| §1: delivery choice through a free-text `delivery_scope` input | Delivery inputs decide which outside-effect blocks may be offered |
| §2: enrichment saved in the database | Learned graph written as a DOT file; the database keeps a pointer |
| §3: one persistent Pi session | Unchanged; all blocks share one `thread_id` |
| §4: completion is the endpoint with evidence | Unchanged, plus a per-block record |

## Migration and cost

- Learning a graph costs one final-model call per workflow: $0.07–0.12 in the trial, 11 workflows here. Counting and cleanup are free.
- Remove after migration: the v4 guidance format and its run prompt, per-workflow `requirements`, and the free-text delivery input.

## Phases

1. **Learn and show.** Block learning, counting, cleanup and DOT files for saved workflows; show the graph in Factory. Runs still use today's single prompt. **Check:** graphs for Implement and Release pass validation (everything reachable, every block reaches Done), and Factory still opens in under 100 ms.
2. **Run by graph.** Per-block prompts, allowed next blocks, loop limit, per-block records. **Check:** a validate-only Implement run on a test repository follows allowed edges and leaves a record per block.
3. **Calls between workflows.** Inline shared workflows instead of repeating them. **Check:** Release calls Verify, and they no longer share tasks.

## Open questions

1. **Minimum support.** 2 tasks keeps rare paths but leaves Implement tangled (17 edges). 3 gives a cleaner backbone but drops more real branches. A relative threshold such as 20% of tasks is another option.
2. **Loop limit.** Proposed: 3 returns to the same block.
3. **Where files live.** Recommended: Draken's data folder. Committing them as `.draken/workflows/` makes them shareable but means Draken would need a PR to save what it learns.
4. **Hand edits.** Recommended: allowed, validated at run start.
5. **Parser.** Recommended: a small parser for Attractor's strict subset rather than a DOT package.
