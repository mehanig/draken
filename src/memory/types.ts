export interface HistoryRecord {
  ref: string;
  kind: 'session' | 'discussion' | 'decisions' | 'carry_forward';
  session_id: string | null;
  sync_id: number | null;
  /** Always null. It stays in the record because a record's reference is a hash of the whole record: removing the field would change every existing reference. */
  origin_ref: null;
  title: string;
  workspace: string;
  role: string;
  at: string | null;
  qualification: string;
  text: string;
  /** Comparable only within one original source session. */
  sequence?: number;
}
export interface HistoryQuery {
  question: string;
  session_id?: string;
  session_ids?: string[];
  kind?: 'sources' | 'conversation';
  recent?: boolean;
  /** Number of original records to retrieve, at most 40. */
  limit?: number;
  topics?: string[];
  sync_id?: number;
  before?: string;
}
export interface HistoryResults {
  mode: 'hybrid';
  results: (HistoryRecord & { offset: number; score: number; lead?: string })[];
  limitations: string;
}
export const HISTORY_PAGE_CHARACTERS = 4000;
export interface HistoryPage {
  record: HistoryRecord;
  offset: number;
  total: number;
  neighbors: HistoryRecord[];
}
export interface HistoryUpdate {
  stage: 'scanning' | 'downloading' | 'loading' | 'indexing' | 'searching' | 'reading';
  completed: number;
  total: number;
  remaining_seconds: number | null;
  downloaded_bytes: number;
  download_total_bytes: number;
}
export interface HistoryProgress {
  active: boolean;
  background?: boolean;
  queued: number;
  elapsed_ms: number;
  updated_at: number | null;
  work: HistoryUpdate | null;
}
export type ReportHistory = (update: HistoryUpdate) => void;
export const historyUpdate = (stage: HistoryUpdate['stage'], fields: Partial<Omit<HistoryUpdate, 'stage'>> = {}): HistoryUpdate => ({
  stage, completed: 0, total: 0, remaining_seconds: null, downloaded_bytes: 0, download_total_bytes: 0, ...fields,
});
export interface Embedder {
  readonly fingerprint: string;
  ready(): boolean;
  setup(report?: ReportHistory, allowDownload?: boolean): Promise<void>;
  embed(text: string, query: boolean): Promise<Float32Array>;
  embedMany?(texts: string[], parallel?: boolean): Promise<Float32Array[]>;
}

/** Messages between the server and its history worker process. Both ends are Draken's own code. */
export type HistoryRequest = { id: number } & (
  | { method: 'prepare'; before?: string }
  | { method: 'search' | 'search-prepared'; query: HistoryQuery }
  | { method: 'read' | 'read-prepared'; ref: string; offset: number; before?: string });
export type HistoryReply = { id: number; progress?: Partial<HistoryUpdate> | null; value?: unknown; error?: true };
/** Messages between the history worker and one embedding thread. */
export type EmbedRequest = { id: number; text: string; query: boolean };
export type EmbedReply = { id: number; vector?: ArrayBuffer; error?: true };
