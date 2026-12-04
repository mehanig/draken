# Workflow matching v3: purpose, starting conditions and results

**The broad-overlap problem is fixed in the tested negative cases, but matching is not fully solved.** Both runs met **7 of 8 predeclared expectations**. The remaining miss is the historical release pair—not a false promotion of generic steps.

[Inspect every case: inputs, evidence and decisions](matching-v3-evidence.html) · [Download both runs as JSON](matching-v3-evidence.json) · [Previous version](process-learning-v2.md)

## Results

Expectations were saved before the first call and were not sent to the model. They were unchanged for the second run.

| Comparison | Origin | Expected | Final result |
|---|---|---|---|
| Release 0.9.2 vs 0.9.3 | Historical | Specific shared procedure | **Missed:** no reusable candidate |
| Release vs Settings implementation | Historical | Not a reusable match | **Pass:** different |
| Same isolated-backup verification, different tools and skills | Controlled | Same workflow candidate | **Pass:** same workflow candidate |
| Dataset publication vs documentation publication, same verbs/tools | Controlled | Not a reusable match | **Pass:** different |
| Production configuration change vs local-only simulation | Controlled | Not a reusable match | **Pass:** different |
| Same backup request, but one result is missing | Controlled | Not enough evidence for a reusable match | **Pass:** insufficient |
| Backup verification vs credential rotation, same tools and verbs | Controlled | Not a reusable match | **Pass:** different |
| Model training vs archive recovery, both verifying files against a manifest | Controlled | Specific shared subprocedure | **Pass:** shared subprocedure |

That is **5/5 negative cases kept out of the candidate library**, **2/3 expected positives recognized**. This is a small regression suite, not a general accuracy estimate.

## What changed

Previously, the model could call overlapping actions a `shared_subprocedure` without defining what that procedure actually achieved.

It now has to describe and support four things on both sides:

1. **Purpose:** what the proposed shared unit achieves.
2. **Entry:** which resource or artifact exists, and in what starting condition.
3. **Result:** which checkable state the unit produces.
4. **Constraints:** applicable permissions, dependencies and limits.

It must also distinguish **a task-specific procedure** from **common working habits**. “Edit, test, commit” can remain a true observation without becoming a workflow-library entry.

The model no longer supplies the final eligibility decision. Code derives it from the assessment and checks:

- Purpose, entry and result must be assessed as equivalent.
- Entry and result need observed supporting facts on both sides.
- They must be supported by distinct observed facts; one final observation cannot invent its own prerequisite.
- The result must belong to a matched main stage, not an unrelated later event.
- Constraints must be supported and compatible.
- Whole-workflow matches require complete episode coverage.
- Generic habits, conflicting constraints and unsupported results cannot qualify as reusable candidates.

**These rules contain no release/UI/server categories, tool-name lists, similarity thresholds, or special cases for these sessions.** Scenario interpretation remains model work; the application checks the evidence structure and derives the decision.

The model can still make a wrong semantic assessment. These checks are not a proof that every cited fact supports every word of its description.

## Concrete evidence

### Generic overlap is no longer enough

The dataset-publication and documentation-publication examples deliberately share the actions **“edit, validate and publish”**, plus the same tool and skill names.

The model nevertheless identified different:

- Inputs: measurement rows and unit/range rules versus document drafts and navigation structure.
- Results: validated measurement data versus published documentation with working links.
- Purposes: producing analysis data versus publishing product documentation.

It paired their similar steps but the code still returned **`different`, eligible = false**. Matching action labels did not bypass the purpose/input/result checks.

### Different tools do not prevent a real match

The backup examples use different restore tools and skill names. Both establish:

```text
Before: immutable backup + table-count manifest + empty isolated target
Action: restore the backup and compare its data with the manifest
After: restored tables and row counts match
Constraint: production must remain unchanged
```

Both observed inputs and results are cited. The result is **`same_workflow_candidate`, eligible = true**.

These are synthetic, already-prepared process records. This tests comparison behavior, not whether the historical summarizer can discover all those facts correctly.

### Different parent goals can still contain a useful shared procedure

One controlled example trains a statistical model; the other recovers an archive. Their final goals differ, but both contain:

```text
Before: received files + signed checksum manifest
Action: compare file membership and individual checksums
After: exact membership and checksum match; files eligible for consumption
Constraint: reject missing, extra or mismatched files before consumption
```

The comparison cites the specific input and verification-result facts on both sides. It returns **`shared_subprocedure`, eligible = true**, without claiming that training and archive recovery are the same workflow.

This positive case matters: the fix is not simply “reject matches whenever the parent goals differ.”

## What the second run repaired

The first implementation excluded recovery stages from normal matching, but also discarded their outcome facts. That loses useful information: a recovery can establish the input state for a later ordinary step.

The revised version separates **facts** from **actions**:

- Recovery actions still cannot become shared main stages.
- Observed recovery results remain available as possible entry-condition evidence.
- The proposed shared unit's result must come from one of its paired main stages.

A regression test proves that a recovery result can supply the entry condition while its action stays outside the shared procedure. A second check rejects borrowing that recovery result as the normal unit's own outcome.

I then reran the same frozen eight cases once. Both runs and all 16 outputs are preserved. The score remained 7/8; I did not keep changing prompts until the historical case passed.

## The remaining failure

The two historical releases were expected to share a specific release-verification procedure. Instead:

- First run: **`insufficient`**.
- Revised run: **`common_practice`**, not eligible.

The model kept assessing the broad, incomplete release episode rather than identifying a narrower package-verification unit. It lacked a supported starting state and comparable requirements for that broad scope. The first outcome was appropriately cautious; the second also described release work too generically.

**This is a false negative against the predeclared expectation.** Preserving recovery facts repaired a real data-loss issue, but did not fix the model's selection of the comparison scope. I am not counting the miss as a success or weakening the checks to force acceptance.

The next unresolved part is identifying useful, evidence-supported units within an episode before matching them. Automatic workflow grouping remains disabled.

## Evidence quality and limits

- The two historical comparisons reuse three permission-checked process records from the same engineering session. The Settings implementation later fed into the release; these are distinct phases, not unrelated repositories.
- **72 original records** supporting those historical inputs were freshly revalidated before export.
- The other six comparisons are explicitly labelled controlled examples, not invented session history.
- Controlled examples make individual differences clear and sometimes share exact wording. They do not establish robustness to paraphrases, messy extraction, many repositories, or large-library search.
- Expected results and case names are excluded from model input. Tests enforce that separation.
- The second run reused the same expectations after an implementation change. This is regression testing, not an independent held-out benchmark.
- Tools and skills remain secondary. They neither establish a matching contract nor authorize execution.

## Implementation and verification

- `src/workflow-learning/matching.ts`: pure matching contract, input preparation, validation and decision rules.
- `src/workflow-pilot/matching.ts`: source revalidation, frozen evaluation inputs, accounting, SQLite receipts and cache reuse.
- `src/workflow-pilot/matching-cli.ts`: opt-in `draken matching-pilot` command.
- `tests/fixtures/matching-v3-cases.cjs`: six controlled examples and their separate expectations.
- `tests/matching-v3.test.cjs`: contract checks, recovery handling, model-input separation, source revocation, cancellation, caching and invocation limits.

**721 unit/integration tests passed**, plus type checks, unused-code checks and server build. The learning module still compiles and runs outside Draken with no external dependencies.

No additional tables were added. Comparison assessments and decisions use the existing `process_extractions` table in two private experiment stores:

- `~/.draken/workflow-pilot/matching-v3.sqlite`
- `~/.draken/workflow-pilot/matching-v3-revised.sqlite`

The case manifest was frozen with SHA-256:

`971a29b186d1f1b5fe6c93df1cee44efd7e6de0eb3a7ef4bad237f5b984e1d7a`

**16 invocations total**, eight in each version; no automatic retries. Replaying the revised evaluation reused all eight results without another call. Reported catalog cost estimates: **$0.0029991 + $0.0031411 = $0.0061402**, not an invoice or a scale forecast.

The live application database was read-only. No new historical backfill, source-setting change, background enablement, workflow execution, or automatic merging was performed. Exported pages contain derived records only; they cannot enforce later source revocation.
