import type { AgentKind } from '../types';

/** Shapes of rows read from the database. better-sqlite3 returns untyped rows, so each query result is cast once,
 * to one of these or to a small inline shape naming exactly the selected columns. */
export interface AgentEntryRow {
  id: number; session_id: string; entry_id: string; parent_id: string | null; timestamp: string; type: string; role: string; event_key: string;
  is_activity: number; active: number; present: number; target_id: string | null;
  /** Null only for entries whose original record could not be located when pointers were introduced. */
  record_offset: number | null; record_bytes: number | null; record_hash: string | null;
  text_length: number; replacement_length: number; effective_length: number; effective_id: number | null;
  normalization: 1 | 2; parser_version: 1;
}
/** An entry with the columns of its session that reading the original file needs. */
/** external_id is always set: the agents-v1 migration filled it and every insert writes it. */
export interface SourcedEntryRow extends AgentEntryRow { agent: AgentKind; external_id: string }
export interface LocatedEntryRow extends SourcedEntryRow { path: string; file_identity: string }
export interface LiveCallRow { id: string; sync_id: number; status: string; started_at: string; ended_at: string | null; end_reason: string }
export type Count = { n: number };
export type Setting = { value: string };
