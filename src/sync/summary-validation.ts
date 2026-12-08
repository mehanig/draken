import type { NodeSummary, TopicGroups } from '../types';
import { cleanText } from './normalize';
import { LEGACY_OUTPUT, OUTPUT_CHARS } from './summary-prompts';

/** Checks on summaries and topic groups returned by a model. Pure functions: no database, no model calls. */
export function parseJson(text: string, max = OUTPUT_CHARS): unknown {
  if (text.length > max) throw new Error(`Output exceeds ${max} characters`);
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, ''));
}
function boundedString(value: unknown, max: number, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Invalid ${field}`);
  return cleanText(value.trim(), max);
}
export const MAX_EVIDENCE = 16;
export class CitationLimitError extends Error {
  constructor(readonly candidate: NodeSummary, readonly maxSources = Infinity) {
    const oversized = candidate.observations.flatMap((item, index) => item.evidence.length > MAX_EVIDENCE ? [`Observation ${index + 1} cites ${item.evidence.length} distinct source IDs`] : []);
    const total = new Set(candidate.observations.flatMap(item => item.evidence)).size;
    super([...(oversized.length ? [`${oversized.join('; ')}; the maximum is 16`] : []),
      ...(total > maxSources ? [`The complete summary cites ${total} distinct source IDs; the maximum is ${maxSources}. Reduce the total by at least ${total - maxSources}`] : []),
      'Keep every claim and qualification unchanged; select sufficient specific supporting references'].join('. '));
  }
}
export function validateSummary(value: unknown, allowed: Set<string>, limits = LEGACY_OUTPUT, maxSources = Infinity): NodeSummary {
  const data = value as NodeSummary;
  if (!data || !Array.isArray(data.observations) || data.observations.length > limits.observations || !Array.isArray(data.limitations) || data.limitations.length > limits.limitations) throw new Error('Expected observations and limitations arrays');
  const states = new Set(['requested', 'in_progress', 'reported_done', 'validated', 'blocked', 'superseded', 'unclear']);
  const observations = data.observations.map((item, index) => {
    const name = `Observation ${index + 1}`;
    if (!item || !states.has(item.state)) throw new Error(`${name} has an invalid state`);
    if (!Array.isArray(item.evidence) || !item.evidence.length) throw new Error(`${name} needs a nonempty evidence array`);
    if (item.evidence.some(ref => typeof ref !== 'string' || !allowed.has(ref))) throw new Error(`${name} cites an unknown source ID; use only the supplied allowed source IDs`);
    const evidence = [...new Set(item.evidence)];
    return { topic: boundedString(item.topic, 100, 'topic'), state: item.state,
      summary: boundedString(item.summary, 1000, 'summary'), evidence };
  });
  const limitations = data.limitations.map(item => boundedString(item, 500, 'limitation'));
  if (!observations.length && !limitations.length) throw new Error('An empty summary must explain its limitations');
  const result = { observations, limitations };
  if (JSON.stringify(result).length > limits.characters) throw new Error('Summary is too large');
  if (observations.some(item => item.evidence.length > MAX_EVIDENCE) || new Set(observations.flatMap(item => item.evidence)).size > maxSources) throw new CitationLimitError(result, maxSources);
  return result;
}

/** Repair per-observation or aggregate citation excess; never truncate locally or change claims. */
export function repairSummaryCitations(candidate: NodeSummary, value: unknown, allowed: Set<string>, limits = LEGACY_OUTPUT, maxSources = Infinity): NodeSummary {
  let checked: NodeSummary;
  try { return validateSummary(candidate, allowed, limits, maxSources); }
  catch (error) { if (!(error instanceof CitationLimitError)) throw error; checked = error.candidate; }
  const targets = new Map(checked.observations.flatMap((item, index) => Number.isFinite(maxSources) || item.evidence.length > MAX_EVIDENCE ? [[index + 1, item] as const] : []));
  const data = value as { selections?: { observation: number; evidence: string[] }[] } | null;
  if (!data || Object.keys(data).some(key => key !== 'selections') || !Array.isArray(data.selections) || data.selections.length !== targets.size) throw new Error('Citation repair must select references for every overfull observation exactly once');
  const selections = new Map<number, string[]>();
  for (const selection of data.selections) {
    if (!selection || Object.keys(selection).some(key => !['observation', 'evidence'].includes(key)) || !Number.isSafeInteger(selection.observation) || !targets.has(selection.observation) || selections.has(selection.observation)) throw new Error('Citation repair names an unknown or repeated observation');
    const original = new Set(targets.get(selection.observation)!.evidence);
    if (!Array.isArray(selection.evidence) || !selection.evidence.length || selection.evidence.some(ref => typeof ref !== 'string' || !original.has(ref))) throw new Error('Citation repair must choose known references from that observation; an empty selection cannot support its claim');
    const evidence = [...new Set(selection.evidence)];
    if (evidence.length > MAX_EVIDENCE) throw new Error('Citation repair still exceeds the maximum of 16 distinct references');
    selections.set(selection.observation, evidence);
  }
  return validateSummary({ ...checked, observations: checked.observations.map((item, index) => selections.has(index + 1) ? { ...item, evidence: selections.get(index + 1)! } : item) }, allowed, limits, maxSources);
}

export function validateGroups(value: unknown, allowed: Set<string>): TopicGroups {
  const data = value as TopicGroups;
  if (!data || !Array.isArray(data.groups) || !data.groups.length || data.groups.length > allowed.size) throw new Error('Expected nonempty groups');
  const seen = new Set<string>();
  const groups = data.groups.map(group => {
    const topic = boundedString(group.topic, 100, 'topic');
    if (!Array.isArray(group.members) || !group.members.length) throw new Error('Empty topic group');
    for (const member of group.members) {
      if (typeof member !== 'string' || !allowed.has(member) || seen.has(member)) throw new Error('Topic grouping omitted, invented, or duplicated an observation');
      seen.add(member);
    }
    return { topic, members: group.members };
  });
  if (seen.size !== allowed.size) throw new Error('Topic grouping omitted observations');
  return { groups };
}
