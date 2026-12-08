import type Database from 'better-sqlite3';
import { getDb } from '../db/schema';
import { SUMMARY_PROCESS_PROMPT } from '../workflow-learning';
import { assertRecentSessions } from '../sources/activity-window';
import { Evidence, NodeKind, NodeSummary, SyncDetail } from '../types';
import { cleanText, compactSkillCall, digest, sourceKey, sourceRepresentatives } from './normalize';
import { assertEvidenceAvailable } from './store';
import { planningContext } from './evidence-scope';
import { HttpError } from '../errors';
import { modelCall } from './model-call';
import { LUNA_BATCH } from './summary-budget';
import { ReusableLeaves, type LeafInput } from './reusable-leaves';
import { PROMPT_VERSION, CHUNK_CHARS, MERGE_CHARS, OUTPUT_CHARS, BATCH_OUTPUT, LEGACY_OUTPUT, legacySummarySystem, summarySystem, citationRepairSystem, batchSummarySystem, groupingSystem } from './summary-prompts';
import { MAX_EVIDENCE } from './summary-validation';

/** What every part of building a summary tree shares: the snapshot being summarized, the run it belongs to, the
 * records it may use, and the small steps the other parts are made of (a model call, a planned node, a progress line). */
export interface SummaryNode {
  key: string;
  kind: NodeKind;
  label: string;
  summary: NodeSummary;
  sources: string[];
}
export interface Spec {
  key: string;
  kind: NodeKind;
  label: string;
  payload: unknown;
  allowed: Set<string>;
  sources: string[];
  children: string[];
  batch: boolean;
  leafInput?: LeafInput;
  reuseOnly?: boolean;
}

export type RetainedLeaves = Map<string, Spec[]>;

export function pack<T>(items: T[], cost: (item: T) => number, maxChars: number, maxItems: number): T[][] {
  const groups: T[][] = [];
  let group: T[] = [];
  let size = 0;
  for (const item of items) {
    const chars = cost(item);
    if (chars > maxChars) throw new HttpError(400, 'One summary input exceeds the safety limit; it was not silently dropped.');
    if (group.length && (size + chars > maxChars || group.length >= maxItems)) { groups.push(group); group = []; size = 0; }
    group.push(item); size += chars;
  }
  if (group.length) groups.push(group);
  return groups;
}

const sourceProjections = new WeakMap<Evidence, { text: string; event: string; id: string; clean: string }>();
export function sourceData(item: Evidence, background = false, frozenText = false) {
  let projection = sourceProjections.get(item);
  if (!projection || projection.text !== item.text || projection.event !== item.event_key) {
    projection = { text: item.text, event: item.event_key, id: sourceKey(item), clean: compactSkillCall(cleanText(item.text, Number.MAX_SAFE_INTEGER)) };
    sourceProjections.set(item, projection);
  }
  return { ...(item.agent && item.agent !== 'pi' ? { agent: item.agent } : {}), id: projection.id, workspace: item.cwd, timestamp: item.timestamp, sequence: item.sequence, role: item.role, background, text: frozenText ? item.text : projection.clean };
}

/** Evidence and models only: background preparation does not own a sync. */
export type SummaryInput = Pick<SyncDetail, 'items' | 'context' | 'models'>;
export const BACKGROUND = Symbol('background summary preparation');

export function summaryPreparationKey(input: SummaryInput): string {
  const sources = (items: Evidence[], background: boolean) => items.map(item => ({
    session: item.session_id, label: item.session_name, ...sourceData(item, background),
  }));
  return digest(JSON.stringify({
    recipe: 'summary-preparation-v2-verified-leaves',
    prompts: { PROMPT_VERSION, legacySummarySystem, summarySystem, batchSummarySystem, citationRepairSystem, groupingSystem, SUMMARY_PROCESS_PROMPT },
    budgets: { CHUNK_CHARS, MERGE_CHARS, OUTPUT_CHARS, BATCH_OUTPUT, LEGACY_OUTPUT, MAX_EVIDENCE, LUNA_BATCH },
    dependencies: ['normalization-v2', 'references-v2', 'o200k_base-gpt-tokenizer-4.1.0', 'prompt-headroom-1.2-8192'],
    models: { summary: input.models.summary, final: input.models.final, max_invocations: input.models.max_invocations },
    items: sources(input.items, false), context: sources(input.context, true),
  }));
}

export abstract class TreeState {
  protected readonly db: Database.Database = getDb();
  protected readonly sourceMap: Map<string, Evidence>;
  protected readonly primary: Set<string>;
  protected readonly accountAggregation: boolean;
  protected readonly runTable: 'sync_runs' | 'background_runs';
  protected readonly background: boolean;
  protected readonly cacheHashes = new Map<string, string>();
  protected readonly dependencies = new Map<string, Set<Evidence>>();
  protected leaves?: ReusableLeaves;
  protected processedSources = new Set<string>();
  protected readonly planningContext: Evidence[];
  protected readonly frozenScope: Evidence[];
  protected readonly tokenCosts = new Map<string, number>();
  protected retainedInputs?: { identities: Set<string>; refs: Set<string>; nextContext: number };
  protected planIdentity?: string;
  protected planningInput(): SummaryInput { return { ...this.sync, context: this.planningContext }; }
  protected async planningYield() {
    await new Promise<void>(resolve => setImmediate(resolve));
    if (this.signal.aborted) throw new HttpError(409, 'Generation cancelled');
  }
  protected preferredKeys(): string[] {
    this.planIdentity ||= summaryPreparationKey(this.planningInput());
    const saved = this.db.prepare('SELECT keys_json FROM summary_leaf_plans WHERE identity=?').get(this.planIdentity) as { keys_json: string } | undefined;
    if (saved) return JSON.parse(saved.keys_json);
    return this.sync.id ? (this.db.prepare("SELECT key FROM sync_tree_nodes WHERE sync_id=? AND kind='chunk' ORDER BY rowid").all(this.sync.id) as { key: string }[]).map(row => row.key) : [];
  }
  protected savePlan(specs: Spec[]): Spec[] {
    this.planIdentity ||= summaryPreparationKey(this.planningInput());
    this.db.prepare('INSERT OR REPLACE INTO summary_leaf_plans(identity,keys_json) VALUES (?,?)')
      .run(this.planIdentity, JSON.stringify(specs.map(spec => spec.key)));
    return specs;
  }
  protected leafStore() { return this.leaves ||= new ReusableLeaves(this.db, this.frozenScope, [...this.sync.items, ...this.sync.context]); }

  protected retainInputs(items: Iterable<Evidence>): void {
    const store = this.leafStore();
    const retained = this.retainedInputs ||= {
      identities: new Set([...this.sync.items, ...this.sync.context].flatMap(item => store.identities(item))),
      refs: new Set([...this.sync.items, ...this.sync.context].map(item => item.ref)),
      nextContext: this.sync.context.length + 1,
    };
    let added = false;
    for (const item of items) {
      const identity = store.identities(item);
      if (retained.identities.has(identity[0])) continue;
      while (retained.refs.has(`C${retained.nextContext}`)) retained.nextContext++;
      const ref = `C${retained.nextContext++}`;
      const extra = store.read({ ...JSON.parse(store.frozenContext([item]))[0], ref });
      if (!extra) throw new HttpError(409, 'Original leaf dependency is unavailable or changed.');
      this.sync.context.push(extra);
      retained.refs.add(ref); identity.forEach(value => retained.identities.add(value));
      if (!this.sourceMap.has(sourceKey(item))) this.sourceMap.set(sourceKey(item), extra);
      added = true;
    }
    if (!this.background && added) this.db.prepare('UPDATE syncs SET context_json=? WHERE id=?')
      .run(store.frozenContext(this.sync.context), this.sync.id);
  }

  protected verifyInputs() {
    if (this.signal.aborted) throw new HttpError(409, 'Generation cancelled');
    const store = new ReusableLeaves(this.db);
    try {
      store.verify(new Set([...this.sync.items, ...this.sync.context, ...[...this.dependencies.values()].flatMap(items => [...items])]));
    } finally { store.close(); }
  }
  verifyFinal() { this.verifyInputs(); }
  async beforePreparation() {
    await this.planningYield();
    this.verifyInputs();
  }
  async beforeFinal() {
    await this.planningYield();
    this.verifyFinal();
  }
  protected leafRecipe(batch: boolean) {
    return digest(JSON.stringify(['verified-leaf-input-v1', batch ? LUNA_BATCH.version : PROMPT_VERSION,
      batch ? batchSummarySystem : summarySystem, batch ? BATCH_OUTPUT : LEGACY_OUTPUT, 'normalization-v2', 'references-v2']));
  }

  constructor(protected sync: SummaryInput & { id?: number }, protected runId: number, protected signal: AbortSignal, mode?: typeof BACKGROUND) {
    this.background = mode === BACKGROUND;
    this.runTable = this.background ? 'background_runs' : 'sync_runs';
    if (!this.background && !Number.isSafeInteger(sync.id)) throw new Error('Foreground summary preparation requires a sync ID');
    assertEvidenceAvailable(sync);
    const question = !this.background && (this.db.prepare('SELECT question FROM sync_runs WHERE id=?').get(runId) as { question: string | null } | undefined)?.question;
    this.accountAggregation = this.background || question === null;
    if (this.accountAggregation) assertRecentSessions(this.db, sync.items.map(item => item.session_id));
    this.sourceMap = sourceRepresentatives(sync.items, sync.context);
    this.planningContext = question ? [] : planningContext(this.db, sync.id, sync.context);
    this.frozenScope = this.background ? [] : [...sync.items, ...this.planningContext];
    this.primary = new Set(sync.items.map(sourceKey));
    if (this.primary.size !== sync.items.length) throw new Error('Duplicate canonical source IDs in snapshot');
  }

  /** Hashes of the validated outputs consumed by this background build. */
  cacheReceipt(): [string, string][] { return [...this.cacheHashes]; }

  protected stage(stage: string, detail?: string): void {
    if (this.signal.aborted) throw new HttpError(409, 'Generation cancelled');
    const label = !this.background && detail ? `${stage}: ${detail}` : stage;
    this.db.prepare(`UPDATE ${this.runTable} SET stage = ? WHERE id = ?`).run(label, this.runId);
  }

  async call(payload: unknown, system: string, final = false, reserveAnswer = !final && !this.background): Promise<string> {
    if (this.background && final) throw new HttpError(409, 'Background preparation cannot call the final provider');
    if (this.accountAggregation) assertRecentSessions(this.db, this.sync.items.map(item => item.session_id));
    return modelCall(payload, system, { models: this.sync.models, runId: this.runId, signal: this.signal,
      table: this.runTable, final, reserveAnswer });
  }

  protected register(spec: Spec) {
    if (this.background) return;
    this.db.prepare(`INSERT INTO sync_tree_nodes(sync_id, key, kind, label, children_json, source_count, last_run_id)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(sync_id,key) DO UPDATE SET
      last_run_id=excluded.last_run_id, label=excluded.label, children_json=excluded.children_json,
      source_count=excluded.source_count, status='pending', error=''`).run(this.sync.id, spec.key, spec.kind, spec.label, JSON.stringify(spec.children), spec.sources.length, this.runId);
  }
  protected spec(kind: NodeKind, label: string, payload: unknown, allowed: Set<string>, sources: string[], children: string[] = [], batch = false, register = true): Spec {
    const key = digest(JSON.stringify([batch ? LUNA_BATCH.version : PROMPT_VERSION, this.sync.models.summary, kind,
      kind === 'topics' ? groupingSystem : batch ? batchSummarySystem : summarySystem, payload]));
    const spec = { key, kind, label, payload, allowed, sources, children, batch };
    if (register) this.register(spec);
    return spec;
  }

  incomplete = false;
  protected operationError?: unknown;
}
