import type { PlanItem } from './check';

/** Where an item is: before approval, waiting its turn, at work, or ended. `no_workflow`: no saved workflow can do it yet. */
export type ItemState = 'proposed' | 'no_workflow' | 'approved' | 'waiting' | 'running' | 'needs_you' | 'done' | 'blocked' | 'removed';
/** `review`: an item waits for the person (approval, an answer, or a blocked item). */
export type PlanState = 'researching' | 'failed' | 'stopped' | 'review' | 'running' | 'done';
/** An item as the plan's page shows it. `workflow` is the saved workflow's ID. */
export interface PlanItemView extends PlanItem {
  images: NonNullable<PlanItem['images']>;
  state: ItemState;
  /** The saved workflow's purpose and the repository's name, for display. */
  workflowName: string; repositoryName: string;
  /** The labels of the outside actions the item allows, and every outside action its workflow has. */
  outside: { id: string; label: string; allowed: boolean }[];
  /** The workflow's inputs with their labels, in the workflow's order. */
  inputFields: { name: string; label: string; required: boolean }[];
  /** Set when Draken proposes this item changed: what changed and why. */
  change: string | null;
  /** The Inbox message that does the item, once it started, and what its runs cost. */
  messageId: number | null; costUsd: number | null;
}
export interface PlanSummary { id: number; request: string; repository: string; repositoryName: string; state: PlanState; itemCount: number; doneCount: number; createdAt: string; updatedAt: string }
export interface PlanView extends PlanSummary {
  understood: string; notInPlan: string[]; unknown: string[];
  /** Whether the repository's AGENTS.md was given to the research. */
  agentsFile: boolean;
  /** Why the research failed, when it did. */
  problem: string | null;
  items: PlanItemView[];
  /** What making and checking the plan cost; `runId` is set for a research run. */
  work: { kind: 'search' | 'research' | 'check'; itemKey: string | null; runId: string | null; note: string | null; costUsd: number | null; createdAt: string }[];
  /** Research, checks and every item's runs together; null when nothing has a known cost yet. */
  totalUsd: number | null;
}
