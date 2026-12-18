import { preparationOperation, SkippedPreparationOperation, isPreparationLimit } from './preparation-errors';
import { SUMMARY_PROCESS_PROMPT, preparedProcess, repositoryChoices, calledSkills } from '../workflow-learning';
import { listRepositories } from '../factory/repositories';
import { namedWorktrees, rememberWorktrees } from '../factory/worktrees';
import { workflowLocation } from '../factory/location';
import { saveSummaryProcess, previousRepository } from '../factory/learning-store';
import { readWorkflowOriginals } from '../evidence-adapter';
import { assertRecentSessions } from '../sources/activity-window';
import { NodeSummary, TopicGroups } from '../types';
import { cleanText, digest, sourceKey } from './normalize';
import { HttpError } from '../errors';
import { prepareModelInput } from './references';
import { LUNA_BATCH } from './summary-budget';
import { PROMPT_VERSION, OUTPUT_CHARS, BATCH_OUTPUT, LEGACY_OUTPUT, summarySystem, citationRepairSystem, batchSummarySystem, groupingSystem, BRIEFING_POLICY } from './summary-prompts';
import { parseJson, MAX_EVIDENCE, CitationLimitError, validateSummary, repairSummaryCitations } from './summary-validation';
import { TreeState, type Spec } from './tree-state';

/** Producing one node of the tree: reuse its saved summary when it still fits, otherwise ask the model, check the
 * answer, repair over-long citation lists once, and save the result. */
export abstract class NodeRunner extends TreeState {
  protected async node<T extends NodeSummary | TopicGroups>(spec: Spec, validate: (value: unknown, allowed: Set<string>) => T, derived?: T): Promise<T> {
    if (!this.background) return this.nodeValue(spec, validate, derived);
    const responses: string[] = [];
    const result = await preparationOperation(this.runId, 'summary-node', spec.key, this.signal, async () => { try { return await this.nodeValue(spec, validate, derived, responses); } catch (error) { this.operationError ??= error; throw error; } }, undefined,
      () => ({ kind: spec.kind, model: this.sync.models.summary, session: spec.leafInput?.session, sourceKeys: [...spec.allowed], children: spec.children, responses }));
    if (result.ok) return result.value;
    this.incomplete = true;
    throw new SkippedPreparationOperation(this.operationError instanceof Error ? this.operationError.message : 'Summary operation failed previously; dependent work is skipped');
  }
  protected async nodeValue<T extends NodeSummary | TopicGroups>(spec: Spec, validate: (value: unknown, allowed: Set<string>) => T, derived?: T, responses: string[] = []): Promise<T> {
    await this.planningYield();
    this.register(spec);
    const limits = spec.batch ? BATCH_OUTPUT : LEGACY_OUTPUT;
    const dependencies = spec.leafInput
      ? new Set([...spec.leafInput.evidence, ...spec.leafInput.background])
      : new Set(spec.children.flatMap(key => {
        const items = this.dependencies.get(key);
        if (!items) throw new Error('Missing verified child dependencies');
        return [...items];
      }));
    this.dependencies.set(spec.key, dependencies);
    const verify = () => {
      if (this.signal.aborted) throw new HttpError(409, 'Generation cancelled');
      this.leafStore().verify(dependencies);
      if (spec.leafInput) this.retainInputs(dependencies);
    };
    const setStatus = (status: string, error = '') => {
      if (!this.background) this.db.prepare('UPDATE sync_tree_nodes SET status = ?, error = ? WHERE sync_id = ? AND key = ?').run(status, error, this.sync.id, spec.key);
    };
    const finish = (cached: boolean) => {
      if (this.background) {
        const row = this.db.prepare('SELECT output_json FROM summary_cache WHERE key=?').get(spec.key) as { output_json: string } | undefined;
        if (!row) throw new Error('A validated summary cache entry disappeared');
        this.cacheHashes.set(spec.key, digest(row.output_json));
      }
      if (spec.leafInput && (!cached || !this.db.prepare('SELECT 1 FROM summary_leaf_inputs WHERE key=?').get(spec.key))) {
        const frozen = this.leafStore().encode(spec.leafInput);
        const row = this.db.prepare('SELECT output_json FROM summary_cache WHERE key=?').get(spec.key) as { output_json: string };
        this.leafStore().save(spec.key, this.sync.models.summary, this.leafRecipe(spec.batch), spec.batch, frozen, row.output_json);
      }
      setStatus(cached ? 'cached' : 'done');
      const newlyProcessed = spec.kind === 'chunk' ? spec.sources.filter(key => !this.processedSources.has(key)) : [];
      newlyProcessed.forEach(key => this.processedSources.add(key));
      this.db.prepare(`UPDATE ${this.runTable} SET cache_hits = cache_hits + ?, processed_entries = processed_entries + ? WHERE id = ?`)
        .run(Number(cached), newlyProcessed.length, this.runId);
    };
    let processValue: unknown, processSourceError: string | undefined;
    this.stage(spec.kind, spec.label);
    const cache = this.db.prepare('SELECT output_json,model,prompt_version FROM summary_cache WHERE key = ?').get(spec.key) as { output_json: string; model: string; prompt_version: string } | undefined;
    if (cache) {
      // A saved summary that no longer fits, or no longer passes the checks, is removed and made again below.
      let output: T | undefined;
      if (this.compatibleCache(spec, cache)) { try { output = validate(parseJson(cache.output_json, limits.characters), spec.allowed); } catch { output = undefined; } }
      if (output === undefined) this.db.prepare('DELETE FROM summary_cache WHERE key = ?').run(spec.key);
      else { verify(); this.db.transaction(() => finish(true))(); return output; }
    }
    if (spec.reuseOnly) throw new HttpError(409, 'A completed leaf changed during planning. No paid replacement was requested; retry after checking the cache.');
    setStatus('running');
    const processLocation = spec.leafInput ? workflowLocation(spec.leafInput.workspace) : undefined;
    // The saved repositories the model can name as the place of a leaf's work. One list for the question and for its answer.
    // It is not part of the leaf's payload, so a change of the saved repositories does not make a saved summary stale.
    const repositories = spec.leafInput ? listRepositories().map(repository => repository.path) : [];
    if (spec.leafInput) rememberWorktrees();
    const previousPlace = spec.leafInput?.evidence[0] ? previousRepository(spec.leafInput.session, spec.leafInput.evidence[0].timestamp) : undefined;
    try {
      let output: T;
      if (derived !== undefined) { verify(); output = validate(derived, spec.allowed); }
      else {
        const wire = prepareModelInput(spec.kind, spec.payload, spec.allowed);
        let validationError = '';
        let previousOutput = '';
        let citationCandidate: NodeSummary | undefined;
        let maxSources = Infinity;
        let parsed: T | undefined, processRepair = false;
        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt) this.stage(`Repairing ${spec.kind}`, `${spec.label} (attempt 2 of 2)`);
          const citationRepair = attempt > 0 && citationCandidate !== undefined;
          verify();
          let response: string;
          try { response = await this.call({ task: citationRepair ? 'repair_summary_citations' : spec.kind === 'topics' ? 'group_topics' : 'summarize', stage: spec.kind,
            input: wire.input, ...(spec.leafInput && !citationRepair ? (choices => ({ repositories: choices, previous_repository: choices.find(choice => choice.folder === previousPlace)?.id ?? null }))(repositoryChoices(repositories, namedWorktrees(JSON.stringify(wire.input)))) : {}),
            ...(citationRepair ? { ...(Number.isFinite(maxSources) ? { max_distinct_sources: maxSources } : {}), citation_repairs: citationCandidate!.observations.flatMap((item, index) => Number.isFinite(maxSources) || item.evidence.length > MAX_EVIDENCE ? [{ observation: index + 1, topic: item.topic, state: item.state, summary: item.summary, candidate_source_ids: item.evidence, max_references: MAX_EVIDENCE }] : []) } : {}),
            [spec.kind === 'topics' ? 'allowed_observation_ids' : 'allowed_source_ids']: [...wire.allowed],
            ...(validationError ? { repair: { validation_error: validationError, ...(spec.batch && citationRepair ? {} : { previous_output: previousOutput }),
              instruction: citationRepair ? 'Return only selections for citation_repairs. Keep claims unchanged; select only sufficient supporting references from each observation’s candidates, at most 16 each. If max_distinct_sources is supplied, the UNION across all selections must also fit that total; repeated references count once. Never drop support for distinct claims or qualifications to meet the limit.' : 'Correct the previous output against the original input and allowed IDs. Do not invent or guess source references.' } } : {}) },
          (citationRepair ? citationRepairSystem : spec.kind === 'topics' ? groupingSystem : spec.batch ? batchSummarySystem + ((spec.payload as { goal?: string }).goal === 'current_project_briefing' ? `\nFor this final briefing selection, the exhaustive-history instructions above do not apply: ${BRIEFING_POLICY}` : '') : summarySystem) + (spec.leafInput && !citationRepair ? SUMMARY_PROCESS_PROMPT : '')); }
          catch (error) {
            if (!processRepair || this.signal.aborted) throw error;
            verify();
            if (this.accountAggregation) assertRecentSessions(this.db, this.sync.items.map(item => item.session_id));
            break;
          }
          responses.push(response);
          verify();
          try {
            const raw = parseJson(response, limits.characters + (spec.leafInput && !citationRepair ? 60000 : 0));
            if (spec.leafInput && !citationRepair) processValue = (raw as { process?: unknown }).process;
            const local = citationRepair ? repairSummaryCitations(citationCandidate!, raw, wire.allowed, limits, maxSources) : validate(raw, wire.allowed);
            parsed ??= validate(wire.decode(local), spec.allowed);
            if (spec.leafInput && !citationRepair && attempt === 0) {
              const roles = new Map([...dependencies].map(item => [sourceKey(item), item.role]));
              // Checks the process before saving; which skills were called is decided when it is saved with the originals.
              try { preparedProcess(processValue, [...spec.allowed], [...spec.allowed].map(ref => roles.get(ref) || 'unknown'), new Set(), repositories); }
              catch (error) {
                validationError = `The ordinary summary is valid. Correct the process property: ${error instanceof Error ? error.message : 'Invalid process'}`;
                previousOutput = response.slice(0, spec.batch ? 8000 : OUTPUT_CHARS);
                const run = this.db.prepare(`SELECT invocations,max_invocations FROM ${this.runTable} WHERE id=?`).get(this.runId) as { invocations: number; max_invocations: number };
                if (run.invocations >= run.max_invocations - (this.background ? 0 : 1)) break;
                processRepair = true;
                continue;
              }
            }
            break;
          } catch (error) {
            citationCandidate = error instanceof CitationLimitError ? error.candidate : undefined;
            maxSources = error instanceof CitationLimitError ? error.maxSources : Infinity;
            validationError = error instanceof Error ? error.message : 'Invalid JSON';
            previousOutput = response.slice(0, spec.batch ? 8000 : OUTPUT_CHARS);
          }
        }
        if (parsed === undefined) throw new HttpError(502, `Summary validation failed: ${validationError}. Valid chunks are cached for retry.`);
        output = parsed;
      }
      if (this.signal.aborted) throw new HttpError(409, 'Generation cancelled');
      const processInput = spec.leafInput && derived === undefined ? this.leafStore().encode(spec.leafInput) : undefined;
      let called = new Set<string>();
      if (processInput && (processValue as { fragments?: unknown[] } | null)?.fragments?.length) {
        const frozen = JSON.parse(processInput);
        try { called = calledSkills((await readWorkflowOriginals([...frozen.evidence, ...frozen.background], this.signal)).map(record => record.text)); }
        catch (error) { this.signal.throwIfAborted(); processSourceError = error instanceof Error ? error.message : 'Original verification failed'; }
        verify();
      }
      this.db.transaction(() => {
        this.db.prepare(`INSERT OR REPLACE INTO summary_cache(key, kind, model, prompt_version, output_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(spec.key, spec.kind, this.sync.models.summary, spec.batch ? LUNA_BATCH.version : PROMPT_VERSION, JSON.stringify(output), new Date().toISOString());
        finish(false);
        if (processInput) {
          const references = [...spec.allowed];
          const roles = new Map([...dependencies].map(item => [sourceKey(item), item.role]));
          saveSummaryProcess(spec.key, this.sync.models.summary, { table: this.runTable, id: this.runId }, processInput, processValue, references, references.map(ref => roles.get(ref) || 'unknown'), called, { sourceError: processSourceError, location: processLocation, rawOutputs: responses, repositories });
        }
      })();
      return output;
    } catch (error) {
      setStatus('failed', cleanText(error instanceof Error ? error.message : 'Summary failed', 1500));
      if (this.background && isPreparationLimit(error) && responses.length) throw Error('Summary validation failed and no calls remain for correction. Responses are retained.');
      throw error;
    }
  }

  protected compatibleCache(spec: Spec, row: { output_json: string; model: string; prompt_version: string }): boolean {
    if (row.model !== this.sync.models.summary || row.prompt_version !== (spec.batch ? LUNA_BATCH.version : PROMPT_VERSION)) return false;
    if (spec.kind !== 'chunk') return true;
    const receipt = this.db.prepare('SELECT recipe,output_hash FROM summary_leaf_inputs WHERE key=?').get(spec.key) as { recipe: string; output_hash: string } | undefined;
    return !receipt || (receipt.recipe === this.leafRecipe(spec.batch) && receipt.output_hash === digest(row.output_json));
  }

  protected cached(spec: Spec): boolean {
    const row = this.db.prepare('SELECT output_json,model,prompt_version FROM summary_cache WHERE key=?').get(spec.key) as { output_json: string; model: string; prompt_version: string } | undefined;
    if (!row || !this.compatibleCache(spec, row)) return false;
    try { validateSummary(parseJson(row.output_json, spec.batch ? BATCH_OUTPUT.characters : OUTPUT_CHARS), spec.allowed, spec.batch ? BATCH_OUTPUT : LEGACY_OUTPUT); return true; }
    catch { return false; }
  }
}
