export interface WorkspaceRun {
  id: string; ref: string; commit: string; status: string; detail: string; createdAt: string;
  workflowId?: string; task?: string; inputs?: Record<string, string>; sessionId?: string;
  modelCalls: number | null; stages: { name: string; status: string }[]; patchBytes: number;
}
/** A run as listed on the Runs tab: named by its workflow. */
export type ListedRun = WorkspaceRun & { workflowName: string };
export interface RunsPage { runs: ListedRun[]; next: string | null }
/** One run inspected: what each block did, what it cost and which outside actions it allowed. */
export type RunDetail = ListedRun & {
  allow: string[]; costUsd: number | null;
  blocks: { label: string; status: string; next: string; why: string; summary: string }[];
};
export interface WorkspacePage { maxCalls: number | null; available: boolean; repository: string; agentAvailable: boolean; runs: WorkspaceRun[] }
