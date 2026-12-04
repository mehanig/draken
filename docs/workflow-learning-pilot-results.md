# Workflow identifier: first sample results

19 November 2026. This is an extraction experiment, not a release performed by the factory.

## Sample

- One existing Draken engineering session; this factory-design conversation was excluded.
- The last **16 eligible indexed originals**, processed in two chronological batches of eight.
- The selected session had 7,466 eligible records at capture; **7,450 were not processed**.
- Two tool-free Pi invocations using the configured summary model, `openai/gpt-6-luna`.
- Reported catalog cost estimate: approximately **$0.0008391 total**. This is not an invoice or a general backfill-cost forecast.
- Re-running the same captured pilot verified the originals again and reused both results without another model invocation.
- No full-history backfill, cross-session synthesis, new indexing, general re-summarization, or background job was run.

## Observed procedure fragments

These names came from the model, not an application taxonomy.

### 1. Tag-triggered release follow-up

The model identified an objective of merging a PR and starting a versioned release, with these observed activities:

1. Check the PR head and reported status checks.
2. Merge, update the local branch, create and push a release tag.
3. Inspect and watch the triggered release workflow.

It did **not** claim that this batch established successful package publication or that these steps were mandatory for every release.

### 2. Published package and deployment checks

The next batch identified:

1. Check registry availability and the latest published version.
2. Install the published package in a fresh temporary directory.
3. Inspect its CLI version, expected files, and relevant built UI asset.
4. Request a production-dependency audit.
5. Inspect the release entry and website deployment workflow.

It distinguished visible registry/package-check results from an assistant's reported audit/deployment outcomes where the relevant output was absent from the sample.

## What this demonstrates

- Dedicated extraction can produce concrete procedural observations from existing indexed originals without replacing general summaries.
- It can discover procedure names and applicability without hardcoded technology categories.
- Source-linked output and persistent reuse work in a small live sample.
- The model did not equate all historical requests or assistant completion claims with independently observed success.

## What it does not demonstrate

- **Complete workflows:** selecting the tail omitted the initiating user request and earlier prerequisites.
- **Good episode boundaries:** independent batches split an apparently related release process into separate candidates. They should not automatically become two reusable library entries.
- **Recurring practice:** one release does not prove a stable repository convention.
- **A better result than general summaries:** the summary-based comparison has not yet been run.
- **Verified semantic correctness:** valid source references do not establish that every model interpretation is correct. The next review should compare the extracted claims with their originals.

## Recommendation before processing more history

These are fragments, not complete workflows. The follow-up [end-to-end reconstruction](workflow-reconstruction-093.md) recovered the initiating request, local preview, separate release authorization, and verified delivery. Its [method record](workflow-reconstruction-method.md) explains how that result was obtained. This was assistant-led reconstruction, not a new automated capability.

Review that candidate before another episode or a reconciliation implementation. Preserve contradictory and unknown outcomes. Do not simply increase batch counts across the archive.

Next, compare discovery from the existing general summaries with discovery from dedicated extraction for the same work. That comparison decides whether broad procedural backfill is worth its cost.

## Where the artifacts live

The full source-linked report and usage receipts are private local files under:

`~/.draken/workflow-pilot/`

Pilot ID: `8830c5820141c2b1ba2ca7ba`

Report: `pilot-8830c5820141c2b1ba2ca7ba.md`

The separate `pilot.sqlite` stores metadata-only source captures, attempts, accounting, and derived extraction artifacts. It does not copy raw session text or modify the application's `draken.db`.

Static reports cannot enforce later permission revocation. They are not automatically exposed on the network. The pilot command rechecks source permissions and original bytes before serving a result through a regenerated local report.

## Validation

- Server/client type checks and unused-code checks passed.
- The complete unit/integration suite passed before the live sample (690 tests).
- New tests cover public module boundaries, standalone compilation with two hosts, byte verification, source exclusions, activity window/baseline, uncited dependency changes, cancellation, malformed output, attempt limits, retry behavior, partial-result reuse, and interrupted-run accounting.

See [the implementation plan](workflow-learning-pilot.md) for the scope and remaining work.
