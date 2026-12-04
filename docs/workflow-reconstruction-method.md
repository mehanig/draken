# How the 0.9.3 workflow was reconstructed

This is an operational record of the evidence collection, checks, and synthesis—not an automated feature or a new claim that the original fragment extractor identifies complete workflows.

[Read the reconstructed workflow](workflow-reconstruction-093.md).

## 1. Start with the failed result, not a new taxonomy

The first pilot produced two procedure fragments from 16 records near the end of a session. Neither explained why the work began, how the user accepted it, or which decisions authorized release.

The next question was therefore specific: **what episode do these release actions complete?** We did not ask a model to classify the repository as UI/server/CLI or impose a generic implementation-to-release template.

## 2. Expand one selected episode backward

The selected session was the same engineering session as the pilot, not this factory-design conversation.

A temporary host script opened the existing application SQLite database read-only. It used the existing `capturePilot` / `readPilotBatch` host operations, which call the public evidence preparation API. Each source read checked permission, activity-window/baseline eligibility, captured identity and original bytes. No indexing, source enablement, summary replacement, or application database writes were needed.

We fetched five pages manually, reviewing each before requesting the next. Each page selected at most 24 records and read them in packets of at most eight. The pilot CLI's extraction limits were **not** increased; this was a separate, user-requested inspection with no new standalone Pi extraction calls.

| Page, newest first | Selected references | Records | What it added |
|---|---|---:|---|
| 1 | R43733–R43823 | 24 | Release checks, a failure/retry, merge/tag, publication and final report |
| 2 | R43709–R43732 | 24 | Local-preview result, explicit release authorization, metadata changes |
| 3 | R43685–R43708 | 24 | Passing UI suite, PR handoff, user request for local preview, preview setup |
| 4 | R43661–R43684 | 24 | Existing tests, implementation, initial test failures and correction |
| 5 | R43636–R43660 | 24 | Initial request at R43651 and context from the previous release |

References are database identifiers, not consecutive positions in this session. The numeric gaps are not automatically missing workflow steps.

**Stop decision:** R43651 is a new user request with the same feature identity as the later implementation/PR/package checks. R43823 closes that work with a delivery report. The 14 records preceding R43651 concern the previous release; they were inspected to establish the boundary but excluded from this episode.

**Coverage:** 120 records fetched, 106 assigned to this episode; 14 left outside. This is not all 7,466 records eligible in the original pilot session.

**Pagination limitation:** the inspection helper moved the timestamp cutoff to one millisecond before the oldest selected record. It explicitly checked for earlier eligible activity records sharing the boundary timestamp; all five checks returned zero. That shortcut is acceptable for this inspected case, not a general cursor design. An automated implementation needs a stable sequence-aware cursor, duplicate detection, coverage receipts, and explicit treatment of timestamp irregularities.

## 3. Join by objective, artifacts, and decisions—not packet boundaries

The following links tied the records into one episode:

- The original session-list request matches the component/CSS changes and browser assertions.
- The implementation commit and PR #52 connect the tested change to the preview.
- The user requests local inspection after the PR handoff.
- The user then explicitly requests merge, version 0.9.3, and npm publication.
- The final PR head, merged commit, tag, release run, website run, and installed package version connect delivery to that accepted change.

A packet of eight records is a transport limit, not a task boundary. The two original fragments become release and verification stages inside this larger episode.

The reconstruction preserves the changing endpoint: **PR ready → preview ready → public release requested**. Assuming publication was authorized by the first feature request would be a substantive error.

## 4. Separate claims from results and fill specific evidence gaps

For each important result we distinguished:

1. A user instruction.
2. A requested tool action.
3. Visible tool output.
4. An assistant's report.
5. Additional evidence obtained during reconstruction.

Six scoped records were clipped by evidence preparation; five contain upstream truncation markers. These groups can overlap. An empty tool output is not proof of every outcome claimed by the next assistant message.

Rather than expanding the entire archive, we checked the specific artifacts needed:

- Read-only `gh pr view 52`: merged state, exact commit, changed files and timing.
- Read-only `gh run view` for the two IDs already present in the session: exact source revision, job/step results and timing.
- `git show` at the historical implementation/merged revisions: component/test changes, release prerequisites, website trigger and npm gate.
- Surviving preview script/manifest and published-package audit JSON: additional local corroboration, explicitly weaker than immutable commit content. The files were read, **not executed**.

These checks resolved two material uncertainties: the site/release jobs really succeeded, and the site job started before publication but waited for matching registry state. They also showed that the browser-test fixes retained important state assertions.

**Still not established:** a historical browser fetch of the public site's final rendered content, a cryptographically attested preview execution, or every omitted command/output byte. The reconstruction states those limits instead of adding success from assumption.

## 5. Produce two layers of knowledge

### Historical episode

Keep actual requests, revisions, observed failures, checks, authorization, artifacts, and outcomes. Do not simplify away inconvenient events just to make a tidy process.

### Reusable candidate

Replace historical IDs with parameters; describe applicability, prerequisites, dependencies, conditional stages, and completion evidence. Keep each claim connected to the historical episode.

Distinguish three kinds of statements:

- **Observed practice:** a compatible frontend preview was installed after the user requested it.
- **Established dependency:** publication followed successful qualification because the versioned release configuration requires it.
- **Proposed future behavior:** a rejected preview would return to implementation. Sensible, but not exercised in this example.

The registry download failure and particular browser-test fixes are exceptions attached to stages, not universal workflow requirements. The previous 0.9.2 release is not counted as a second complete example of this workflow.

## 6. Save the evidence trail and the output separately

Repository documents:

- `docs/workflow-reconstruction-093.md`: human-readable episode and candidate.
- `docs/workflow-reconstruction-method.md`: this collection/synthesis record.
- `docs/workflow-reconstruction-093.json`: structured example, with stages, permissions, dependencies, evidence groups and unresolved claims. It is a research artifact, not a new production contract or executable plan.

Private local working directory:

`~/.draken/workflow-pilot/reconstruction-093/`

It contains the five capture/packet JSON files and readable original excerpts, the exact inspection helper (`replay-page.cjs`), historical GitHub responses, pinned code snapshots, copies of the local corroborating artifacts, and a checksum manifest. Source captures retain the identities needed for fresh original revalidation.

The helper is environment-specific research code and reads another page if run. Do not run it merely to view the report. Reusing its capture files should go through fresh `readPilotBatch` calls, not trust saved text as currently authorized evidence.

Unlike the pilot SQLite store, **this private research directory contains original excerpts**. It is not a production archive design and is not served on the network. The web export contains only the curated reports; it cannot enforce later source revocation. Delete the static export if it should no longer be shared.

No release command, preview installer, historical tool call, deployment, or application restart was run during reconstruction.

## 7. What the next implementation should reproduce

The smallest useful next experiment is an automated reconstruction of this same episode, evaluated against the example—not a larger fragment backfill.

1. Accept a selected fragment and its source identity.
2. Have the learning model state which missing facts prevent an episode-level answer: initiating request, authorization, prerequisite, result, or boundary.
3. Let the host prepare additional permitted evidence for those requests with explicit record/call limits. The model does not read databases or execute historical commands.
4. Reconcile across packets while keeping objective changes and unrelated neighboring work separate.
5. Ask for particular missing results when necessary; keep external repository/job evidence distinguished from session originals. Current prototype contracts do not yet support that whole operation.
6. Output the historical episode first. Derive a reusable proposal separately, marking extrapolation and unresolved facts.
7. Stop at enough evidence or the configured limit; report incompleteness rather than silently expanding history.
8. Recheck all source dependencies before reuse/export. Keep invocation accounting, permission checks, original verification, cancellation and persistence in their existing owners.

**Acceptance checks for this example:**

- Finds the original feature request, not just the release command.
- Keeps both later user instructions as distinct permissions.
- Does not join the preceding 0.9.2 task into this workflow.
- Produces one coherent episode across five pages, not five candidates.
- Retains test failures and registry failure as exceptions.
- Distinguishes preview, final PR, and merged revisions.
- Shows qualification before publication and npm availability before site deployment, without inventing sequential job startup.
- Does not turn a completion claim into verified public-site content.
- Does not claim recurrence from this one episode or silently publish anything.

These are example-specific evaluation assertions, not hardcoded workflow categories. The public learning contract should describe evidence, objectives, decisions, dependencies, outcomes and uncertainty, leaving scenario discovery to the model.

After this is reviewed, compare another genuinely similar episode before recommending it as repository practice. Compare summary-based discovery separately; this reconstruction does not establish that dedicated extraction is better than existing summaries.
