# Start saved workflows from chat and voice

Approved scope: add a conversational entry point to existing Factory execution, following the workflow-creation integration. Keep one executor and one Pi session; no scheduler, queue, branch schema or new orchestration system.

## Flow

1. The existing model-planning step requires an explicit answer, create-workflow, start-workflow or clarification decision for actual user turns, using the configured final model. A request to do engineering work need not name a workflow. Only the actual user turn authorizes an action; historical quotations and assistant suggestions do not.
2. A shared Factory operation handles text and voice. Use saved catalog definitions and input descriptions, not another search of original session files. An empty historical search must not prevent selecting an existing workflow.
3. The configured final model selects a workflow and resolves its declared inputs, repository ref and delivery scope from the request and conversation. Ask a focused question for missing or ambiguous information. Do not silently create/enrich workflows, change repository configuration or broaden delivery scope.
4. Call the existing Factory start operation with workflowId, inputs, ref and a stable request ID. Preserve authentication, permissions, repository checks, environment requirements, ownership and execution allowances.
5. Return an application receipt containing actual launch status, run ID and Factory link. Text and voice report started, blocked and failed accurately; started is not completed.

## Authorization, retries and cancellation

- No mandatory extra confirmation when the request is explicit and complete. Clarification can complete an earlier explicit request; an unrelated acknowledgement cannot authorize execution.
- Bind the action to the actual persisted user turn and its accounting owner. Deduplicate repeated callbacks, delivery retries and reconnects. Retain failed attempts without automatic paid replay.
- Before launch, Stop, a superseding turn or cancellation prevents execution. Recheck turn ownership immediately before starting.
- Once launched, the Factory run has its own lifetime. Closing chat, disconnecting voice or stopping speech must not silently cancel it. Existing Factory cancellation remains available.
- Tokens stay in memory, never in prompts, transcripts or saved action receipts.

## Implementation boundaries

- Keep model action recognition in the existing planning step and expose it through the evidence module's public contract. No Factory imports or other host dependencies inside that module.
- Share selection, clarification and launch handling between text and voice. Use the configured final model and existing invocation accounting for selection; execution retains its separate existing allowance.
- Reuse workspace request receipts for execution identity. Add only the durable action metadata needed to retain a conversational attempt and prevent replay.
- Reuse saved workflow guidance and conditional delivery inputs. Do not regenerate guidance per run or introduce new executors.

## Qualification

- Explicit complete text and voice requests launch exactly once through the shared operation.
- Missing inputs and ambiguous workflows clarify without launching; non-ready workflows report missing preparation.
- Discussion, quotations, hypothetical requests and unrelated acknowledgements cannot launch.
- Conditional delivery scope reaches the existing run plan unchanged.
- Duplicate callbacks and interrupted result delivery do not duplicate execution or spend another selection call.
- Cancellation before launch prevents it; interruption after launch does not kill the run.
- Preserve creation, source permissions, accounting, failure receipts, execution ownership and evidence-module independence tests.
- Build and test in an isolated checkout, leaving the live build untouched. An authorized disposable execution is required before claiming real model/tool execution works end to end.

Not included: conversational cancellation, live progress narration, automatic completion announcements, automatic workflow creation/consolidation or execution from untrusted history.

## Implementation and qualification results

Implemented on `feat/chat-workflow-execution`. The shared operation is `src/factory/start-from-chat.ts`; text and native voice use it and the existing `startWorkspace()` executor. `workflow_launch_requests` retains attempt identity, selection output and actual receipts. No release, deployment, live catalog rewrite or live-repository execution is part of this change.

Validation in an isolated checkout:

- 931 unit/contract tests passed. The additional Docker test is skipped in the ordinary suite and was run separately.
- Server/client typechecks, Knip, production build and all 81 browser tests passed.
- Production-only package installation/startup smoke passed with zero audit findings and zero real provider calls.
- Text HTTP and native voice HTTP paths each launched a disposable workflow through the real Factory executor and Docker tools. Each run used two deterministic SDK fixture calls, wrote and checked a marker inside its container, retained a patch and left the host checkout unchanged. The voice run completed after the call was closed. Both used synthetic conversation/model responses and no real provider calls; this is execution-path proof, not model recognition or live-audio proof.
- Synthetic tests cover clarification continuity, exact input/delivery-scope forwarding, aliases, non-ready/wrong-repository selections, bearer-token forwarding without persistence, failed attempts without replay, duplicate delivery, receipt recovery, pre-launch cancellation and post-launch interruption. Existing creation, source-permission, accounting and standalone evidence-module tests remain intact.

To repeat the disposable Docker test, configure the Docker/image variables from the [Factory guide](factory-enrichment.md), build, then run:

```sh
DRAKEN_TEST_FACTORY_DOCKER=1 node --test --test-name-pattern='real Factory' tests/chat-workflow.test.cjs
```

## Correction after the first local launch

The original optional action field was missed in the user's actual PR request and follow-up. Luna routed both through history search, and Astra's ordinary answer could acknowledge authorization without dispatching anything. Zero launch attempts were recorded.

Actual user turns now require an explicit operation in the existing planning call, using the final model in both text and voice. Missing/invalid decisions fail rather than silently becoming history questions. Start and clarification decisions need no history-search fields or original search. Requests to create a PR are execution requests, distinct from saving a reusable workflow. A user correction can renew their previous request despite an assistant's mistaken refusal. The selection step still asks for an exact branch/commit instead of guessing what version is running locally. Read-only native backend lookups cannot request actions and retain their previous model routing. Evidence selection still uses the summary model. Text planning keeps its existing answer-call reservation; there is no extra routing call or retry.

Regression tests replay the reported request/correction through text and voice with synthetic decisions, check missing-ref clarification followed by a specific ref, verify final-model accounting and require invalid decisions to fail before searching. These are routing and dispatch tests, not proof of real-model recognition.

Correction validation: 935 unit/contract tests and all 81 browser tests passed, along with typechecks, Knip, production build and production-only package smoke (zero audit findings). The additional Docker test passed separately for text and native voice application paths, with two deterministic SDK calls per run, retained patches and unchanged host checkout. No real provider calls were used.

Outstanding: an approved paid-model evaluation of intent recognition, workflow/input selection and spoken native voice behavior. Mocked decline/clarification responses do not prove a real model will always recognize discussion, quotations or ambiguous delivery scope correctly. No new paid evaluation allowance was used.
