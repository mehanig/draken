import type { WorkflowGraph } from '../workflow-learning';

export interface WorkspaceRun {
  id: string; ref: string; commit: string; status: string; detail: string; createdAt: string;
  /** The folder of the repository the run is in. */
  repository: string;
  workflowId?: string; task?: string; inputs?: Record<string, string>; sessionId?: string;
  modelCalls: number | null; stages: { name: string; status: string }[]; patchBytes: number;
  /** The earlier run whose uncommitted changes this run started from. */
  continueFrom?: string;
  /** Set on a run that another run started at a call block (the block's id in that run's graph): its workflow belongs to this run's repository. */
  parent?: { run: string; block: string };
  /** Set on the research run of a plan: the plan. */
  plan?: number;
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
  /** While the run is going: the block it is in, since when, and the agent's latest action (times are absent for runs recorded before they were kept).
   * `asking` is set while the run waits at a question block for a person's answer. */
  current: { id: string; label: string; startedAt: string | null; tool: string | null; action: string | null; actionAt: string | null; asking: boolean } | null;
  /** The runs this run started at call blocks, each in the repository of its workflow, oldest first. Their blocks are shown in `graph` and `blocks`
   * under the call block; calls and cost are each run's own plus those of the runs it started. */
  children: { id: string; block: string; workflowName: string; repository: string; status: string; modelCalls: number | null; costUsd: number | null }[];
};
/** A repository Factory runs workflows in, as saved in Settings → Repositories. */
export interface FactoryRepository {
  /** The repository's folder: its canonical absolute path, which is also what names it. */
  path: string;
  /** The folder's own name, for display. */
  name: string;
  /** The repository's address: `origin` inside a run, and where the GitHub connector reads issues. Empty when not set. */
  remote: string;
  /** A Docker-format environment file given to the agent's container. Empty when not set. */
  envFile: string;
  /** A Docker-format environment file given only to the containers that run script blocks. Empty when not set. */
  scriptEnvFile: string;
}
/** `repositories` are the folders of the repositories Factory runs in; `runs` are the latest runs in any of them. */
export interface WorkspacePage { maxCalls: number | null; parallelRuns: number;
  /** How much the model of a run thinks before it acts: off, low, medium or high. */
  thinking: string; available: boolean; repositories: string[]; agentAvailable: boolean; runs: WorkspaceRun[] }
