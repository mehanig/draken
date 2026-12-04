# Reconstructed workflow: a Settings improvement, locally accepted, then released

**Actual episode:** Draken PR #52 → version 0.9.3, 19 November 2026.  
**Status:** one end-to-end historical example reconstructed; reusable procedure proposed for your review. Nothing was executed or released by this reconstruction.

## The result in one picture

```text
Your request: make the Settings session list readable
    ↓
Implement on a separate branch + test the changed behavior
    ↺ Fix test interactions affected by the new hiding behavior
    ↓
Open a tested PR                          ← valid stopping point
    ↓ only after you ask to inspect it locally
Install a reversible local preview
    ↓
You inspect it and approve release        ← human decision, not agent inference
    ↓
Prepare version, release notes, package checks and website copy
    ↺ Investigate failed checks; in this case a dependency download needed a retry
    ↓
Recheck the final PR revision → merge
    ├──────────────────────────────────────────┐
    ↓                                          ↓
Push version tag                         Website job starts from site changes
    ↓                                          │
Release workflow: validate,              Wait for matching version on npm
qualify application + platforms                │
    ↓                                          │
Publish package ── npm becomes available ───────┤
    ↓                                          ↓
Fresh published-package checks           Deploy site + cache-purge step
    └───────────────────┬──────────────────────┘
                        ↓
Report verified delivery and unchanged local-server status
```

**This is one workflow with conditional stages and reusable subprocedures.** The earlier “tag-triggered release” and “published-package checks” candidates are parts of it, not two complete answers to your original task.

The first request did **not** authorize this whole diagram. Its endpoint expanded twice through explicit user instructions.

---

## 1. When this workflow would fit another task

**Proposed name:** “Make a change, inspect it on the existing instance, then release the accepted result.”

**Use when:** a change can first be implemented and tested separately, the user wants to inspect it on their existing Draken instance, and publication is subsequently authorized.

**Special condition for this observed preview method:** the built backend must match the running installation. That allowed replacing frontend assets without restarting the server. Do not apply this shortcut to backend changes, migrations, or unknown compatibility.

**Do not select the release stages merely because a task changes the UI.** A request for a PR or preview can finish earlier. The applicability above comes from this episode; it is not a hardcoded “UI workflow” category.

**Parameters for reuse:** requested behavior, acceptance checks, work branch/PR, preview target, candidate revision, release version, release job, website job. Historical PR numbers, versions, paths, run IDs, and elapsed times are example values—not reusable defaults.

## 2. The stages, their inputs, and how to know they are finished

### A. Implement and qualify the requested behavior

**Input:** your request to remove the nested scrollbar and hide ignored sessions behind a “Show ignored sessions” button.

**Observed work:** create a separate worktree/branch, inspect existing source-selection behavior, edit the component and CSS, and add/update browser tests. Existing permission and selection semantics were retained rather than treating “show ignored” as “enable ignored.”

**Checks:** desktop/mobile page flow, keyboard controls, hidden states, persistence during polling, and no mutation requests from visibility controls. Type/unused-code checks, build, and browser tests were run.

**Completion evidence:** the recorded full UI suite reports **61 passed**, followed by a pushed implementation commit and PR #52. [E1, E2, E3]

**Failure branch actually observed:** two initial tests failed because their interactions/expectations did not account for rows disappearing or being hidden. The test changes adapted the interaction while retaining checks of stored selection state. They were not simply deleted. [E2, G4]

**Possible endpoint:** tested PR ready. The agent explicitly reported “Not merged or installed locally yet.”

### B. Prepare a local preview only when requested

**Trigger:** you said, **“Run locally so I can check how it looks like.”** [E4]

**Observed checks before preview:** confirm the implementation revision, compare backend builds, identify the existing instance, and ensure no foreground work/call is active. Back up the current frontend assets.

**Observed installation method:** put new assets in place before HTML, retain older hashed assets for already-open tabs, then check installed files and the served HTML. Recheck instance identity and selected preparation settings. The script produced a manifest recording no server restart and 16 verified installed files. [E5, L1]

**Completion evidence:** browser checks against the existing HTTPS instance recorded no page errors or mutation requests; the user received a Settings-page link. [E6]

**What is reusable:** compatibility checking, reversible preview, preserving instance/state, and a real user-facing link.

**What is not:** the particular temporary script, PID, source directories, or assertions about one historical cancelled run. Those are incident-specific implementation details.

### C. Wait for acceptance and a separate release instruction

**Trigger:** after preview, you said, **“great, let's merge it and make update to 0.9.3 version and publish to npm.”** [E7]

This supports acceptance and release authorization **for this change**. It is not permanent permission to release later work.

If the user stops at preview, the workflow stops here. A rejected preview would need revised work and another inspection; that return path is a proposed future behavior, not something exercised in this episode.

### D. Prepare the release and qualify the final revision

**Input:** accepted change, requested version, and explicit publication instruction.

**Observed work:** update package/lock versions, changelog, README, setup instructions, website release copy, and version-dependent package/site assertions. Run checks, build, release tests, isolated package smoke, and diff checks. Commit the release preparation to the same PR. [E8]

**Failure branch actually observed:** package smoke initially failed downloading a dependency with HTTP 404. The agent inspected the log and retried that check after a delay. The subsequent chained command reached commit/push. This supports that the retry cleared the check, not a proven diagnosis of why the registry returned 404. It is not evidence that arbitrary failures should be retried. [E9]

**Completion evidence:** the final PR head was `0234b90…`; application and macOS/Windows tray checks were all reported successful before merge. [E10]

The preview was built from `7b65f4d…`. The later release-preparation commit changed release metadata/docs/assertions, not the implementation component. The reconstruction keeps these revisions separate instead of claiming the exact same commit was previewed and merged.

### E. Merge and start the existing release machinery

**Observed work:** merge PR #52 with an exact-head check, fast-forward the main checkout, create the version tag, and push it. [E11]

**Completion evidence:** GitHub records the PR merged into commit `2bbf5b2…`. The release run for `v0.9.3` and the website run on `master` both identify that same commit. [G1, G2, G3]

**Actual release prerequisites, from the configuration at that revision:** the source must already be on master; version and lockfile must agree; application qualification and platform checks must succeed before publication. [G5]

These are established dependencies, unlike two commands merely happening consecutively in a transcript.

### F. Let publication and website delivery follow their real dependency

The website job was created at **16:21:50 UTC**, before the tagged release job at **16:21:54 UTC**. It waited for the matching npm version rather than deploying early.

- Release publication step completed successfully at **16:29:41 UTC**.
- The website's npm-availability gate completed at **16:32:31 UTC**.
- The website job completed successfully at **16:32:40 UTC**. [G2, G3]

The tagged configuration confirms the gate checks version/copy consistency and npm `latest` before deployment. The gate has explicit failure handling and a finite retry policy. [G6]

**What this means:** “start website deployment after publishing” is an inaccurate reconstruction. The correct relation is **website deployment may proceed only after its registry/version gate passes**, even if the job started earlier.

### G. Verify the distributed artifact, then close the episode

**Observed checks:** query the registry, install the exact published version into a fresh temporary directory, check the CLI version, required shipped files, and the new session-list UI asset. A production dependency audit was also invoked. [E12]

**Results:** the registry reported `latest: 0.9.3`; the fresh installation reported `draken 0.9.3`; package/UI checks passed. The retained audit artifact reports zero vulnerabilities. GitHub independently confirms both historical delivery jobs succeeded. [E12, L2, G2, G3]

**Historical completion message:** package published, fresh installation verified, website deployment completed, local instance not restarted. [E13]

**Limit:** a successful website workflow is not an independent browser check of the public website's served content. No such check was established for this episode. The local script/manifest support the no-restart claim, but are surviving local artifacts, not immutable attestations.

---

## 3. What belongs in the workflow library

**One candidate workflow:** the complete scenario above, with PR, preview, and release endpoints and separate permissions.

**Reusable building blocks within it:**

- Qualify a change while preserving existing behavior.
- Install a compatible, reversible local preview.
- Prepare and qualify a versioned release.
- Verify a published package with a fresh installation.
- Observe the site-release dependency and outcome.

**Exceptions, not standard steps:** fixing the particular browser-test interactions and retrying the particular dependency download.

**Not learned yet:** that every visual change should follow this path, that every user wants a preview, or that this is the only valid release process. One complete example supports a candidate, not a universal policy.

## 4. Evidence map

`R…` references identify permission-checked indexed originals in the selected engineering session. They are not copied raw transcripts on this web page. GitHub links refer to the historical PR, commits, and runs.

| Reference | Support |
|---|---|
| E1 | R43651–R43659: original request, worktree creation, existing component/styles/tests |
| E2 | R43664–R43689: implementation, initial failures, test adaptation, 61-test success and commit |
| E3 | R43690–R43692: PR creation and explicit unmerged/not-installed handoff |
| E4 | R43693: user requests local inspection |
| E5 | R43694–R43705: preview preparation and invocation; supplemented by L1 |
| E6 | R43706–R43714: local browser checks, no mutation/error result, preview handoff |
| E7 | R43715: user accepts and authorizes version bump, merge, and npm publication |
| E8 | R43716–R43734: release metadata, assertions, and check sequence |
| E9 | R43735–R43743: package-download failure, investigation, successful retry chain |
| E10 | R43744, R43805–R43807: updated PR, final head and successful checks |
| E11 | R43808–R43816: exact-head merge, tag push, release-run observation |
| E12 | R43817–R43822: registry, fresh installation, audit invocation and site-run observation |
| E13 | R43823: final assistant report, treated as a claim and corroborated where possible |
| G1 | [PR #52](https://github.com/mehanig/draken/pull/52): merged revision, timing, changed files |
| G2 | [Release run](https://github.com/mehanig/draken/actions/runs/44565249101): historical jobs/steps and outcomes |
| G3 | [Website run](https://github.com/mehanig/draken/actions/runs/44565234871): same revision, gate and delivery timing |
| G4 | [Implementation commit](https://github.com/mehanig/draken/commit/7b65f4dc3e24f1f7e61b9f78a11c55789769f9da): actual component and test changes |
| G5 | [Release configuration at the merged revision](https://github.com/mehanig/draken/blob/2bbf5b23b9ac5a0872c9d8795cdda76f2a120063/.github/workflows/release.yml) |
| G6 | [Website workflow](https://github.com/mehanig/draken/blob/2bbf5b23b9ac5a0872c9d8795cdda76f2a120063/.github/workflows/web-deploy.yml) and [version/registry gate](https://github.com/mehanig/draken/blob/2bbf5b23b9ac5a0872c9d8795cdda76f2a120063/scripts/site-release.cjs) at the same revision |
| L1 | Retained local preview script and manifest: commit, backup, compatibility/state checks, no-restart result |
| L2 | Retained audit JSON at the path recorded in R43819: zero reported production vulnerabilities; mutable local artifact |

## 5. How this differs from the first output

The first output used 16 tail records and interpreted two batches independently. This reconstruction inspected **120 records in five pages**, found **106 within the actual episode**, and stopped at its initiating request. The other 14 records belong to the preceding release and were not merged into this workflow.

The episode runs from **14:58:31 to 16:32:55 UTC**. Six in-episode records were clipped by packet preparation; five contain upstream truncation markers, possibly overlapping those six. Where important details were incomplete, pinned Git configuration/changes and read-only historical run data supplied additional evidence. This is complete at the **objective → decisions → major steps → outcome** level, not a claim that every command/output byte is available.

**This was an assistant-led reconstruction using the evidence boundary, not output from a newly automated workflow reconstructor.** No additional standalone Pi extraction calls were made; the original pilot remains at two calls. The present assistant's analysis is still model work. The method and limitations are recorded separately so the next implementation can reproduce the process rather than merely copy this diagram.

[How the reconstruction was performed and what to implement next](workflow-reconstruction-method.md)
