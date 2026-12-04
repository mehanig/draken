# Workflow identity: fix the question, not add more gates

**Two different questions had been mixed together:** identifying a workflow and proving that a particular run completed. We also counted a shared subprocedure as permission to identify its parent jobs as the same workflow.

The fix separates them. **Both models passed all eight fresh controlled cases; all 723 automated tests passed.** The matcher is now **83 lines instead of 113**, with no new production subsystem or tables.

[Inputs, outputs and retained failures](workflow-identity-evidence.html) · [Full comparison data](workflow-identity-evidence.json) · [Earlier v3 results](workflow-matching-v3.md)

## What the code now means

| Question | Result |
|---|---|
| Same purpose, meaningful method and applicability? | `sameWorkflow: true`, a candidate identity match |
| Different jobs share a useful part? | `shared_subprocedure`, but `sameWorkflow: false` |
| Same process attempted, but it failed or its result is missing? | Identity can match; retain the failed/unknown outcome |
| Goal is known, but no method is recorded? | `insufficient`; do not invent a workflow |

A shared part is a relationship, not a reason to merge workflows. Suggestions for shared parts are not automatically accepted reusable procedures.

The model compares purpose, method and applicability. Code checks the response format and source-stage references, and derives the identity flag from the relation. It no longer pretends that eight Boolean evidence gates can establish semantic identity. Complete episode coverage still **does not mean successful execution**.

Source permissions, original-byte checks, per-claim evidence labels, cancellation and accounting remain unchanged. A historical permission is never permission to execute now.

## What happened on the historical cases

Both tested models recognized the two release records as the same workflow: prepare and verify release changes → merge and tag → publish → check the installed package and website deployment. Their missing initiating requests and incomplete verification logs remained visible.

Both models described release work and Settings work as different overall jobs with a possible shared preparation step. Our earlier `eligible` flag wrongly counted that shared part as a workflow match. The new `sameWorkflow` field does not.

The proposed shared UI-testing part may still be too broad. This change fixes parent-workflow identity; it does not certify every suggested subprocedure.

## Fresh cases, frozen before inference

These are **controlled prepared records**, not newly extracted historical sessions. Case names and expectations were withheld from both models. Each model saw each pair once; no retries or prompt changes between runs.

| Pair | Expected identity | Both models |
|---|---|---|
| Parser repair with different test tools | Same | Correct |
| Backup checksum check versus restore-and-query, same broad goal | Different | Correct |
| Photograph correction versus ledger conversion, same tools/verbs | Different | Correct |
| Accessibility scan: successful run versus crashed run | Same; outcomes differ | Correct |
| Actual refund versus local refund preview | Different | Correct |
| Sensor calibration with different readings/controllers | Same | Correct |
| Contact updates versus usage aggregation, sharing envelope validation | Different parents; shared subprocedure | Correct |
| Same parser-repair request, but no known method on one side | Insufficient | Correct |

**8/8 for each model.** The cheaper model remains the default; a model upgrade was not the fix. This is regression evidence on a small sample, not a general accuracy estimate or proof of extraction quality.

## No rewritten scorecard

The preceding diagnostic runs remain **7/8 each** under their original expectations. They used the earlier `eligible` policy. We preserve both those decisions and the current deterministic replay; replay is not another model call.

Before those diagnostic runs, the missing-result expectation was explicitly changed from rejection to recognition with an unknown outcome, and the release pair was expected to match as a whole workflow identity rather than only as a part. The old v3 results remain separate and unchanged. The fresh eight-case evaluation above tests the corrected task independently of those scoring changes.

| Run | Result under its frozen expectations | Estimated cost |
|---|---:|---:|
| Diagnostic — gpt-6-luna | 7/8 | $0.002025 |
| Diagnostic — gpt-6-astra | 7/8 | $0.226280 |
| Fresh identity cases — gpt-6-astra | 8/8 | $0.160790 |
| Fresh identity cases — gpt-6-luna | 8/8 | $0.001604 |

32 invocations in this investigation, estimated **$0.390699** total. Earlier experiments are not included in that total. All model outputs, costs, prompts and expectations are retained. Both stores allow at most 16 attempts, including failures, with no automatic retries or resets.

## Confirmed implementation requirements

- Extract process records alongside normal summarization, in the background, while preserving the existing summary output and UI behavior.
- Do not make workflow learning depend on a manual sync, a separate learning action, or a Factory visit. Sync can ingest data; summarization of already-ingested data must also feed learning.
- Reconcile episodes and match workflows from the saved process records in the background.
- Display proposals, updates and review controls only on Factory. Do not change other screens, shared navigation, chat/voice responses, badges or notifications.
- Opening Factory reads saved proposals; it does not trigger learning. Background updates do not silently replace reviewed workflows.

These are integration requirements, not a claim that background processing is already enabled.

## Verification and limits

- **723 automated tests passed**, plus type checking, unused-code checking and server build.
- The pure learning and evidence modules still compile and run outside Draken.
- All **72 historical originals** and every exported receipt's input identity were revalidated before export.
- Cached replay makes no further model calls.
- No automatic grouping, workflow execution, production background integration or full-history backfill was enabled.

Changed matching code: `src/workflow-learning/matching.ts`. Fresh cases: `tests/fixtures/workflow-identity-cases.cjs`. Tests: `tests/workflow-matching.test.cjs`.

The evidence page contains derived records, not raw transcripts or databases. Static exports cannot enforce later source revocation. Reliable discovery across a large real history, and independently validating proposed subprocedures, still need further evaluation.
