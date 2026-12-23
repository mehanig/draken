/** A plan's form and the checks on it. This file imports nothing: the research run uses the same checks inside its container. */

/** A saved workflow as a plan may use it. `ref` is the short name the research uses for it (W1, W2, ...). */
export interface PlanWorkflow {
  ref: string; id: string; repository: string; purpose: string; appliesWhen: string;
  inputs: { name: string; label: string; description: string; required: boolean }[];
  outside: { id: string; label: string }[];
}
interface PlanDecision { choice: string; instead: string; reason: string }
/** One part of a plan: small enough to judge on its own, done by one saved workflow. */
export interface PlanItem {
  /** A short name that stays the same when the plan is revised. */
  key: string; title: string;
  /** What this part does and why it is needed. */
  what: string;
  /** Each choice made for this part, the choice not taken, and the reason. */
  decisions: PlanDecision[];
  /** The saved workflow that does it. Empty when no saved workflow can: then `missing` says what is needed. */
  workflow: string; missing: string;
  inputs: Record<string, string>;
  /** The workflow's outside actions this item would allow. */
  allow: string[];
  /** The earlier items that must be done first. */
  dependsOn: string[];
  /** '' for the default branch, or the key of the earlier item whose pushed branch this item starts from. */
  startsFrom: string;
  /** How a person can tell that it worked. */
  doneWhen: string;
  /** What the item relies on: history references (H...) and places in the code. */
  evidence: { ref: string; note: string }[];
  /** Pictures of a draft of the item, made during research: an image file and what it shows. Absent or empty when there is none. */
  images?: { file: string; caption: string }[];
}
/** The name of a picture file: plain, with no folder. */
export const imageName = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,79}\.(?:png|jpg|jpeg|webp)$/.test(value);
export interface Plan {
  /** The request as the research understood it. */
  understood: string;
  /** What is not in the plan, and why. */
  notInPlan: string[];
  /** What the research could not find out. */
  unknown: string[];
  items: PlanItem[];
}

const text = (value: unknown, max: number): value is string => typeof value === 'string' && !!value.trim() && value.length <= max;
const texts = (value: unknown, max: number): value is string[] => Array.isArray(value) && value.every(entry => text(entry, max));
const fields = (value: unknown, names: string[]): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(name => names.includes(name));
const ITEM = ['key', 'title', 'what', 'decisions', 'workflow', 'missing', 'inputs', 'allow', 'dependsOn', 'startsFrom', 'doneWhen', 'evidence', 'images'];

/** What is wrong with one item on its own, in words its writer can act on. `history` holds the history references the plan may name;
 * `pictures` the picture files that exist (not given: the files are not checked here). */
export function checkItem(value: unknown, workflows: readonly PlanWorkflow[], history: readonly string[], pictures?: readonly string[], started = false): string[] {
  if (!fields(value, ITEM)) return [`an item is an object with only these fields: ${ITEM.join(', ')}`];
  const item = value as Partial<PlanItem>, problems: string[] = [];
  if (typeof item.key !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(item.key)) return ['key must be a short name of lower-case letters, digits and hyphens that starts with a letter'];
  const say = (problem: string) => problems.push(`item ${item.key}: ${problem}`);
  if (!text(item.title, 120)) say('title must be 1 to 120 characters');
  if (!text(item.what, 2000)) say('what must say what this part does and why, in 1 to 2,000 characters');
  if (!text(item.doneWhen, 1000)) say('doneWhen must say how a person can tell it worked, in 1 to 1,000 characters');
  if (!Array.isArray(item.decisions)) say('decisions must be a list (empty when no choice was made)');
  else item.decisions.forEach((decision, i) => {
    if (!fields(decision, ['choice', 'instead', 'reason']) || !text(decision.choice, 600) || !text(decision.instead, 600)) say(`decision ${i + 1} needs choice and instead: what was chosen and what was not`);
    else if (!text(decision.reason, 1000)) say(`decision ${i + 1} has no reason`);
  });
  if (!Array.isArray(item.evidence) || item.evidence.some(entry => !fields(entry, ['ref', 'note']) || !text(entry.ref, 300) || !text(entry.note, 600))) say('evidence must be a list of { ref, note }: a history reference or a place in the code, and what it shows');
  else for (const entry of item.evidence) if (/^H[a-f0-9]{24}$/.test(entry.ref) && !history.includes(entry.ref)) say(`evidence ${entry.ref} is not one of the history references that were given`);
  if (item.images !== undefined) {
    if (!Array.isArray(item.images) || item.images.some(entry => !fields(entry, ['file', 'caption']) || !imageName(entry.file) || !text(entry.caption, 300))) say('images must be a list of { file, caption }: a .png, .jpg or .webp file name in lower-case letters, digits and hyphens, and what the picture shows');
    else for (const entry of item.images) if (pictures && !pictures.includes(entry.file)) say(`the picture ${entry.file} is not in the images folder`);
  }
  if (!texts(item.dependsOn, 40) || new Set(item.dependsOn).size !== item.dependsOn.length) say('dependsOn must be a list of item keys, each once (empty when it depends on nothing)');
  if (typeof item.startsFrom !== 'string') say('startsFrom must be "" (the default branch) or the key of an earlier item');
  // An item whose work has started is a record of what ran. Its workflow may have changed since (another input name, another
  // action) or be gone; that is no fault of the plan, and a revision leaves the item as it is.
  if (started) return problems;
  if (typeof item.workflow !== 'string' || typeof item.missing !== 'string') { say('workflow and missing must be text'); return problems; }
  if (!fields(item.inputs, Object.keys(item.inputs || {})) || Object.values(item.inputs).some(entry => typeof entry !== 'string')) { say('inputs must be an object of text values'); return problems; }
  if (!Array.isArray(item.allow) || item.allow.some(entry => typeof entry !== 'string') || new Set(item.allow).size !== item.allow.length) { say('allow must be a list of outside action ids, each once'); return problems; }
  if (!item.workflow) {
    // No saved workflow can do this part: the item says what is missing and carries nothing to run.
    if (!text(item.missing, 1000)) say('an item without a workflow must say in missing what workflow is needed');
    if (Object.keys(item.inputs).length || item.allow.length) say('an item without a workflow has no inputs and allows nothing');
    return problems;
  }
  if (item.missing) say('an item with a workflow leaves missing empty');
  const workflow = workflows.find(known => known.ref === item.workflow);
  if (!workflow) { say(`workflow ${item.workflow} is not one of the saved workflows that were given`); return problems; }
  for (const name of Object.keys(item.inputs)) if (!workflow.inputs.some(input => input.name === name)) say(`workflow ${workflow.ref} has no input ${name}`);
  for (const input of workflow.inputs) {
    const given = item.inputs[input.name] ?? '';
    if (input.required && !given.trim()) say(`workflow ${workflow.ref} needs a value for its input ${input.name}`);
    if (given.length > 2000) say(`input ${input.name} is longer than 2,000 characters`);
  }
  if (JSON.stringify(item.inputs).length > 3000) say('the inputs together are longer than 3,000 characters; say less, or split the item');
  for (const id of item.allow) if (!workflow.outside.some(action => action.id === id)) say(`workflow ${workflow.ref} has no outside action ${id}`);
  return problems;
}

/** What is wrong with a plan; an empty list when it can be saved. */
/** `started` are the keys of the items whose work has started: only their form is checked, not what their workflow accepts today. */
export function checkPlan(value: unknown, workflows: readonly PlanWorkflow[], history: readonly string[], pictures?: readonly string[], started: readonly string[] = []): string[] {
  if (!fields(value, ['understood', 'notInPlan', 'unknown', 'items'])) return ['a plan is an object with only these fields: understood, notInPlan, unknown, items'];
  const plan = value as Partial<Plan>, problems: string[] = [];
  if (!text(plan.understood, 4000)) problems.push('understood must say the request as you understood it, in 1 to 4,000 characters');
  if (!texts(plan.notInPlan, 600)) problems.push('notInPlan must be a list of short texts (empty when nothing was left out)');
  if (!texts(plan.unknown, 600)) problems.push('unknown must be a list of short texts (empty when nothing stayed unknown)');
  if (!Array.isArray(plan.items) || !plan.items.length) return [...problems, 'a plan needs at least one item'];
  const earlier: string[] = [];
  for (const entry of plan.items) {
    const found = checkItem(entry, workflows, history, pictures, started.includes((entry as PlanItem)?.key)); problems.push(...found);
    const item = entry as PlanItem;
    if (typeof item?.key !== 'string' || found.some(problem => problem.startsWith('key ') || problem.startsWith('an item is'))) continue;
    if (earlier.includes(item.key)) { problems.push(`item ${item.key}: another item has this key`); continue; }
    const needs = Array.isArray(item.dependsOn) ? item.dependsOn : [];
    for (const key of needs) if (!earlier.includes(key)) problems.push(`item ${item.key}: depends on ${key}, which is not an earlier item`);
    if (typeof item.startsFrom === 'string' && item.startsFrom && !needs.includes(item.startsFrom)) problems.push(`item ${item.key}: starts from ${item.startsFrom}, so it must also depend on it`);
    earlier.push(item.key);
  }
  return problems;
}

/** Put together the plan a research run wrote as files: plan.json (understood, notInPlan, unknown, and items as the list of item
 * keys in order) and items/<key>.json for each item. `read` returns a file's text, or undefined when it is not there. */
export function assemble(read: (name: string) => string | undefined): { plan?: Plan; problems: string[] } {
  const parse = (name: string): unknown => { const found = read(name); if (found === undefined) throw Error(`${name} is missing`); try { return JSON.parse(found); } catch { throw Error(`${name} is not valid JSON`); } };
  try {
    const head = parse('plan.json');
    if (!fields(head, ['understood', 'notInPlan', 'unknown', 'items']) || !Array.isArray(head.items) || head.items.some(key => typeof key !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(key)))
      return { problems: ['plan.json is an object with understood, notInPlan, unknown and items; items is the list of item keys in the plan\'s order'] };
    return { plan: { ...head, items: (head.items as string[]).map(key => parse(`items/${key}.json`)) } as Plan, problems: [] };
  } catch (error) { return { problems: [(error as Error).message] }; }
}
