# Process learning v2: repairs and new results

Follow-up: [v3 matching rules and eight-case evidence](workflow-matching-v3.md). This page preserves the earlier v2 results.

**The evidence structure is better. Workflow matching still needs a stricter definition of a useful shared procedure.**

This version changes the contract and validation code—not release-specific rules. The previous experiment and database are preserved.

[Actual stored records, including rejected outputs](process-v2-records.html) · [Download derived JSON](process-v2-data.json) · [Previous experiment](process-learning-results.md)

## Results at a glance

| Test | Final result | Assessment |
|---|---|---|
| Two release samples | Shared release procedure; no whole-workflow match | Appropriate for samples missing their initiating requests |
| Release versus Settings implementation | Shared test/commit steps, explicitly different overall goals | Still too generic to become a useful library procedure |
| Recovery steps | Stored separately; excluded from shared main-stage pairs | Structural repair works |
| Observed versus reported results | Separate claims and citations within a stage | Structural repair works; source-role checking also caught a real wrong citation |
| Missing task boundaries | All three samples remain incomplete | Cannot be admitted as a whole-workflow match |
| Source-reference mistake | Original output rejected; regenerated output cites the actual log result | Fixed through a general rule, not a hand-edited citation |

**No workflow was automatically accepted, merged, or executed. Regular background summarization remains unchanged.**

## 1. What changed generically

### A. There is no second, independently invented list of matching stages

In v1 the model could correctly record a failure as an exception, then independently write “retry failed checks” into its generalized workflow.

In v2 each stage has one role:

- **Main:** work toward the goal.
- **Recovery:** a response to a failure or correction.
- **Conditional:** a branch with an evidenced condition.
- **Unknown:** the stage's purpose is unclear.

Recovery and conditional stages require a condition with evidence. Code constructs the matching input from these records:

```text
Main stages          → primary comparison stages
Conditional stages   → separate branches, not mandatory steps
Recovery/unknown     → secondary context
Tools and skills     → secondary details
```

A comparison must cite stage IDs on both sides. Validation rejects shared-stage pairs pointing to recovery or conditional stages. This applies to any kind of work, not just release retries.

**Limit:** the model still classifies stages and writes their generalized action labels. Code cannot prove that every classification or label is semantically correct.

### B. Evidence strength belongs to each claim

A stage no longer has one `observed` label covering a paragraph of mixed claims. It contains individual claims:

```text
Fresh installation stage
  observed: CLI printed the expected version       → tool output
  observed: required package files were found      → tool output
  reported: dependency audit passed                → assistant report
```

These facts can remain in one meaningful stage without upgrading an assistant's report into independent verification.

The new source-role check also rejects an `observed` claim when all its references are assistant messages or secondary summaries. It checks original metadata, not keywords in the claim.

### C. Completion and coverage are separate

Every fragment records:

- References establishing its initiating request or entry condition.
- References establishing its outcome or stopping point.
- Known coverage gaps.

A `completed` episode cannot pass validation without both boundaries and no listed gaps. A comparison cannot return `same_workflow_candidate` if either input is incomplete. A reported final success does not establish complete episode coverage or permission to execute anything.

### D. Storage remains three SQLite tables

No new tables were needed. The versioned JSON contract changed inside:

- `process_extractions`
- `work_episodes`
- `episode_extractions`

Each recipe/model/input combination has a separate extraction identity. The v1 file remains untouched. The new experiment is in `~/.draken/workflow-pilot/process-v2.sqlite`.

## 2. Fresh historical test

Three explicitly selected samples, each containing 24 records:

1. The end of the 0.9.2 release.
2. The end of the 0.9.3 release—the same two samples used in v1.
3. The Settings implementation and PR handoff, before preview or release.

All are from the same engineering session. The third is a different **task phase**, not an independently sampled unrelated repository: it later became part of the 0.9.3 release. This tests whether generic test/commit overlap overwhelms the distinct goals, not cross-repository retrieval accuracy.

We initially used five calls: three extractions and two comparisons. Source review then found a citation error. Two explicitly announced correction calls regenerated that sample and its comparison. **Seven calls total; no automatic retry or history expansion.**

### Release pair: useful overlap, correctly limited in scope

The comparison returned **`shared_subprocedure`**, identifying six supported stage pairs:

1. Validate release changes and prepare the branch.
2. Update the PR and inspect verification details.
3. Merge and tag.
4. Monitor release.
5. Check registry availability.
6. Verify the published installation.

The test correction and package-download retry remain secondary recovery steps. They are not included in the shared main-stage pairs.

Unlike v1's `same_workflow_candidate`, v2 cannot call these complete matching workflows: both initiating requests are absent.

### Settings versus release: specificity is still insufficient

The final comparison said:

> Both examples include changing code and tests, running checks, committing, and pushing a branch. That is a limited shared development-and-verification sequence, not evidence of the same workflow.

It correctly distinguished the goals and endpoints: the Settings sample ends at an opened PR; the release sample proceeds through merge, publication and delivery checks.

But it still labelled generic edit/test/commit overlap **`shared_subprocedure`**. That is too broad to justify a reusable library entry. **This test did not establish the matching specificity we want.**

The earlier comparison had said `different`; after regenerating the faulty Settings extraction, it changed to `shared_subprocedure`. Both records are preserved. This sensitivity to the prepared description is evidence against enabling automatic grouping now.

The remaining general design problem is that one label currently covers both **a specific reusable procedure** and **ordinary steps shared by many tasks**. A later comparison contract needs to distinguish those and establish a shared purpose, entry conditions and completion conditions—not merely overlapping actions. Adding release-specific rules or counting matching tools would not solve that.

## 3. The additional citation defect—and its repair

The first Settings extraction labelled a test-log claim as observed but cited **R43680**, the assistant's request to read the log. The actual result is **R43681**.

I did not substitute the adjacent reference by hand. The repair was:

1. Add a general source-role validation rule for observed claims.
2. Apply it both to fresh output and cached parent records used in comparisons.
3. Regenerate the sample under the stricter prompt and validator.
4. Repeat its comparison using the new extraction.

The regenerated claim cites R43681 and passes the rule. The old extraction and its dependent comparison remain in storage for audit, but **current checks reject their reuse**. The records page marks them as rejected rather than presenting them as current results.

This catches an important class of evidence error. It does not prove that a tool-result reference supports every word of a claim; semantic review is still needed.

## 4. Tools and skills

Tool usage remains linked to stages and originals. The model mostly recorded the outer tools—`bash`, `read`, `edit`, `write`—rather than consistently separating command-line programs invoked inside shell calls. That detail is retained in usage descriptions, but tool-name granularity is not yet consistent.

No explicit skill use was established by these samples. Empty lists mean unknown usage, not evidence that no skills were used.

Synthetic contract tests confirm that changing tool/skill names changes only secondary comparison input. That is a code-level property, not proof of historical skill-matching quality.

## 5. Stored data, cost and checks

- **72 distinct originals** inspected and freshly revalidated before export.
- **7 extraction/comparison receipts:** four summary attempts and three comparisons.
- **4 episode-fragment rows and 4 links**, including the rejected historical Settings fragment. Three extraction outputs pass current source/contract checks.
- **5 outputs pass current checks; 2 are retained but rejected**—the original Settings extraction and its dependent comparison.
- SQLite file: **164 KiB**, including the retained correction history; not a scale forecast.
- Model: `openai/gpt-6-luna`.
- Reported catalog cost estimate: **$0.0077099**, including the two correction calls; not an invoice.

The richer release extractions grew from about 5.9k JSON characters each in v1 to about 9.4–9.6k in v2. Claim-level evidence and coverage are additional data; this is not a zero-cost change.

Validation covers:

- Recovery/conditional stages cannot be cited as shared main stages.
- A second free-form matching-stage list is rejected.
- Stage-wide evidence labels are rejected; individual claim labels survive storage.
- Missing boundaries prevent complete-episode and whole-workflow-match claims.
- Assistant-only observed claims are rejected, including cached records.
- Referenced original changes, permission revocation, cancellation and invocation limits remain enforced.
- Learning contracts compile without Draken dependencies.

**709 unit/integration tests passed**, plus type checks, unused-code checks and server build.

## 6. Scope of this version

Implemented in `src/workflow-learning/process.ts`, the process pilot host/CLI, and regression tests. Original verification continues through the existing evidence preparation boundary. The live application database was opened read-only for this experiment; no source settings, summaries or review state were changed.

Still not implemented: normal background scheduling, cross-batch episode reconciliation, large-library retrieval, or automatic workflow acceptance. The three-table migration remains available for a future normal application initialization.

**Recommendation:** keep the improved process-record contract, but do not enable automatic workflow grouping from the current comparison label. The next test should measure specific reusable-procedure matching versus generic step overlap, using genuinely separate tasks and complete entry/outcome evidence.

The linked pages contain derived model outputs only, not raw transcripts or SQLite files. Static exports cannot enforce later source revocation.
