import type Database from 'better-sqlite3';
import type { Evidence } from '../types';
import { cleanText, digest, sourceKey, type NormalizationVersion } from '../sync/normalize';
import { RecordReader, type RecordPointer, type NormalizationCache } from '../sync/jsonl';
import { getSourceRoots, sessionId, validIdentity, type RootInput, type SourceIdentity } from '../sources/registry';
import type { AgentEntryRow, SourcedEntryRow } from './rows';

export interface FrozenPointer {
  version: 1 | 2;
  source?: SourceIdentity;
  original: RecordPointer;
  normalization: NormalizationVersion;
  edit?: RecordPointer & { entry_id: string; event_key: string; normalization: NormalizationVersion };
  clip?: { limit: number; normalization: NormalizationVersion };
  text_hash: string;
}
const pointers = new WeakMap<Evidence, FrozenPointer>();
export function withEvidenceRef(item: Evidence, ref: string): Evidence {
  if (item.ref === ref) return item;
  const copy = { ...item, ref }, pointer = pointers.get(item);
  if (pointer) pointers.set(copy, pointer);
  return copy;
}
const EXCERPT_MARKER = '\n[excerpt truncated]';
const UNAVAILABLE_EVIDENCE = 'Original session evidence is unavailable or changed. Restore the original session file; Draken does not keep a text copy.';
/** The saved location of a row's original record. A row saved without one gives a pointer that RecordReader.read refuses as invalid. */
export const recordPointer = (row: { [Key in keyof RecordPointer]: RecordPointer[Key] | null }): RecordPointer => ({ record_offset: row.record_offset, record_bytes: row.record_bytes, record_hash: row.record_hash }) as RecordPointer;
/** Evidence as saved in sync_items and context_json: its metadata and a pointer to the original record, never the text. */
export type SavedEvidence = Omit<Evidence, 'text'> & { text?: string; source_pointer?: FrozenPointer };
export function encodeEvidence(item: Evidence, pointer: FrozenPointer): string {
  const { text: _text, unavailable: _unavailable, ...metadata } = item;
  return JSON.stringify({ ...metadata, source_key: sourceKey(item), source_pointer: pointer });
}

/** Live frozen membership, attribution and projection require original records.
 * Copied-text compatibility belongs to migration, not snapshot reads.
 * Share one reader per snapshot/request rather than reopening a file per item. */
export class EvidenceReader {
  private reader: RecordReader;
  private paths = new Map<string, string | undefined>();
  constructor(private db: Database.Database, root: RootInput = getSourceRoots(), cache?: NormalizationCache) { this.reader = new RecordReader(root, cache); }
  project(item: Evidence, pointer: FrozenPointer): string {
    if (pointer.version !== 1 && pointer.version !== 2) throw new Error('Unknown frozen pointer version');
    const source: SourceIdentity = pointer.version === 1 ? { agent: 'pi', external_id: item.session_id, parser_version: 1 } : pointer.source!;
    if (pointer.version === 2 && (!validIdentity(source) || sessionId(source) !== item.session_id)) throw new Error('Frozen source identity changed');
    if (item.agent && item.agent !== source.agent) throw new Error('Frozen agent attribution changed');
    if (!this.paths.has(item.session_id)) this.paths.set(item.session_id, (this.db.prepare('SELECT path FROM agent_sessions WHERE id=?').get(item.session_id) as { path: string } | undefined)?.path);
    const paths = [...new Set([this.paths.get(item.session_id), item.source_path].filter((value): value is string => Boolean(value)))];
    for (const file of paths) {
      try {
        const original = this.reader.read(item.session_id, file, pointer.original, item.entry_id, item.event_key, pointer.normalization, undefined, source);
        if (original.role !== item.role || original.timestamp !== item.timestamp) throw new Error('Frozen attribution changed');
        let text = original.text;
        if (pointer.edit) {
          const edit = this.reader.read(item.session_id, file, pointer.edit, pointer.edit.entry_id, pointer.edit.event_key, pointer.edit.normalization, undefined, source);
          if (edit.type !== 'context_edit' || edit.target_id !== item.entry_id || edit.replacement === null) throw new Error('Invalid frozen edit');
          text = edit.replacement;
        }
        if (pointer.clip) {
          if (pointer.clip.limit !== 2000) throw new Error('Unknown frozen excerpt limit');
          // The saved hash says which text was saved. An earlier version marked a whole text as clipped when it was
          // exactly as long as a clipped one; such a text is returned whole.
          const clipped = cleanText(text, pointer.clip.limit, pointer.clip.normalization);
          if (digest(clipped) === pointer.text_hash) text = clipped;
        }
        if (digest(text) !== pointer.text_hash) throw new Error('Frozen projection changed');
        return text;
      } catch { /* try the next saved path; if none match, this fails below as unavailable */ }
    }
    throw new Error(UNAVAILABLE_EVIDENCE);
  }
  read(value: string | SavedEvidence, tolerateUnavailable = false): Evidence {
    const encoded: SavedEvidence = typeof value === 'string' ? JSON.parse(value) : value;
    const { source_pointer, source_key, ...metadata } = encoded;
    let item: Evidence;
    try {
      if (!source_pointer) throw new Error(UNAVAILABLE_EVIDENCE);
      item = { ...metadata, text: this.project(metadata as Evidence, source_pointer) };
    }
    catch (error) {
      if (!tolerateUnavailable) throw error;
      item = { ...metadata, text: '', source_key, unavailable: UNAVAILABLE_EVIDENCE } as Evidence;
    }
    if (source_pointer) pointers.set(item, source_pointer);
    return item;
  }
  freeze(item: Evidence): string {
    const previous = pointers.get(item);
    if (previous) return encodeEvidence(item, previous);
    const row = this.db.prepare('SELECT e.*,s.agent,s.external_id FROM agent_entries e JOIN agent_sessions s ON s.id=e.session_id WHERE e.session_id=? AND e.entry_id=?').get(item.session_id, item.entry_id) as SourcedEntryRow | undefined;
    if (!row || row.event_key !== item.event_key || !row.record_hash) throw new Error('Cannot freeze evidence without its verified source record');
    const pointer: FrozenPointer = { version: row.agent === 'pi' ? 1 : 2, ...(row.agent !== 'pi' ? { source: { agent: row.agent, external_id: row.external_id, parser_version: row.parser_version ?? 1 } } : {}), original: recordPointer(row), normalization: row.normalization ?? 2, text_hash: digest(item.text) };
    if (row.effective_id !== null) {
      const edit = this.db.prepare('SELECT * FROM agent_entries WHERE id=? AND session_id=?').get(row.effective_id, item.session_id) as AgentEntryRow | undefined;
      if (!edit || edit.target_id !== item.entry_id || !edit.record_hash) throw new Error('Cannot freeze an unverified context edit');
      pointer.edit = { ...recordPointer(edit), entry_id: edit.entry_id, event_key: edit.event_key, normalization: edit.normalization ?? 2 };
    }
    // Clipped means cut to 2000 characters with the marker added. Length alone does not show it: a whole text can be exactly that long.
    if (row.effective_length > 2000 && item.text.length === 2000 + EXCERPT_MARKER.length && item.text.endsWith(EXCERPT_MARKER)) pointer.clip = { limit: 2000, normalization: 2 };
    pointers.set(item, pointer); return encodeEvidence(item, pointer);
  }
  close() { this.reader.close(); this.paths.clear(); }
}
