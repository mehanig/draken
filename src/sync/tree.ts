import { SkippedPreparationOperation } from './preparation-errors';
import { Evidence, NodeSummary, TopicGroups } from '../types';
import { sourceKey } from './normalize';
import { HttpError } from '../errors';
import { isBatchSummaryModel, LUNA_BATCH, summaryTokens } from './summary-budget';
import { MERGE_CHARS, BATCH_OUTPUT, LEGACY_OUTPUT, BRIEFING_POLICY } from './summary-prompts';
import { parseJson, validateSummary, validateGroups } from './summary-validation';
import { LeafPlanner } from './tree-leaves';
import { BACKGROUND, pack, summaryPreparationKey, type Spec, type SummaryInput, type SummaryNode } from './tree-state';

/** Building the tree: summarize the leaves, then merge and reconcile them into the few nodes the briefing is written from. */
export class SummaryTree extends LeafPlanner {
  static forBackground(input: SummaryInput, runId: number, signal: AbortSignal): SummaryTree {
    return new SummaryTree(input, runId, signal, BACKGROUND);
  }

  protected mergePayload(nodes: SummaryNode[], positions = false) {
    return { children: nodes.map(node => ({ id: node.key, summary: this.dated(node.summary, positions) })) };
  }

  protected dated(summary: NodeSummary, positions = false) {
    return { ...summary, observations: summary.observations.map(observation => {
      const sources = observation.evidence.map(key => this.sourceMap.get(key)).filter((item): item is Evidence => Boolean(item));
      const dates = sources.map(item => item.timestamp).sort();
      return { ...observation, first_at: dates[0], last_at: dates[dates.length - 1],
        workspaces: [...new Set(sources.map(item => item.cwd))],
        background_only: observation.evidence.every(key => !this.primary.has(key)),
        ...(positions ? { source_positions: sources.map(item => ({ session: item.session_id, sequence: item.sequence ?? null,
          role: item.role, timestamp: item.timestamp, background: !this.primary.has(sourceKey(item)) })) } : {}) };
    }) };
  }

  protected async mergeLevel(nodes: SummaryNode[], kind: 'session' | 'topic' | 'overview', label: string): Promise<SummaryNode[]> {
    const groups = pack(nodes, node => JSON.stringify(this.mergePayload([node])).length, MERGE_CHARS, 4);
    const next: SummaryNode[] = [];
    for (const [index, group] of groups.entries()) {
      if (group.length === 1) { next.push(group[0]); continue; }
      const sources = [...new Set(group.flatMap(node => node.sources))];
      const allowed = new Set(group.flatMap(node => node.summary.observations.flatMap(item => item.evidence)));
      const spec = this.spec(kind, `${label} · merge ${index + 1}`, this.mergePayload(group), allowed, sources, group.map(node => node.key));
      const summary = await this.node(spec, validateSummary);
      next.push({ key: spec.key, kind, label: spec.label, sources, summary });
    }
    if (nodes.length > 1 && next.length >= nodes.length) throw new HttpError(400, 'Summaries did not fit a merge. No input was discarded.');
    return next;
  }

  protected async reduce(nodes: SummaryNode[], kind: 'session' | 'topic', label: string): Promise<SummaryNode> {
    for (let depth = 0; nodes.length > 1; depth++) {
      if (depth > 20) throw new Error('Summary tree depth exceeded');
      nodes = await this.mergeLevel(nodes, kind, `${label}, level ${depth + 1}`);
    }
    return nodes[0];
  }

  protected compactRoots(nodes: SummaryNode[]): boolean {
    return summaryTokens(JSON.stringify(this.finalSummaries(nodes))) <= LUNA_BATCH.rootTokens &&
      new Set(nodes.flatMap(node => node.summary.observations.flatMap(item => item.evidence))).size <= LUNA_BATCH.rootReferences;
  }

  protected reconciliationSpec(nodes: SummaryNode[], label: string, requireCompact = false, register = true): Spec {
    const sources = [...new Set(nodes.flatMap(node => node.sources))];
    const allowed = new Set(nodes.flatMap(node => node.summary.observations.flatMap(item => item.evidence)));
    const spec = this.spec('overview', label, { goal: requireCompact ? 'current_project_briefing' : 'compact_for_final',
      ...(requireCompact ? { briefing_policy: BRIEFING_POLICY, output_budget: { tokens_with_provenance: LUNA_BATCH.rootTokens, distinct_sources: LUNA_BATCH.rootReferences } } : {}),
      ...this.mergePayload(nodes, true) }, allowed, sources, nodes.map(node => node.key), true, register);
    return spec;
  }

  protected async reconcileBatch(nodes: SummaryNode[], label: string, requireCompact = false, reuseOnly = false): Promise<SummaryNode> {
    const spec = this.reconciliationSpec(nodes, label, requireCompact);
    spec.reuseOnly = reuseOnly;
    const sources = spec.sources;
    const result = (summary: NodeSummary): SummaryNode => ({ key: spec.key, kind: 'overview', label, sources, summary });
    const summary = await this.node(spec, (value, refs) => {
      const checked = validateSummary(value, refs, BATCH_OUTPUT, requireCompact ? LUNA_BATCH.rootReferences : Infinity);
      if (requireCompact && !this.compactRoots([result(checked)])) throw new Error(`Compact final budget exceeded: ${summaryTokens(JSON.stringify(this.finalSummaries([result(checked)])))} estimated tokens including provenance; the maximum is ${LUNA_BATCH.rootTokens}. Shorten redundant prose without dropping distinct work or qualifications`);
      return checked;
    });
    this.db.prepare('INSERT OR REPLACE INTO summary_parent_inputs(key,children_json,compact,label) VALUES (?,?,?,?)')
      .run(spec.key, JSON.stringify(spec.children), Number(requireCompact), label);
    return result(summary);
  }

  protected async retainedParents(nodes: SummaryNode[]): Promise<SummaryNode[]> {
    const rows = this.db.prepare(`SELECT p.key,p.children_json,p.compact,p.label FROM summary_parent_inputs p JOIN summary_cache c ON c.key=p.key WHERE c.model=?
      UNION SELECT n.key,n.children_json,0 AS compact,n.label FROM sync_tree_nodes n JOIN summary_cache c ON c.key=n.key WHERE n.kind='overview' AND c.model=?`).all(this.sync.models.summary, this.sync.models.summary) as { key: string; children_json: string; compact: number; label: string }[];
    type Candidate = { node: SummaryNode; leaves: Set<string>; children: Candidate[]; row?: typeof rows[number] };
    const available = new Map<string, Candidate | null>(nodes.map(node => [node.key, { node, leaves: new Set([node.key]), children: [] }]));
    const byKey = new Map<string, typeof rows>();
    for (const row of rows) {
      if (!byKey.has(row.key)) byKey.set(row.key, []);
      byKey.get(row.key)!.push(row);
    }
    const visiting = new Set<string>();
    const discover = (key: string, depth = 0): Candidate | undefined => {
      if (available.has(key)) return available.get(key) || undefined;
      if (depth > 20 || visiting.has(key)) return;
      visiting.add(key);
      let result: Candidate | undefined;
      for (const row of byKey.get(key) || []) {
        let keys: string[];
        try { keys = JSON.parse(row.children_json); } catch { continue; }
        if (!Array.isArray(keys) || !keys.length || keys.some(key => typeof key !== 'string') || new Set(keys).size !== keys.length) continue;
        const children = keys.map(key => discover(key, depth + 1));
        if (children.some(child => !child)) continue;
        const complete = children as Candidate[];
        const leaves = complete.flatMap(child => [...child.leaves]);
        if (new Set(leaves).size !== leaves.length) continue;
        const spec = this.reconciliationSpec(complete.map(child => child.node), row.label, Boolean(row.compact), false);
        if (spec.key !== row.key || !this.cached(spec)) continue;
        const cache = this.db.prepare('SELECT output_json FROM summary_cache WHERE key=?').get(key) as { output_json: string };
        const summary = validateSummary(parseJson(cache.output_json, BATCH_OUTPUT.characters), spec.allowed, BATCH_OUTPUT);
        const node: SummaryNode = { key, kind: 'overview', label: row.label, sources: spec.sources, summary };
        if (row.compact && !this.compactRoots([node])) continue;
        result = { node, leaves: new Set(leaves), children: complete, row }; break;
      }
      visiting.delete(key);
      available.set(key, result || null);
      return result;
    };
    for (const key of byKey.keys()) { await this.planningYield(); discover(key); }
    const prior = this.db.prepare('SELECT keys_json FROM summary_leaf_plans WHERE identity=?').get(this.parentPlanIdentity()) as { keys_json: string } | undefined;
    const preferred = new Set<string>(prior ? JSON.parse(prior.keys_json) : []);
    const candidates = [...available.values()].filter((value): value is Candidate => Boolean(value?.row))
      .sort((a, b) => Number(preferred.has(b.node.key)) - Number(preferred.has(a.node.key)) || b.node.sources.length - a.node.sources.length || b.leaves.size - a.leaves.size || Number(b.row!.compact) - Number(a.row!.compact));
    const consumed = new Set<string>(), selected: Candidate[] = [];
    for (const candidate of candidates) {
      if ([...candidate.leaves].some(key => consumed.has(key))) continue;
      selected.push(candidate); candidate.leaves.forEach(key => consumed.add(key));
    }
    const materialize = async (candidate: Candidate): Promise<SummaryNode> => {
      if (!candidate.row) return candidate.node;
      const children: SummaryNode[] = [];
      for (const child of candidate.children) children.push(await materialize(child));
      const { row } = candidate;
      if (this.reconciliationSpec(children, row.label, Boolean(row.compact), false).key !== row.key) throw new HttpError(409, 'A completed parent changed during planning; retry after checking the cache.');
      return this.reconcileBatch(children, row.label, Boolean(row.compact), true);
    };
    const replacements = new Map<string, SummaryNode>();
    for (const candidate of selected) {
      const first = nodes.find(node => candidate.leaves.has(node.key))!;
      replacements.set(first.key, await materialize(candidate));
    }
    return nodes.flatMap(node => replacements.has(node.key) ? [replacements.get(node.key)!] : consumed.has(node.key) ? [] : [node]);
  }

  protected parentPlanIdentity(): string {
    this.planIdentity ||= summaryPreparationKey(this.planningInput());
    return `parents:${this.planIdentity}`;
  }

  protected async buildBatched(): Promise<SummaryNode[]> {
    this.stage('Planning token-budgeted summary batches');
    const specs = await this.batchSpecs();
    this.assertLeafCoverage(specs);
    const missing = specs.filter(spec => !this.cached(spec)).length;
    const minimum = missing + (this.background ? 0 : 1);
    if (minimum > this.sync.models.max_invocations) throw new HttpError(409,
      `At least ${minimum} invocations are needed for uncached batches${this.background ? '' : ' and the verdict'}, before any uncached reconciliation. Raise the invocation limit; no model calls have been made.`);
    let nodes: SummaryNode[] = [];
    for (const spec of specs) {
      try { nodes.push({ key: spec.key, kind: 'chunk', label: spec.label, sources: spec.sources,
        summary: await this.node(spec, (value, refs) => validateSummary(value, refs, spec.batch ? BATCH_OUTPUT : LEGACY_OUTPUT)) }); }
      catch (error) { if (!(error instanceof SkippedPreparationOperation)) throw error; }
    }
    if (this.incomplete) return nodes;
    const processed = (this.db.prepare(`SELECT processed_entries FROM ${this.runTable} WHERE id=?`).get(this.runId) as { processed_entries: number }).processed_entries;
    if (processed !== this.sync.items.length) throw new Error('Incomplete source coverage: refusing to generate a final verdict');
    nodes = await this.retainedParents(nodes);
    for (let depth = 0; nodes.length > 1 && !this.compactRoots(nodes); depth++) {
      if (depth > 20) throw new Error('Summary tree depth exceeded');
      const groups = await this.tokenBatches(nodes, node => this.mergePayload([node], true));
      if (groups.length >= nodes.length) throw new HttpError(400, 'Summaries cannot be safely reconciled within the input budget. Cached results are intact.');
      const next: SummaryNode[] = [];
      for (const [index, group] of groups.entries()) {
        try { next.push(group.length === 1 ? group[0] : await this.reconcileBatch(group,
          groups.length === 1 ? 'Current project briefing' : `Global reconciliation ${depth + 1} · part ${index + 1}`, groups.length === 1)); }
        catch (error) { if (!(error instanceof SkippedPreparationOperation)) throw error; }
      }
      if (this.incomplete) return next;
      nodes = next;
    }
    if (nodes.length && !this.compactRoots(nodes)) nodes = [await this.reconcileBatch(nodes, 'Current project briefing', true)];
    if (!this.compactRoots(nodes)) throw new HttpError(400, 'The reconciled summary cannot fit the compact final budget. Cached results remain inspectable; no evidence was marked reviewed.');
    this.db.prepare('INSERT OR REPLACE INTO summary_leaf_plans(identity,keys_json) VALUES (?,?)')
      .run(this.parentPlanIdentity(), JSON.stringify(nodes.map(node => node.key)));
    this.stage(this.background ? 'Summaries prepared' : 'Final verdict');
    return nodes;
  }

  async build(): Promise<SummaryNode[]> {
    try {
      const nodes = await this.buildTree();
      if (this.incomplete) throw new SkippedPreparationOperation(this.operationError instanceof Error ? this.operationError.message : 'Summary operation failed previously; dependent work is skipped');
      return nodes;
    }
    finally { this.leaves?.close(); this.leaves = undefined; }
  }

  protected async buildTree(): Promise<SummaryNode[]> {
    if (isBatchSummaryModel(this.sync.models.summary)) return this.buildBatched();
    const retained = await this.reusableSpecs();
    const specs = new Map<string, Spec[]>();
    for (const spec of this.conservativeSpecs(retained)) {
      const session = spec.leafInput!.session;
      if (!specs.has(session)) specs.set(session, []);
      specs.get(session)!.push(spec);
    }
    this.savePlan([...specs.values()].flat());
    this.assertLeafCoverage([...specs.values()].flat());
    const missing = [...specs.values()].flat().filter(spec => !this.cached(spec)).length;
    const minimum = missing + (this.background ? 0 : 1);
    if (minimum > this.sync.models.max_invocations) throw new HttpError(409,
      `At least ${minimum} invocations are needed just for uncached chunks${this.background ? '' : ' and the verdict'}, before merges. Raise the invocation limit; no model calls have been made.`);
    const sessionRoots: SummaryNode[] = [];
    for (const [session, chunks] of specs) {
      const nodes: SummaryNode[] = [];
      for (const spec of chunks) {
        try { nodes.push({ key: spec.key, kind: 'chunk', label: spec.label, sources: spec.sources, summary: await this.node(spec, validateSummary) }); }
        catch (error) { if (!(error instanceof SkippedPreparationOperation)) throw error; }
      }
      if (nodes.length !== chunks.length) continue;
      try { sessionRoots.push(await this.reduce(nodes, 'session', `Session ${session.slice(0, 8)}`)); }
      catch (error) { if (!(error instanceof SkippedPreparationOperation)) throw error; }
    }
    if (this.incomplete) return sessionRoots;
    const processed = (this.db.prepare(`SELECT processed_entries FROM ${this.runTable} WHERE id = ?`).get(this.runId) as { processed_entries: number }).processed_entries;
    if (processed !== this.sync.items.length) throw new Error('Incomplete source coverage: refusing to generate a final verdict');

    const descriptors = sessionRoots.flatMap(node => node.summary.observations.map((observation, index) => ({
      id: `N${node.key.slice(0, 20)}_${index}`, node, observation,
    })));
    const descriptorMap = new Map(descriptors.map(item => [item.id, item]));
    const topicGroups = new Map<string, { topic: string; members: string[]; routerKeys: string[] }>();
    const routing = pack(descriptors, item => JSON.stringify({ id: item.id, ...item.observation }).length, 48000, 100);
    for (const [index, batch] of routing.entries()) {
      const input = { observations: batch.map(item => ({ id: item.id, ...this.dated({ observations: [item.observation], limitations: [] }).observations[0], evidence: undefined })) };
      const spec = this.spec('topics', `Related-work grouping ${index + 1}`, input, new Set(batch.map(item => item.id)),
        [...new Set(batch.flatMap(item => item.node.sources))], [...new Set(batch.map(item => item.node.key))]);
      let result: TopicGroups;
      try { result = await this.node(spec, validateGroups, batch.length === 1 ? { groups: [{ topic: batch[0].observation.topic, members: [batch[0].id] }] } : undefined); }
      catch (error) { if (error instanceof SkippedPreparationOperation) continue; throw error; }
      for (const group of result.groups) {
        const key = group.topic.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        if (!topicGroups.has(key)) topicGroups.set(key, { topic: group.topic, members: [], routerKeys: [] });
        topicGroups.get(key)!.members.push(...group.members);
        topicGroups.get(key)!.routerKeys.push(spec.key);
      }
    }
    if (this.incomplete) return sessionRoots;
    const topics: SummaryNode[] = [];
    for (const group of topicGroups.values()) {
      const members = group.members.map(id => descriptorMap.get(id)!);
      const pieces: SummaryNode[] = members.map(item => ({ ...item.node, key: item.id,
        summary: { observations: [item.observation], limitations: item.node.summary.limitations } }));
      const chunks = pack(pieces, item => JSON.stringify(this.mergePayload([item])).length, MERGE_CHARS, 12);
      const merged: SummaryNode[] = [];
      for (const [index, chunk] of chunks.entries()) {
        const allowed = new Set(chunk.flatMap(item => item.summary.observations.flatMap(obs => obs.evidence)));
        const sources = [...new Set(chunk.flatMap(item => item.sources))];
        const payload = { topic: group.topic, ...this.mergePayload(chunk) };
        const spec = this.spec('topic', `${group.topic}${chunks.length > 1 ? ` · part ${index + 1}` : ''}`,
          payload, allowed, sources, [...new Set(group.routerKeys)]);
        try {
          const summary = await this.node(spec, validateSummary, chunk.length === 1 ? chunk[0].summary : undefined);
          merged.push({ key: spec.key, kind: 'topic', label: group.topic, summary, sources });
        } catch (error) { if (!(error instanceof SkippedPreparationOperation)) throw error; }
      }
      if (merged.length !== chunks.length) continue;
      try { topics.push(await this.reduce(merged, 'topic', group.topic)); }
      catch (error) { if (!(error instanceof SkippedPreparationOperation)) throw error; }
    }
    if (this.incomplete) return sessionRoots;
    topics.push(...sessionRoots.filter(node => !node.summary.observations.length));
    let roots = topics;
    for (let depth = 0; JSON.stringify(this.mergePayload(roots)).length > MERGE_CHARS; depth++) {
      if (depth > 20) throw new Error('Cross-topic tree depth exceeded');
      roots = await this.mergeLevel(roots, 'overview', `Cross-topic reconciliation ${depth + 1}`);
    }
    this.stage(this.background ? 'Summaries prepared' : 'Final verdict');
    return roots;
  }

  finalSummaries(nodes: SummaryNode[]) { return nodes.map(node => ({ topic: node.label, ...this.dated(node.summary) })); }
}
