# Repository paths and saved-result cleanup

This is part of the chat/voice workflow PR, not a release or authorization to run a live workflow.

## Failure and change

After a reboot, Factory reported no runs even though three execution receipts remained on disk. Repository keys included the Git directory's device number, inode and creation time. Those values are not a stable identity for the user's checkout.

Repository identity now uses its canonical absolute path. Symlinks, subdirectories and linked worktrees resolve to the common repository; nested repositories and separate clones remain separate. New requests record that path. Old requests retain their original bytes and use the path in `work/source.json`, or their saved workflow location if no snapshot was produced. No source-history reads or database migration are needed to recover run history.

The UI groups workflows by path and matches execution history by path, rather than comparing obsolete location keys. Saved logs and runs no longer disappear merely because Docker, the agent or current enrichment is unavailable. The Run form still requires ready guidance and a configured execution environment. History remains under each workflow; this does not add a separate all-runs page.

Existing discovery IDs, enrichment revisions, failures, spending and execution receipts are not rewritten. New runs can use saved guidance with an older location key: the host and authenticated Factory source compare repository paths, while the session contract still requires the matching saved workflow/enrichment pair. Operator-supplied plans retain their repository check.

## Caller and dead-code review

- `Factory.tsx` and `FactoryWorkspace.tsx`: replaced key-based grouping/matching with paths; removed the unused workspace `locationKey` response field and prop. History does not depend on Run availability.
- `workspace.ts`: reads an individual log's request directly instead of scanning every run; uses the discovery already loaded at launch instead of loading it again through `requireEnrichment`; removed the duplicate revision callback check.
- `discovery.ts`: removed the recursive proposal-reader wrapper and comparison replay path. Completed recurring workflows use their stored display after current metadata permission checks.
- `consolidation.ts`: removed receipt rehashing, lineage walks, model-result revalidation and presentation reconstruction on reads. Reads check the selected tasks' current permissions and return the saved display. Batch/workflow hash builders had no remaining application caller and were removed; fixture construction stays in tests.
- `episode-store.ts`: stopped replaying old reconstruction prompts, recipe hashes and partition-review receipts when reading completed tasks. Removed the old excerpt-mode branches and a review-payload helper used only by tests. New reconstruction still validates model responses and reads needed original excerpts; permission checks after inference do not reread those excerpts.
- `process-store.ts`: matching and saved-task reads reuse stored fragments and metadata. Original records are loaded only for callers that need their text. Initial process validation remains in `preparedProcess()` at save time.
- `enrichment.ts`: removed the extra validation round trip for completed guidance; the new execution session still checks its workflow/enrichment contract.
- Removed unused `LearningRow` exports/fields and the unused public `validateWorkflow` re-export. No unused-code ignores were added.

This is not a claim that every older source reader in Draken has been refactored. Explicit workflow creation still uses the evidence public contract; its separate task-source reading path is not replaced by a transcript archive or a second evidence implementation.

## Qualification

In an isolated checkout, 927 unit/contract tests and all 82 browser tests passed, along with typechecks, Knip, production build and the production-only package smoke (zero audit findings). The optional Docker test is run separately. Tests requiring obsolete inode identity or repeated validation of completed results were replaced; first-time validation, permission revocation, cancellation, accounting, aliases and immutable receipt coverage remain.

The Docker qualification uses a disposable repository and deterministic SDK, with a saved workflow carrying a legacy location key. It tests both text and native voice application paths, not real-model recognition or spoken audio. The first attempt failed because the restarted local Docker daemon inherited the desktop session bus rather than the standard user bus. Restarting the idle daemon with the standard user bus fixed container startup; this is a local environment correction, not a networking or privilege-policy change in Draken.

A private copy of the local saved data exercises the actual Factory API and desktop/mobile UI, including the previously hidden blocked chat run and View log. It checks that all 13 saved guidance objects and all three original request receipts remain unchanged. No live database edits, preparation calls or live workflow execution are part of this qualification.

Performance: both Factory and workspace APIs read saved records; workspace history scans request files and reads status metadata for the latest ten matching runs. Legacy requests add one snapshot-metadata read each, with a database fallback only when no stored path is available. Individual log reads no longer scan all requests. With 13 saved workflows and three runs, the two API requests together took 19.3–24.9 ms warm. Factory navigation took 64.7 ms desktop and 54.7 ms mobile. The first combined request took 232.6 ms, including 179.6 ms opening/initializing the private harness database; this cold result exceeds 100 ms and is not presented as warm navigation performance. There were no browser errors or mutating browser requests.
