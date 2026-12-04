# Process records during summarization: first implementation test

Historical v1 results. See [v2 repairs and fresh results](process-learning-v2.md). The current CLI uses the separate v2 store and contract; the v1 database is preserved.

## Result

**The storage and comparison worked. The extraction is not ready to enable for background work yet.**

Two historical release samples produced separate process records. A third model call compared their generalized descriptions and proposed the same release workflow, despite different versions and tool lists. It did not merge their evidence or authorize execution.

The test also exposed a real weakness: one-off corrections and retries leaked into the generalized stages. Those should remain exceptions unless other examples establish them as normal practice.

## What was implemented

Three additive SQLite tables, defined in `src/db/process-schema.ts` and included in normal application schema initialization:

| Table | Stored in this test |
|---|---|
| `process_extractions` | Two combined summary/process outputs and one comparison receipt, with recipe, model, status, accounting and source dependencies |
| `work_episodes` | Two provisional fragment descriptions; each has `assembly = fragment`, not a claim that a whole episode was reconstructed |
| `episode_extractions` | Two links connecting those descriptions to their source extraction and fragment key |

The process output includes goals, context, meaningful stages, outcomes, evidence qualifications, tools, explicitly observed skills, decisions, dependencies, exceptions, questions and a separate matching description.

**No individual tool-call table or copied transcript archive was added.** Tool usages link to original records. A call/result correlation index could be added later if needed; this experiment preserves source-linked usage at stage level, not a complete inventory of every call.

The experiment used the same schema in a private file:

`~/.draken/workflow-pilot/process.sqlite`

The existing application database was read-only during the experiment. No live migration, restart, reindexing, review changes, deployment, or background enablement was performed. The new application tables will be created on a future normal schema initialization.

## What was summarized

- **Sample A:** 24 records near the end of the 0.9.2 release, R43626–R43650.
- **Sample B:** 24 records near the end of the 0.9.3 release, R43733–R43823.
- Both come from the same permitted engineering session, at explicit historical cutoffs.
- Each sample was read through the existing verified-original evidence preparation, in packets of eight, then summarized in one call.
- A third call compared the prepared descriptions without reading the transcript again into the model.
- Model: `openai/gpt-6-luna`. Three invocations total. Reported catalog cost estimate: **$0.002852**, not an invoice or a forecast of background cost.

These are intentionally release-tail samples, not another reconstruction of the complete feature-to-preview-to-release episode. They omit the original user approvals. The earlier [complete reconstruction](workflow-reconstruction-093.md) remains a separate, assistant-led result.

## What the model added beyond a short summary

For 0.9.3, the ordinary summary says publication and package checks succeeded, with website completion qualified as reported.

The process record additionally retains six stages:

1. Run release checks; package smoke stops with a dependency-download HTTP 404.
2. Retry package smoke; the chained command reaches commit/push.
3. Update the PR description and inspect checks.
4. Merge and push the release tag.
5. Watch release and check registry availability.
6. Install the published package and inspect its files, UI and deployment status.

It associates **bash, gh, git, npm and node** with the relevant stages and source references. The other sample also records **read, edit and rg**.

**Both have empty skill lists:** no explicit skill use was established by these excerpts. This does not prove no skills were used elsewhere. The historical test therefore does not establish skill-based matching quality.

### Actual stored example

The following is one stage's tool record from the 0.9.3 extraction, not a proposed future command:

```json
{
  "name": "git",
  "usage": "Updated the local repository and created and pushed the release tag.",
  "refs": ["R43808", "R43809"]
}
```

Its matching description instead starts with:

```json
{
  "goal": "Prepare and publish a software release, verifying package installation and deployment.",
  "context": "Applicable when a release includes automated checks, a reviewed merge, a published package, and a website update."
}
```

The matcher receives the generalized goal/context/stages/constraints as primary input, tool and skill names as secondary input, and extraction limitations. It does **not** receive episode IDs, PR numbers, versions, literal command arguments, or the detailed historical goal as identity features. This separation depends on the model producing a genuinely generalized description; structural validation cannot prove that it did so correctly.

## Comparison result

The stored relation is **`same_workflow_candidate`**. The model identified these shared stages:

> Run project checks and installation tests; merge reviewed changes and trigger or tag a release; confirm package availability and verify a fresh installation; check deployment status and report what was verified.

It explicitly said the differing tools do not establish a different workflow. It also noted incomplete requests/check logs and that the samples do not establish every listed stage as universally required.

This demonstrates that comparison can operate on small prepared descriptions: the comparison reported **928 input tokens**, versus **6,931** and **5,791** for the two original-based extractions. These are provider-reported usage figures, not a benchmark against other matching approaches.

**It does not establish retrieval quality at scale, cross-session episode joining, or resistance to false matches.** Only one positive historical pair was tested. The model did not automatically combine the two stored episode rows.

## Problems found in the actual output

1. **Exceptions leaked into the matching stages.** The 0.9.3 description includes “retry when the cause appears transient,” although the sample establishes a failed download and successful retry, not its root cause or a general retry policy. The 0.9.2 description similarly includes updating test expectations. Do not promote these to required workflow steps.
2. **One stage can mix evidence strengths.** A stage labelled `observed` can contain a directly visible package result and an assistant-reported audit or deployment result. The prose sometimes qualifies this correctly, but the single stage-level label is too coarse for consumers that ignore the prose.
3. **The samples do not recover authorization.** Both extracted `decisions` and `dependencies` are empty. That is not proof none existed; the source selections omit important earlier context. These records should not become executable procedures.
4. **Fragment completion is not episode completeness.** The model labelled both release goals `completed`, while storage separately marks their assembly as `fragment`. Consumers must retain that distinction.

Before background enablement, separate ordinary stages from exceptions in the matching contract, attach evidence strength to individual outcome claims, and test incremental joining with the initiating requests and approvals. Then add a genuinely different historical example to test false matches.

## Inspecting the SQLite data

These read-only queries show what was added. Direct SQL is a local inspection tool, not a permission-checked application endpoint.

```sql
SELECT kind, status, model,
       length(output_json) AS output_characters
FROM process_extractions;

SELECT id, revision, state, assembly,
       json_extract(description_json, '$.matching') AS matching_description
FROM work_episodes;

SELECT e.id, s.key AS stage_number,
       json_extract(s.value, '$.action') AS action,
       json_extract(s.value, '$.tools') AS tools,
       json_extract(s.value, '$.skills') AS skills
FROM work_episodes e,
     json_each(e.description_json, '$.stages') s;
```

Measured after this test: **3 extraction rows, 2 episode rows, 2 links; 84 KiB SQLite file.** Summary/process JSON outputs contain 5,897 and 5,866 characters; comparison output contains 1,876. The provisional episode descriptions duplicate part of extraction output so they can later become reconciled views. This small experiment is not a storage-growth estimate.

All input source identities are retained, including uncited inputs. The experiment rechecks permissions and original bytes before reuse and after inference. Repeating the first extraction and comparison used the cache without another model call. Failed/interrupted attempts remain spent; there is no automatic retry or count reset.

## Code and scope

- `src/workflow-learning/process.ts`: pure contracts, prompts, validation and matching-input projection; exported through the module's public entry point.
- `src/db/process-schema.ts`: the three tables.
- `src/workflow-pilot/process.ts`: verified sample processing, atomic persistence, comparison and three-call experiment limit.
- `src/workflow-pilot/process-cli.ts`: opt-in `draken process-pilot` command; `--help` describes selection and limits.
- `tests/process-learning.test.cjs`: storage, contracts, matching inputs, cache reuse, accounting, cancellation and source-change tests.

**Regular background summarization has not been changed.** The experiment generates an ordinary summary and process facts together in each extraction call, but is not yet wired into `SummaryTree` or the scheduler. No cross-batch episode reconciliation is implemented. This first test gives us actual stored examples and specific defects to fix before enabling that integration.

Validation: type/unused-code checks and server build passed; all **701 unit/integration tests passed**. The learning module still compiles independently from Draken. This report is a curated static export; raw originals and the database are not served. Static exports cannot enforce later source revocation.
