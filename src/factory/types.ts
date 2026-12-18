import type { Enrichment } from '../factory-enrichment';
import type { ContractDecision, ContractMatchInput, TaskWorkflow, WorkflowGraph } from '../workflow-learning';

export interface WorkflowLocation {
  kind: 'repository' | 'folder' | 'unavailable';
  key: string;
  path: string;
  name: string;
}
export type SavedEnrichment = { status: 'pending' | 'running' | 'failed' | 'ready'; value?: Enrichment };
/** A learned block graph as Factory shows it; the DOT file at path is the workflow. */
export type SavedGraph = { status: 'running' | 'failed' } | { status: 'ready'; value: WorkflowGraph; path: string; revision: string;
  /** Outside-effect blocks a run can allow, including those of called workflows. */
  outside: { id: string; label: string }[]; calls: Record<string, string>; change: string; updating: boolean; problem?: string;
  /** Names along a chain of calls that comes back to itself (A, B, A). Such a workflow cannot run. */
  loop?: string[];
  /** The repository no longer does this procedure (found from its commits); the workflow cannot run until relearned. */
  outOfDate?: string;
  /** Repository changes confirmed to affect this workflow, applied at the next preparation. */
  pendingChanges?: { fact: string; reason: string }[];
  /** Blocks changed since the version the workflow's latest run used; cleared by the next run. */
  notRun?: NotRun };
export type NotRun = { added: string[]; updated: { id: string; before: string }[]; removed: string[] };
interface FactoryProposal {
  enrichment?: SavedEnrichment;
  graph?: SavedGraph;
  location: WorkflowLocation;
  id: string;
  model: string;
  createdAt: string;
  decision: ContractDecision | null;
  aliases?: string[];
  /** Disabled in Factory: shown, but not offered, run or prepared. */
  disabled?: true;
  task?: { workflow: TaskWorkflow['workflow']; limitations: string[]; reason: string; request: string; exampleCount?: number | null };
  evidence: ContractMatchInput[];
}
export interface FactoryPage {
  proposals: FactoryProposal[];
  nextCursor: number | null;
  unavailable: number;
  learning: 'enabled' | 'paused';
  preparationErrors?: number;
}
