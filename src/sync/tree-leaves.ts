import { SUMMARY_PROCESS_PROMPT } from '../workflow-learning';
import type { SavedEvidence } from '../db/evidence';
import { Evidence, NodeSummary } from '../types';
import { cleanText, digest, sourceKey, sourceRepresentatives } from './normalize';
import { evidenceIdentities } from './evidence-scope';
import { HttpError } from '../errors';
import { prepareModelInput } from './references';
import { isBatchSummaryModel, LUNA_BATCH, promptTokens, summaryTokens } from './summary-budget';
import { HistoricalLeafReplay, checkpointIdentity, checkpointContent, type LeafInput } from './reusable-leaves';
import { PROMPT_VERSION, CHUNK_CHARS, OUTPUT_CHARS, BATCH_OUTPUT, LEGACY_OUTPUT, batchSummarySystem } from './summary-prompts';
import { parseJson, validateSummary } from './summary-validation';
import { NodeRunner } from './tree-node';
import { pack, sourceData, summaryPreparationKey, type RetainedLeaves, type Spec, type SummaryInput } from './tree-state';

/** Planning the leaves: how a snapshot's records are cut into chunks or token batches, and which completed leaves
 * from earlier snapshots can be reused instead of summarized again. */
export abstract class LeafPlanner extends NodeRunner {
  protected chunkSpecs(register = true, input: SummaryInput = this.sync, frozenText = false): Map<string, Spec[]> {
    const bySession = new Map<string, Evidence[]>();
    for (const item of input.items) {
      if (!bySession.has(item.session_id)) bySession.set(item.session_id, []);
      bySession.get(item.session_id)!.push(item);
    }
    const result = new Map<string, Spec[]>();
    for (const [session, items] of bySession) {
      items.sort((a, b) => a.sequence !== undefined && b.sequence !== undefined
        ? a.sequence - b.sequence : a.timestamp.localeCompare(b.timestamp));
      const chunks = pack(items, item => JSON.stringify(sourceData(item, false, frozenText)).length, CHUNK_CHARS, 100);
      const background = input.context.filter(item => item.session_id === session).slice(-6);
      const specs = chunks.map((chunk, index) => {
        const adjacent = index ? chunks[index - 1].slice(-2) : background;
        return this.leafSpec({ session, workspace: chunk[0].cwd, chronological_chunk: index + 1, ...(frozenText ? { frozen_text: true as const } : {}),
          evidence: chunk, background: adjacent }, false, register);
      });
      result.set(session, specs);
    }
    return result;
  }

  protected leafSpec(input: LeafInput, batch: boolean, register = false): Spec {
    const payload = { session: input.session, workspace: input.workspace,
      ...(input.chronological_chunk === undefined ? {} : { chronological_chunk: input.chronological_chunk }),
      evidence: input.evidence.map(item => sourceData(item, false, input.frozen_text)), background: input.background.map(item => sourceData(item, true, input.frozen_text)) };
    const label = `${input.evidence[0].session_name || input.workspace} · ${batch ? 'batch' : 'chunk'} ${input.chronological_chunk ?? input.evidence[0].sequence ?? 1}`;
    return { ...this.spec('chunk', label, payload, new Set([...payload.evidence, ...payload.background].map(item => item.id)),
      input.evidence.map(sourceKey), [], batch, register), leafInput: input };
  }

  protected async reusableSpecs(): Promise<RetainedLeaves> {
    await this.planningYield();
    const preferred = this.preferredKeys();
    const store = this.leafStore(), model = this.sync.models.summary;
    type Cache = { key: string; model: string; prompt_version: string; output_json: string; created_at: string };
    const caches = new Map((this.db.prepare("SELECT key,model,prompt_version,output_json,created_at FROM summary_cache WHERE kind='chunk' AND model=?").all(model) as Cache[]).map(row => [row.key, row]));
    const found = new Map<string, Spec>(), blocked = new Set<string>(), reconstructed = new Set<string>();
    const receipts = store.receipts(model), durable = new Set(receipts.map(receipt => receipt.key));
    const valid = (spec: Spec, before?: string): boolean => {
      const row = caches.get(spec.key);
      if (!row || blocked.has(row.key) || (before && row.created_at > before)) return false;
      if (row.prompt_version !== (spec.batch ? LUNA_BATCH.version : PROMPT_VERSION)) return false;
      try { validateSummary(parseJson(row.output_json, spec.batch ? BATCH_OUTPUT.characters : OUTPUT_CHARS), spec.allowed, spec.batch ? BATCH_OUTPUT : LEGACY_OUTPUT); return true; }
      catch { return false; }
    };
    const discover = (spec: Spec, verified?: string) => {
      if (!valid(spec)) return;
      if (!verified && found.has(spec.key)) return;
      reconstructed.add(spec.key);
      let frozen: string;
      let current = true;
      try { frozen = verified ?? store.encode(spec.leafInput!); }
      catch {
        blocked.add(spec.key); current = false;
        try { frozen = store.encode(spec.leafInput!, true); } catch { return; }
      }
      if (current && !found.has(spec.key)) found.set(spec.key, spec);
      if (!durable.has(spec.key)) {
        store.save(spec.key, model, this.leafRecipe(spec.batch), spec.batch, frozen, caches.get(spec.key)!.output_json);
        durable.add(spec.key);
      }
    };
    const unresolvedReceipts = new Set<string>();
    const unresolvedReceipt = () => { throw new HttpError(409, 'A completed leaf receipt is unavailable, changed or unresolved. Cached work is intact; no paid replacement was requested.'); };
    let receiptCount = 0;
    for (const receipt of receipts) {
      if (++receiptCount % 32 === 0) await this.planningYield();
      const row = caches.get(receipt.key);
      if (!row) continue;
      if (receipt.recipe !== this.leafRecipe(Boolean(receipt.batch)) || digest(row.output_json) !== receipt.output_hash) {
        blocked.add(receipt.key); continue;
      }
      /** Checked just below: every receipt record has its source key and pointer. */
      type ReceiptEvidence = SavedEvidence & { source_key: string };
      let metadata: { evidence: ReceiptEvidence[]; background: ReceiptEvidence[] };
      try {
        metadata = JSON.parse(receipt.input_json);
        if (!Array.isArray(metadata.evidence) || !metadata.evidence.length || !Array.isArray(metadata.background) ||
          [...metadata.evidence, ...metadata.background].some(item => !item?.source_key || !item.source_pointer)) throw new Error('Invalid receipt boundary');
        if (!metadata.evidence.every(item => this.primary.has(item.source_key))) continue;
      } catch { blocked.add(receipt.key); unresolvedReceipts.add(receipt.key); continue; }
      const input = store.decode(receipt.input_json);
      if (!input) {
        blocked.add(receipt.key);
        const changedBackground = metadata.background.some(item => {
          const current = [...this.sync.items, ...this.planningContext].find(value => value.session_id === item.session_id && value.entry_id === item.entry_id);
          return current && sourceKey(current) !== item.source_key;
        });
        if (!changedBackground && metadata.evidence.some(item => {
          const current = this.sourceMap.get(item.source_key)!;
          return !store.identities(current).includes(evidenceIdentities(item)[0]) &&
            item.cwd === current.cwd && item.sequence === current.sequence && item.role === current.role &&
            item.timestamp === current.timestamp && (item.agent || 'pi') === (current.agent || 'pi');
        })) unresolvedReceipt();
        continue;
      }
      const spec: Spec = { key: receipt.key,
        kind: 'chunk', label: `${input.evidence[0].session_name || input.workspace} · cached batch`, payload: {},
        allowed: new Set([...input.evidence, ...input.background].map(sourceKey)), sources: input.evidence.map(sourceKey),
        children: [], batch: Boolean(receipt.batch), leafInput: input, reuseOnly: true };
      discover(spec, receipt.input_json);
    }

    const needsRecovery = (key: string) => caches.has(key) && !blocked.has(key) && !durable.has(key);
    const known = this.db.prepare(`SELECT n.sync_id,n.key FROM sync_tree_nodes n JOIN summary_cache c ON c.key=n.key
      WHERE n.kind='chunk' AND c.model=?`).all(model) as { sync_id: number; key: string }[];
    if (unresolvedReceipts.size) {
      const snapshots = new Set(known.filter(node => unresolvedReceipts.has(node.key)).map(node => node.sync_id));
      for (const row of this.db.prepare('SELECT sync_id,evidence_json FROM sync_items').iterate() as Iterable<{ sync_id: number; evidence_json: string }>) {
        if (snapshots.has(row.sync_id) && this.primary.has(JSON.parse(row.evidence_json).source_key)) unresolvedReceipt();
      }
    }
    const backgrounds = this.db.prepare('SELECT source_keys_json,started_at,completed_at,processed_entries,cache_receipt_json FROM background_runs WHERE summary_model=? ORDER BY id').all(model) as {
      source_keys_json: string; started_at: string; completed_at: string | null; processed_entries: number; cache_receipt_json: string;
    }[];
    const currentCheckpoints = new Set(this.sync.items.map(checkpointIdentity));
    if (unresolvedReceipts.size) for (const run of backgrounds) {
      let overlaps = false;
      try {
        overlaps = JSON.parse(run.source_keys_json).keys?.some(([id]: [string, string]) => currentCheckpoints.has(id)) &&
          JSON.parse(run.cache_receipt_json).some(([key]: [string, string]) => unresolvedReceipts.has(key));
      } catch { /* an unreadable saved run does not overlap */ }
      if (overlaps) unresolvedReceipt();
    }
    const relevantBackgrounds = backgrounds.filter(run => {
      try {
        if (!JSON.parse(run.source_keys_json).keys?.some(([id]: [string, string]) => currentCheckpoints.has(id))) return false;
        const receipt: [string, string][] = JSON.parse(run.cache_receipt_json);
        return receipt.length ? receipt.some(([key]) => needsRecovery(key)) : [...caches.values()].some(row => needsRecovery(row.key) && row.created_at >= run.started_at && (!run.completed_at || row.created_at <= run.completed_at));
      } catch { return false; }
    });
    const unresolvedSnapshots = new Set(known.filter(node => needsRecovery(node.key)).map(node => node.sync_id));
    const orphanRefs = new Set<string>();
    for (const row of caches.values()) if (needsRecovery(row.key) && !known.some(node => node.key === row.key)) {
      try {
        const summary = JSON.parse(row.output_json) as NodeSummary;
        for (const ref of summary.observations.flatMap(item => item.evidence)) if (this.primary.has(ref)) orphanRefs.add(ref);
      } catch { /* an unreadable saved summary has no references to recover */ }
    }
    if (orphanRefs.size) for (const row of this.db.prepare('SELECT sync_id,evidence_json FROM sync_items').iterate() as Iterable<{ sync_id: number; evidence_json: string }>) {
      if (orphanRefs.has(JSON.parse(row.evidence_json).source_key)) unresolvedSnapshots.add(row.sync_id);
    }
    const overlappingSnapshots = new Set<number>();
    if (unresolvedSnapshots.size) for (const row of this.db.prepare('SELECT sync_id,evidence_json FROM sync_items').iterate() as Iterable<{ sync_id: number; evidence_json: string }>) {
      if (unresolvedSnapshots.has(row.sync_id) && this.primary.has(JSON.parse(row.evidence_json).source_key)) overlappingSnapshots.add(row.sync_id);
    }
    if (overlappingSnapshots.size || relevantBackgrounds.length) {
      const snapshots = await store.snapshots(new Set(this.sync.items.map(item => item.session_id)), this.signal,
        relevantBackgrounds.length ? undefined : overlappingSnapshots);
      const runs = this.db.prepare('SELECT sync_id,started_at FROM sync_runs WHERE summary_model=? ORDER BY id').all(model) as { sync_id: number; started_at: string }[];
      const cutoffs = new Map<number, string[]>();
      for (const row of runs) { if (!cutoffs.has(row.sync_id)) cutoffs.set(row.sync_id, []); cutoffs.get(row.sync_id)!.push(row.started_at); }
      const primaryHashes = new WeakMap<Evidence[], string>();
      const historical = new HistoricalLeafReplay<Spec, SummaryInput>({
        db: this.db, primary: this.primary, caches, needsRecovery, batch: isBatchSummaryModel(model),
        version: LUNA_BATCH.version, recipe: summaryPreparationKey({ ...this.sync, items: [], context: [] }), yield: () => this.planningYield(),
        identity: input => {
          let primary = primaryHashes.get(input.items);
          if (!primary) { primary = digest(JSON.stringify(input.items.map(item => sourceData(item)))); primaryHashes.set(input.items, primary); }
          return digest(JSON.stringify([primary, input.context.map(item => sourceData(item, true))]));
        },
        legacy: (input, frozen) => [...this.chunkSpecs(false, input, frozen).values()].flat(),
        batches: (input, keys, midpoint) => this.plannedBatches(input, false, spec => keys.has(spec.key), undefined, midpoint, true),
        valid, discover,
      });
      for (const snapshot of snapshots) {
        const targets = new Set(known.filter(node => node.sync_id === snapshot.id && needsRecovery(node.key)).map(node => node.key));
        if (!targets.size && !unresolvedSnapshots.has(snapshot.id)) continue;
        await historical.replay({ ...snapshot, models: this.sync.models }, cutoffs.get(snapshot.id) || [], targets);
      }

      const universe = new Map<string, Evidence>();
      for (const item of [...snapshots.flatMap(value => [...value.items, ...value.context]), ...this.sync.context, ...this.sync.items]) {
        universe.set(`${checkpointIdentity(item)}:${checkpointContent(item)}`, item);
        if (!item.agent || item.agent === 'pi') {
          const legacy = { ...item, agent: undefined };
          const explicit = { ...item, agent: 'pi' as const };
          universe.set(`${checkpointIdentity(legacy)}:${checkpointContent(legacy)}`, legacy);
          universe.set(`${checkpointIdentity(explicit)}:${checkpointContent(explicit)}`, explicit);
        }
      }
      const backgroundChecks: { run: typeof backgrounds[number]; receipt: [string, string][] }[] = [];
      for (const run of relevantBackgrounds) {
        let receipt: [string, string][] = [];
        try { receipt = JSON.parse(run.cache_receipt_json); } catch { /* an unreadable receipt is treated as empty */ }
        const unresolvedRun = receipt.length
          ? receipt.some(([key]) => caches.has(key) && !durable.has(key) && !blocked.has(key))
          : [...caches.values()].some(row => !durable.has(row.key) && !blocked.has(row.key) && row.created_at >= run.started_at && (!run.completed_at || row.created_at <= run.completed_at));
        if (!unresolvedRun) continue;
        let checkpoint: { keys?: [string, string][] };
        try { checkpoint = JSON.parse(run.source_keys_json); } catch { continue; }
        if (!Array.isArray(checkpoint.keys) || !checkpoint.keys.length) continue;
        const items = checkpoint.keys.map(([id, hash]) => universe.get(`${id}:${hash}`));
        const primary = items.filter((item): item is Evidence => Boolean(item));
        if (!primary.some(item => this.primary.has(sourceKey(item)))) continue;
        const contexts = [this.planningContext, ...snapshots.map(value => value.context)];
        try { contexts.unshift(store.backgroundContext(primary)); } catch { /* without a background context, try the remaining contexts */ }
        for (const context of contexts) {
          const targets = new Set(receipt.length ? receipt.map(([key]) => key) : [...caches.values()].filter(row => row.created_at >= run.started_at && (!run.completed_at || row.created_at <= run.completed_at)).map(row => row.key));
          await historical.replay({ items: primary, context, models: this.sync.models }, [run.started_at], targets);
          if (receipt.length && receipt.every(([key]) => !caches.has(key) || durable.has(key) || blocked.has(key))) break;
        }
        backgroundChecks.push({ run, receipt });
      }
      const recoveredBackground = new Set([...durable, ...reconstructed]);
      const unresolved = (key: string) => !blocked.has(key) && !recoveredBackground.has(key);
      const unknownRows = [...caches.values()].filter(row => unresolved(row.key)).sort((a, b) => a.created_at.localeCompare(b.created_at));
      for (const { run, receipt } of backgroundChecks) {
        const unresolvedReceipt = receipt.some(([key, hash]) => caches.has(key) && unresolved(key) && digest(caches.get(key)!.output_json) === hash);
        let low = 0, high = unknownRows.length;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (unknownRows[middle].created_at < run.started_at) low = middle + 1; else high = middle;
        }
        const suspect = unknownRows[low];
        const unresolvedInterruptedWork = !receipt.length && run.processed_entries > 0 && suspect && (!run.completed_at || suspect.created_at <= run.completed_at);
        if (unresolvedReceipt || unresolvedInterruptedWork) {
          throw new HttpError(409, 'A completed background leaf could not be reconstructed exactly. Cached work is intact; no paid replacement was requested.');
        }
      }

      const recovered = new Set([...durable, ...reconstructed]);
      const knownOriginals = new Set([...this.sourceMap.keys(), ...snapshots.flatMap(snapshot => [...snapshot.items, ...snapshot.context].map(sourceKey))]);
      for (const id of overlappingSnapshots) {
        for (const row of this.db.prepare('SELECT evidence_json FROM sync_items WHERE sync_id=?').all(id) as { evidence_json: string }[]) {
          const key = JSON.parse(row.evidence_json).source_key; if (key) knownOriginals.add(key);
        }
        const row = this.db.prepare('SELECT context_json FROM syncs WHERE id=?').get(id) as { context_json: string };
        for (const item of JSON.parse(row.context_json)) if (item.source_key) knownOriginals.add(item.source_key);
      }
      for (const node of known) if (overlappingSnapshots.has(node.sync_id) && !blocked.has(node.key) && !recovered.has(node.key)) {
        const row = caches.get(node.key);
        if (row) {
          try { validateSummary(parseJson(row.output_json, BATCH_OUTPUT.characters), knownOriginals, BATCH_OUTPUT); }
          catch { continue; }
          throw new HttpError(409, 'A historical completed leaf could not be reconstructed exactly. Cached work is intact; no paid replacement was requested.');
        }
      }
    }

    for (const specs of this.chunkSpecs(false, this.planningInput()).values()) specs.forEach(spec => discover(spec));
    const bySession = new Map<string, Evidence[]>();
    for (const item of this.sync.items) {
      if (!bySession.has(item.session_id)) bySession.set(item.session_id, []);
      bySession.get(item.session_id)!.push(item);
    }
    const positions = new Map<string, number>();
    for (const items of bySession.values()) {
      items.sort((a, b) => a.sequence !== undefined && b.sequence !== undefined ? a.sequence - b.sequence : a.timestamp.localeCompare(b.timestamp));
      items.forEach((item, index) => positions.set(sourceKey(item), index));
    }
    const currentIdentities = new Map<string, Evidence>();
    for (const item of [...this.sync.items, ...this.sync.context]) {
      const id = JSON.stringify([item.session_id, item.entry_id]);
      if (!currentIdentities.has(id)) currentIdentities.set(id, item);
    }
    const contexts = new Map<string, Evidence[]>();
    for (const item of this.planningContext) {
      if (!contexts.has(item.session_id)) contexts.set(item.session_id, []);
      contexts.get(item.session_id)!.push(item);
    }
    const identities = new WeakMap<Evidence, [string, string]>();
    const identity = (item: Evidence) => {
      let value = identities.get(item);
      if (!value) { value = store.identities(item); identities.set(item, value); }
      return value;
    };
    const candidates: Spec[] = [];
    for (const spec of found.values()) {
      const input = spec.leafInput!, items = bySession.get(input.session), first = positions.get(spec.sources[0]);
      if (!items || first === undefined || input.evidence.some(item => {
        const key = sourceKey(item), current = this.sourceMap.get(key);
        return !this.primary.has(key) || !current || JSON.stringify(sourceData(item)) !== JSON.stringify(sourceData(current));
      })) continue;
      const currentContext = contexts.get(input.session)?.slice(-6);
      if (first === 0 && currentContext?.length && (currentContext.length !== input.background.length ||
        currentContext.some((item, index) => !identity(item).includes(identity(input.background[index])[0])))) continue;
      if (input.background.some(item => {
        const current = currentIdentities.get(JSON.stringify([item.session_id, item.entry_id]));
        if (!current) return false;
        if (current.text !== item.text && cleanText(current.text, 2000) !== item.text) return true;
        return JSON.stringify(sourceData(item, true)) !== JSON.stringify({ ...sourceData(current, true),
          id: sourceKey(item), sequence: item.sequence === undefined ? undefined : current.sequence, text: sourceData(item, true).text });
      })) continue;
      candidates.push(spec);
    }
    const selected: RetainedLeaves = new Map();
    const represented = new Set<string>(), covered = new Set<string>();
    const representedDependencies = new Set<string>();
    const rank = new Map(preferred.map((key, index) => [key, index]));
    const leafKeys = new Set(candidates.map(spec => spec.key));
    const parents = new Map((this.db.prepare(`SELECT p.key,p.children_json FROM summary_parent_inputs p JOIN summary_cache c ON c.key=p.key WHERE c.model=?
      UNION SELECT n.key,n.children_json FROM sync_tree_nodes n JOIN summary_cache c ON c.key=n.key WHERE n.kind!='chunk' AND c.model=?`).all(model, model) as { key: string; children_json: string }[])
      .map(row => [row.key, JSON.parse(row.children_json) as string[]]));
    const descendants = (key: string, seen = new Set<string>()): string[] => {
      if (leafKeys.has(key)) return [key];
      if (seen.has(key) || !parents.has(key)) return [];
      const children = parents.get(key)!;
      const leaves = children.map(child => descendants(child, new Set([...seen, key])));
      return leaves.length && leaves.every(value => value.length) ? [...new Set(leaves.flat())] : [];
    };
    for (const keys of [...parents.keys()].map(key => descendants(key)).sort((a, b) => b.length - a.length)) {
      for (const key of keys) if (!rank.has(key)) rank.set(key, rank.size);
    }
    const previous = candidates.filter(spec => preferred.includes(spec.key));
    const previousCoverage = new Set(previous.flatMap(spec => spec.sources));
    const choices = previousCoverage.size === this.primary.size ? previous : candidates;
    for (const spec of choices.sort((a, b) => (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity) || b.sources.length - a.sources.length)) {
      if (spec.sources.every(key => covered.has(key)) && [...spec.allowed].every(key => represented.has(key)) &&
        [...spec.leafInput!.evidence, ...spec.leafInput!.background].every(item => representedDependencies.has(identity(item)[0]))) continue;
      if (!selected.has(spec.sources[0])) selected.set(spec.sources[0], []);
      selected.get(spec.sources[0])!.push({ ...spec, reuseOnly: true });
      spec.allowed.forEach(key => represented.add(key)); spec.sources.forEach(key => covered.add(key));
      const input = spec.leafInput!;
      for (const item of [...input.evidence, ...input.background]) identity(item).forEach(value => representedDependencies.add(value));
    }
    this.retainInputs([...selected.values()].flat().flatMap(spec => [...spec.leafInput!.evidence, ...spec.leafInput!.background]));
    return selected;
  }

  protected async batchSpecs(): Promise<Spec[]> {
    const retained = await this.reusableSpecs();
    const previous = this.preferredKeys();
    const pending = this.db.prepare('SELECT inputs_json FROM summary_pending_plans WHERE identity=?').get(this.planIdentity) as { inputs_json: string } | undefined;
    if (pending) {
      const restored = new Map([...retained.values()].flat().map(spec => [spec.key, spec]));
      for (const value of JSON.parse(pending.inputs_json) as { batch: boolean; input: string }[]) {
        await this.planningYield();
        const input = this.leafStore().decode(value.input);
        if (input) { const spec = this.leafSpec(input, value.batch); if (!restored.has(spec.key)) restored.set(spec.key, spec); }
      }
      if (restored.size === previous.length && previous.every(key => restored.has(key))) {
        const specs = previous.map(key => restored.get(key)!);
        this.assertLeafCoverage(specs);
        return specs;
      }
    }
    const specs = this.savePlan(await this.plannedBatches(this.planningInput(), true, undefined, retained));
    const inputs = specs.filter(spec => !this.cached(spec)).map(spec => ({ batch: spec.batch, input: this.leafStore().encode(spec.leafInput!) }));
    this.db.prepare('INSERT OR REPLACE INTO summary_pending_plans(identity,inputs_json) VALUES (?,?)').run(this.planIdentity, JSON.stringify(inputs));
    return specs;
  }

  protected conservativeSpecs(retained: RetainedLeaves): Spec[] {
    const result: Spec[] = [];
    const covered = new Set([...retained.values()].flat().flatMap(spec => spec.sources));
    for (const chunks of this.chunkSpecs(false, this.planningInput()).values()) {
      const items = chunks.flatMap(spec => spec.leafInput!.evidence);
      const positions = new Map(items.map((item, index) => [sourceKey(item), index]));
      let pending: Evidence[] = [];
      const flush = () => {
        if (pending.length) {
          const first = positions.get(sourceKey(pending[0]))!;
          const context = first ? items.slice(Math.max(0, first - 2), first) : this.planningContext;
          for (const specs of this.chunkSpecs(false, { ...this.sync, items: pending, context }).values()) result.push(...specs);
        }
        pending = [];
      };
      for (let index = 0; index < items.length;) {
        const specs = retained.get(sourceKey(items[index]));
        if (specs) { flush(); result.push(...specs); }
        if (!covered.has(sourceKey(items[index]))) pending.push(items[index]);
        index++;
      }
      flush();
    }
    return result;
  }

  protected async tokenBatches<T>(items: T[], body: (item: T) => unknown): Promise<T[][]> {
    const batches: T[][] = []; let current: T[] = [], tokens = 0, bytes = 0;
    let index = 0;
    for (const item of items) {
      if (++index % 32 === 0) await this.planningYield();
      if (this.signal.aborted) throw new HttpError(409, 'Generation cancelled');
      const json = JSON.stringify(body(item));
      const key = digest(json);
      let count = this.tokenCosts.get(key);
      if (count === undefined) { count = summaryTokens(json) + 32; this.tokenCosts.set(key, count); }
      const size = Buffer.byteLength(json) + 64;
      if (count > LUNA_BATCH.inputTokens || size > LUNA_BATCH.inputBytes) throw new HttpError(400, 'One summary input exceeds the token/byte budget; no evidence was dropped.');
      if (current.length && (tokens + count > LUNA_BATCH.inputTokens || bytes + size > LUNA_BATCH.inputBytes || current.length >= LUNA_BATCH.entries)) {
        batches.push(current); current = []; tokens = 0; bytes = 0;
      }
      current.push(item); tokens += count; bytes += size;
    }
    if (current.length) batches.push(current);
    return batches;
  }

  protected async plannedBatches(input: SummaryInput, register = true, cached = (spec: Spec) => this.cached(spec), retained?: RetainedLeaves, midpoint = false, historical = false): Promise<Spec[]> {
    const result: Spec[] = [];
    const sourceMap = sourceRepresentatives(input.items);
    const covered = new Set(retained ? [...retained.values()].flat().flatMap(spec => spec.sources) : []);
    for (const [session, legacy] of this.chunkSpecs(false, input)) {
      const items = legacy.flatMap(spec => spec.sources.map(key => sourceMap.get(key)!));
      const positions = new Map(items.map((item, index) => [sourceKey(item), index]));
      let pending: Evidence[] = [];
      const append = async (batch: Evidence[]): Promise<void> => {
          await this.planningYield();
          const first = positions.get(sourceKey(batch[0]))!;
          const adjacent = first ? items.slice(Math.max(0, first - 2), first)
            : input.context.filter(item => item.session_id === session).slice(-6);
          const background = adjacent.map(item => sourceData(item, true));
          const payload = { session, workspace: batch[0].cwd, evidence: batch.map(item => sourceData(item)), background };
          const fits = (length: number) => {
            const prefix = { ...payload, evidence: payload.evidence.slice(0, length) };
            const refs = new Set([...prefix.evidence, ...background].map(item => item.id));
            const wire = prepareModelInput('chunk', prefix, refs);
            const prompt = JSON.stringify({ task: 'summarize', stage: 'chunk', allowed_source_ids: [...wire.allowed], input: wire.input });
            const system = batchSummarySystem + (historical ? '' : SUMMARY_PROCESS_PROMPT);
            return promptTokens(prompt, system) <= LUNA_BATCH.plannedRequestTokens &&
              Buffer.byteLength(prompt) + Buffer.byteLength(system) <= LUNA_BATCH.inputBytes;
          };
          if (!fits(batch.length)) {
            if (!fits(1)) throw new HttpError(400, 'One entry and its background exceed the summary budget; no evidence was dropped.');
            if (midpoint) {
              const middle = Math.floor(batch.length / 2);
              await append(batch.slice(0, middle)); await append(batch.slice(middle)); return;
            }
            let low = 1, high = batch.length;
            while (low + 1 < high) {
              const middle = Math.floor((low + high) / 2);
              if (fits(middle)) low = middle; else high = middle;
            }
            await append(batch.slice(0, low)); await append(batch.slice(low)); return;
          }
          result.push(this.leafSpec({ session, workspace: batch[0].cwd, evidence: batch, background: adjacent }, true, register));
      };
      const flush = async () => {
        for (const batch of await this.tokenBatches(pending, item => sourceData(item))) await append(batch);
        pending = [];
      };
      if (retained) {
        for (let index = 0; index < items.length;) {
          const specs = retained.get(sourceKey(items[index]));
          if (specs) { await flush(); for (const spec of specs) { if (register) this.register(spec); result.push(spec); } }
          if (!covered.has(sourceKey(items[index]))) pending.push(items[index]);
          index++;
        }
      } else for (const spec of legacy) {
        if (cached(spec)) { await flush(); if (register) this.register(spec); result.push(spec); }
        else pending.push(...spec.sources.map(key => sourceMap.get(key)!));
      }
      await flush();
    }
    return result;
  }

  protected assertLeafCoverage(specs: Spec[]) {
    const sources = new Set(specs.flatMap(spec => spec.sources));
    if (sources.size !== this.primary.size || [...sources].some(key => !this.primary.has(key))) {
      throw new Error('Incomplete or extraneous original-source coverage; no summary calls were made.');
    }
  }
}
