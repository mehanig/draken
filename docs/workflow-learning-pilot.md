# Workflow identifier: extraction/backfill pilot

Status: first implementation experiment, not the Factory UI or an execution engine.

## What we are testing

General summaries may omit prerequisites, corrections, action/result pairs, and human handoffs. Test a separate, source-linked procedural extraction over a small sample of original session records. Keep existing summaries and indexes unchanged.

The model discovers objectives and possible procedures. There is no fixed taxonomy such as UI/server/iOS/CLI. One observed sequence is not evidence of a standard workflow. Failed attempts and unknown outcomes stay visible.

## Boundaries

- Add one explicit chronological evidence-preparation capability through `src/evidence/index.ts`. Host functions supply fresh permission-checked, byte-verified originals. No imports outside the evidence module.
- Add a separate pure `src/workflow-learning/` module for prompts, extraction contracts, validation, and readable reports. Host injects the accounted tool-free model callback.
- A host-side pilot command reads the already indexed application database **read-only**. It does not scan/import new sessions or change source settings, summaries, review coverage, or running server state.
- Store the pilot's runs and artifacts in a separate private SQLite database. This is an additive experimental schema, not a migration of the live application's database. Promote it into normal application storage only after evaluating extraction quality.
- No session control, code execution, deployments, Factory UI, background learning, or automatic full-history processing.

## Pilot behavior

1. List eligible session metadata without reading transcript bodies or calling models.
2. Explicitly select one session, exclude the session conducting this experiment, and freeze a small tail of indexed active records at a fixed cutoff.
3. Split the captured records into small chronological batches. Keep original identities, timestamps, result roles, clipping qualifications, and all source dependencies.
4. Extract observations with a small fixed model-call allowance. Persist an attempt before making the call. No automatic retries. Cache keys include the verified input, processor prompt/version, model, and output contract.
5. On rerun, recheck original bytes and source permission before reusing completed artifacts. Preserve spent calls and failed attempts. Repeated failures require an explicit retry and additional remaining allowance.
6. Generate a private Markdown report with observed procedure fragments, source mapping, uncertainty, coverage, and usage. The report is a static export: it cannot enforce later source revocation and must not be served publicly by default.

Initial hard limits: one selected session, at most 24 original records, batches of at most 8 records, at most 3 paid model invocations per captured pilot. No automatic synthesis call or cross-session task joining. Larger runs require a later design change, not a hidden `--all` option.

## Try the prototype from this checkout

```bash
npm run build:server
node dist/cli.js workflow-pilot --list
node dist/cli.js workflow-pilot --session SESSION_ID --records 16
# Inspect the metadata-only selection and printed pilot ID first.
node dist/cli.js workflow-pilot --resume PILOT_ID --run
```

`--run` uses model quota. Resume keeps the original cutoff and cumulative allowance; repeating the same selection also reuses its original capture. `--retry` is required after a failed/interrupted batch and does not reset spent calls. The three-invocation limit counts Pi processes; runtime-internal provider retries may add requests, so it is not a hard dollar cap.

See [first sample results](workflow-learning-pilot-results.md). The real sample has already been run; no additional execution is necessary to read its report.

## Output and knowledge model

Store candidate episodes/objectives; steps with action, observed/reported/unknown outcome, and source refs; prerequisites/ordering reasons; corrections/exceptions; possible reusable procedure and applicability; unanswered questions. These are procedure-fragment proposals, not complete or reviewed workflow templates. See the [assistant-led complete-episode reconstruction](workflow-reconstruction-093.md) and [derivation method](workflow-reconstruction-method.md) for the next evaluation target; the prototype does not yet automate that reconstruction. Commands appearing in historical text remain inert data.

Keep metadata-only source manifests in SQLite, not copied raw transcript archives. The prepared input is temporary. Derived artifacts and exports are sensitive; private file permissions and explicit output paths apply.

## Evaluation before expanding

Compare existing-summary discovery with this original-based extraction on the same sample. Check whether dedicated extraction preserves useful procedural detail, avoids inventing commands or successful outcomes, and distinguishes incidental ordering from real prerequisites. This pilot implements the original-based arm first; it does not claim comparative improvement until the other arm is evaluated.

Tests must cover standalone module compilation, public import boundaries, source exclusion, activity window/baseline, altered originals, clipping, cancellation, invalid model refs/schema, cache reuse, interrupted/failed attempts, and no writes to application evidence/review tables.

After reviewing the sample: decide whether to revise extraction, add cross-batch episode reconciliation, compare summary-based output, or stop. **Do not backfill the full session list without the user's next approval.**
