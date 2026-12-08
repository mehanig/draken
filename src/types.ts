import type { SyncStatus } from './db/statuses';
export interface CallReadiness { ready: boolean; briefingReady: boolean; historyReady: boolean; preparing: boolean; before: string | null; error: string }
export type AgentKind = 'pi' | 'codex' | 'claude';
export interface AgentSource { id: AgentKind; name: string; enabled: boolean; roots: { path: string; status: 'present' | 'missing' | 'unavailable' }[] }
export interface ActivityWindowSettings { days: number | null; proposed_days: number | null; additional_sessions: number; confirmation_required: boolean; confirmation: string }
export interface ObservedSession {
  id: string;
  agent: AgentKind;
  external_id: string;
  path: string;
  cwd: string;
  name: string;
  included: number;
  missing: number;
  modified_at: string;
  first_message_at: string | null;
  last_message_at: string | null;
  last_message_preview: string;
  within_activity_window: boolean;
  pending: number;
}

export interface Evidence {
  agent?: AgentKind;
  ref: string;
  event_key: string;
  session_id: string;
  session_name: string;
  source_path: string;
  cwd: string;
  entry_id: string;
  sequence?: number;
  timestamp: string;
  role: string;
  text: string;
  unavailable?: string;
  source_key?: string;
}

export interface AutoIndexSettings {
  enabled: boolean; summary_enabled: boolean; summary: SummaryPreparationSettings; check_seconds: number; batch_records: number;
  phase: 'off' | 'waiting' | 'scanning' | 'indexing' | 'summarizing' | 'paused' | 'stopping' | 'error';
  pending_records: number; last_completed_at: string | null; error: string;
  pending_entries: number;
  indexing_error?: string;
  error_operation?: string;
}
export interface SummaryPreparationSettings {
  enabled: boolean;
  status: 'off' | 'waiting' | 'running' | 'paused' | 'error';
  /** Saved repository commits analyzed for workflow rebuilding, including those with no process changes. */
  workflow_commits_analyzed: number;
  prepared_entries: number; last_completed_at: string | null; error: string; error_count?: number; retry_pending?: boolean; operation?: string;
}
export interface SyncCost { usd: number | null; complete: boolean }
export type UsageRange = '6h' | '1d' | '7d' | '14d';
export type UsageBucket = '1h' | '6h' | '24h';
export interface PreparationUsageTotals {
  cost: SyncCost; completed_batches: number; entries: number; requests: number;
  incomplete_pricing: number; approximate_timing: number; failed_attempts: number;
}
export interface PreparationUsage {
  from: string; to: string; range: UsageRange; bucket: UsageBucket;
  filters: { model: string | null; operation: string | null };
  models: string[]; operations: string[];
  /** Run-level counts remain unfiltered; filters apply to recorded requests and costs. */
  active_attempts: number; totals: PreparationUsageTotals;
  buckets: (PreparationUsageTotals & { from: string; to: string })[];
}
export interface PiAccounting {
  source: 'pi-usage/catalog-pricing'; cost_usd: number | null; complete: boolean; responses: number;
  tokens: { input: number; output: number; cache_read: number; cache_write: number; reasoning: number };
  models: string[];
}

export interface ConversationState {
  readonly last_user_at: string;
  readonly expires_at: string;
  readonly ended_at: string | null;
  readonly history_before: string | null;
  readonly available_before: string | null;
  readonly update_state: 'up_to_date' | 'preparing' | 'new_info' | 'paused' | 'error';
  readonly error: string;
  /** Lets an open page notice messages saved outside a reply, such as a finished Factory run. */
  readonly last_message_id: number;
}

export interface SyncSummary {
  conversation?: ConversationState;
  id: number;
  status: SyncStatus;
  created_at: string;
  completed_at: string | null;
  briefing: string;
  decisions: string;
  carry_forward: string;
  item_count: number;
  remaining_count: number;
  snapshot_version: number;
  snapshot_at: string;
  recap: string;
  recap_state: 'empty' | 'running' | 'ready' | 'failed';
  recap_error: string;
  aggregation_cost: SyncCost | null;
}

interface SyncCard {
  conversation?: ConversationState;
  aggregation_cost: SyncCost | null;
  id: number; status: SyncSummary['status']; created_at: string; item_count: number;
  preview: string; preview_kind: 'recap' | 'previous_recap' | 'briefing' | 'empty'; busy: boolean; calls: number; needs_retry: boolean; active_call: boolean;
}
export interface PiSetupStatus {
  source: 'managed' | 'external';
  state: 'missing' | 'incompatible' | 'needs_login' | 'configured' | 'error';
  version: string | null;
  agent_dir: string;
  message: string;
  models: { model: string; state: 'configured' | 'needs_login' | 'unavailable' }[];
}

export interface HomeOverview {
  syncs: SyncCard[]; available: number; included_unreviewed: number; covered: number;
  /** Eligible indexed entries never included in a snapshot; not a cache or billing estimate. */
  new_entries: number;
  busy: boolean; active_call: boolean; next_cursor: number | null;
}

interface SyncMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

/** Measured when the briefing is written: what the snapshot holds vs. the original entries the final model received in detail. */
export interface BriefingCoverage {
  snapshot: { entries: number; from: string | null; to: string | null; projects: { path: string; entries: number }[] };
  detail: { entries: number; from: string | null; to: string | null };
}
export interface SyncDetail extends SyncSummary {
  briefing_coverage?: BriefingCoverage | null;
  /** Included in earlier snapshots, not a claim of completed preparation or review. */
  previously_included_count?: number;
  conversation: ConversationState;
  items: Evidence[];
  context: Evidence[];
  memory: { sync_id: number; decisions: string; carry_forward: string; recap?: string; status?: string; snapshot_at?: string }[];
  messages: SyncMessage[];
  busy: boolean;
  history_since: string | null;
  models: SyncModels;
  tree: TreeProgress;
}

export interface SyncModels {
  summary: string;
  final: string;
  max_invocations: number;
}

export type NodeKind = 'chunk' | 'session' | 'topics' | 'topic' | 'overview';
interface Observation {
  topic: string;
  state: 'requested' | 'in_progress' | 'reported_done' | 'validated' | 'blocked' | 'superseded' | 'unclear';
  summary: string;
  evidence: string[];
}
export interface NodeSummary { observations: Observation[]; limitations: string[] }
export interface TopicGroups { groups: { topic: string; members: string[] }[] }
export interface RecapValidation {
  status: 'valid' | 'reflowed' | 'invalid';
  reason?: string;
  line_lengths?: number[];
  characters?: number;
}
export interface ModelCallMetric {
  recap_validation?: RecapValidation;
  started_at?: string;
  finished_at?: string;
  accounting?: PiAccounting;
  task: string;
  stage: string | null;
  repair: boolean;
  model: string;
  elapsed_ms: number;
  input_characters: number;
  input_tokens_estimate: number;
  output_characters: number | null;
  output_tokens_estimate: number | null;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
}

export interface TreeRun {
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  stage: string;
  error: string;
  question: string | null;
  request_id: string | null;
}
export interface TreeProgress { busy: boolean; complete: boolean; run: TreeRun | null }

export interface ScanResult {
  files: number;
  added: number;
  warnings: string[];
}

export interface Overview {
  agents: AgentSource[];
  sessions: ObservedSession[];
  syncs: SyncSummary[];
  pending: number;
  active_sync_id: number | null;
  session_root: string;
  model: string;
  history_since: string | null;
  history_initialized: boolean;
  summary_model: string;
}
