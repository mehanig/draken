import type { WorkflowGraph } from '../workflow-learning';

export interface WorkspaceRun {
  id: string; ref: string; commit: string; status: string; detail: string; createdAt: string;
  workflowId?: string; task?: string; inputs?: Record<string, string>; sessionId?: string;
  modelCalls: number | null; stages: { name: string; status: string }[]; patchBytes: number;
  /** The earlier run whose uncommitted changes this run started from. */
  continueFrom?: string;
}
/** A run as listed on the Runs tab: named by its workflow. */
export type ListedRun = WorkspaceRun & { workflowName: string };
export interface RunsPage { runs: ListedRun[]; next: string | null }
/** One run inspected: what each block did, what it cost and which outside actions it allowed. */
export type RunDetail = ListedRun & {
  allow: string[]; costUsd: number | null;
  /** The graph the run used (calls resolved); null for runs from before graphs. */
  graph: WorkflowGraph | null;
  /** Blocks that came from a called workflow: their id prefix and that workflow's name (nested calls have longer prefixes). */
  calls: { prefix: string; name: string }[];
  blocks: { id: string; label: string; status: string; nextId: string; next: string; why: string; summary: string }[];
  /** While the run is going: the block it is in, since when, and the agent's latest action (times are absent for runs recorded before they were kept). */
  current: { id: string; label: string; startedAt: string | null; tool: string | null; action: string | null; actionAt: string | null } | null;
};
export interface WorkspacePage { maxCalls: number | null; parallelRuns: number; available: boolean; repository: string; agentAvailable: boolean; runs: WorkspaceRun[] }
