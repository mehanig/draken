import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../errors';
import { prepareEvidence } from '../evidence';
import { evidenceDependencies } from '../evidence-adapter';
import { invokePi } from '../sync/pi';
import { defaultModels } from '../sync/models';
import { cleanText } from '../sync/normalize';
import { PLAIN_ENGLISH } from '../plain-english';
import { readFactory } from '../factory/service';
import { listRepositories } from '../factory/repositories';
import { defaultBranch, git, publishedBranch } from '../factory/git';
import { researchFolder, startResearchRun } from '../factory/workspace';
import type { WorkspaceRun } from '../factory/workspace-types';
import { logFailure } from '../log';
import { createHash } from 'node:crypto';
import { assemble, checkPlan, imageName, type Plan, type PlanWorkflow } from './check';
import { addWork, bodyOf, imageFolder, itemRows, planRow, saveResearch, setPlanStatus, type Usage } from './store';

/** What every research run is told: what a plan is and what an item must hold. The same for every repository. */
const INSTRUCTION = `You are asked for a PLAN, not for the work. A person will read your plan and approve it part by part before anything is done. Later, separate runs do each approved part.

Research first. Read the repository's code, tests and documents that the request touches, until you know how the work would really be done here. Read /factory/given/history.json: what was done and decided before on this subject, found in the owner's earlier work (references look like H followed by 24 characters). Read /factory/given/workflows.json: the saved workflows that can do work, in every repository Draken works in, each with its purpose, its inputs and its outside actions (actions with an effect outside a run: a pull request, a merge, a release). The repository's own rules (AGENTS.md) are below; they decide how work here is split, checked and released.

Then split the work into ITEMS. The aim: a person can read one item in a minute or two and say yes or no to it on its own. Use as many items as that needs: few for a small request, many for a large one. One item is done by ONE saved workflow. Work that needs two workflows is two items. Put the items in the order they must be done.

Make items SMALL, along the lines the code already has. The person reviews the result of each item too, so an item is one change that can be understood and checked on its own: one behaviour a user sees, or one shared part that later items build on. Split an item when any of these is true:
- its "what" joins different behaviours with "and" or "then" (sign-in for one provider and for another; a login view and a model selector);
- it changes parts of the code that are really separate and could each be finished alone (a server change and the page that uses it);
- it carries decisions about unrelated things;
- its inputs need a long list of separate acceptance points.
Do NOT split below what the code separates. Read how the code is built before you split:
- When one change in a shared component or function gives the behaviour in several places (two pages that show the same component), that is ONE item. Say in it what differs in each place.
- Never plan a switch, a flag, a restriction or temporary code whose only purpose is to make an item smaller, or to hide finished work until a later item shows it. An item that takes away what an earlier item added only for the split means the two are one item.
- Every item leaves the code in a state someone would choose on purpose.
- More items is not better. Each item costs a whole run with its setup and checks, and the person's attention. The right number is the number of changes that are really separate.
A usual shape for a feature: first a shared part, when there really is one that later items build on; then each behaviour as its own item; then delivery. Size is about review: do not make an item large because one run could do it all, and do not make it small by cutting one change in two.
Items that build on each other can start from the earlier item's branch, so splitting does not mean many separate deliveries. Starting from an earlier item's branch works with EVERY saved workflow: Draken gives the run that branch as its checkout, whatever the workflow's text says about branches, and the run adds its work on top. So items can always be stacked on one branch.

A plan has TWO READERS, and each field is written for one of them.
- The PERSON who approves reads: title, what, decisions, doneWhen, the captions of pictures, and the plan's understood, notInPlan and unknown. They did not read the code and will not. Write these as you would tell a colleague across a table: short sentences, everyday words, what a user of the product would see. Do not use the code's internal names, file names, function names, test names or terms of this trade in them, unless the item is about that very thing; when you must, say in a few words what it is. No lists of cases. If a sentence only makes sense to someone who read the code, it is in the wrong field.
- The RUN that does the item reads: inputs. Put there everything exact and technical: names in the code, every case to cover, the tests to write, what not to touch. Long and dense is right there. The person can open it and usually will not.
- evidence is for either: where to look.
The repository's rules about writing apply to these texts too.

Each item says:
- key: a short name in lower-case letters, digits and hyphens. In a revision, keep the key of an item that stays the same work.
- title: a few words a user of the product would understand.
- what: two or three short sentences: what this part does for the user (or for the later items) and why it is needed.
- decisions: every real choice you made for this part. For each: choice (what you chose), instead (the other way you did not take), reason (why): one plain sentence each. A decision without a reason is refused. Use [] when there was no choice. Do not invent choices.
- workflow: the ref of the saved workflow that does it (W1, W2, ...). Choose by what the workflow really does, not by its title. When NO saved workflow can do this part, set workflow to "" and say in missing what workflow would be needed; do not bend another workflow to it and do not describe a procedure of your own. Otherwise missing is "".
- inputs: a value for each input of that workflow, written for this item. They are all the run will know of your research: say exactly what to build and how to tell it is right. Give only inputs the workflow declares.
- allow: the ids of the workflow's outside actions that this item needs. Approving the item allows exactly these. Allow what the item needs to reach its end and nothing more.
- dependsOn: the keys of the earlier items whose work this item really needs. Two pieces that do not need each other do not depend on each other, even when one comes later in the plan.
- startsFrom: "" when the item starts from the default branch (then the work of the items it depends on must be merged by then: by their own workflow, or by an item of its own). Or the key of the earlier item whose pushed branch it starts from (then the items stack and are merged together later). Choose from the repository's rules. Where a merge deploys or publishes (read the rules and the CI files to find out), do not deliver an unfinished feature piece by piece: users would get half of it, and every merge would be a deployment. Stack the items of one feature on one branch and plan ONE delivery item at the end. Merge a piece on its own only when it is complete and useful to users without the rest, and say that as a decision. The person sees this and can change it.
- doneWhen: one or two sentences: what the person would see when it worked. ("Both Pi views show a Sign in with OpenAI button, and signing in with it works without typing a command.") The list of tests and cases belongs in inputs, not here.
- evidence: what the item relies on, as { ref, note }: ref is a history reference from history.json (copy it exactly) or a place in the code (a file path, with a line when it helps); note says what it shows.

The plan also says, once, for the person: understood (the request as you understood it, in two or three sentences), notInPlan (parts of the requested work, or work a reader would expect, that you left out, and why; one sentence each), unknown (what you could not find out about the work and that changes what should be done; one or two plain sentences each; say so plainly rather than guess). These are about the work, not about this research run: do not list that planning changes nothing, or facts about this container.

Write the plan as files:
- /factory/out/plan/plan.json: {"understood":"...","notInPlan":["..."],"unknown":["..."],"items":["first-key","second-key"]} with the item keys in the plan's order.
- /factory/out/plan/items/<key>.json for each item: {"key":"...","title":"...","what":"...","decisions":[{"choice":"...","instead":"...","reason":"..."}],"workflow":"W1","missing":"","inputs":{"name":"value"},"allow":["id"],"dependsOn":[],"startsFrom":"","doneWhen":"...","evidence":[{"ref":"...","note":"..."}],"images":[]}
Write one file at a time. Then run: node /factory/given/check-plan.cjs  It lists what is wrong with the plan's form. Repair and run it again until it prints "No problems." Then read your plan once more as its reviewer: is every item small, is its reason clear, is the order right?

PICTURES, for items that change what a user sees. A person cannot judge a change to a screen from words. If the repository's instructions or files tell you how to build and run the application and how to take a screenshot (its browser tests usually show how), then for each such item make a quick DRAFT of the change in your checkout: its appearance only, in its real place with the application's real styling, with no working logic behind it. Take a screenshot of the screen with the draft and save it in /factory/out/plan/images/ as a .png file with a short name in lower-case letters, digits and hyphens. Name it in the item: "images":[{"file":"name.png","caption":"what the picture shows"}]. Do not write a condition into an item's inputs that its run cannot check, such as "require the person's acceptance of the earlier items": the person accepts by approving the item, and the run is told that the item was approved. Draw each draft the way the finished work should look: the run that builds the item is given your pictures and is told that its result must look as finished as they do. In that item's inputs, also say the look in words (layout, sections, spacing, text sizes, what is hidden). Keep the drafts of earlier items when a later item builds on them. A picture of the screen as it is now also helps when it is hard to say where a change goes; its caption says that it is the screen today. If the application cannot be built or run here, or the repository does not say how, do not spend long on it: give no pictures and say in unknown that none could be made, and why. An item that changes nothing a user sees has no pictures. In a revision, keep the "images" of an item whose appearance does not change exactly as they are in current-plan.json; those files are already kept.

Your checkout is a scratch copy. You may edit it to make drafts and to try things; everything in it is thrown away when this run ends. Do not commit, push or publish anything. You were given no credentials for that.`;

/** The saved workflows a plan can use: prepared, enabled, and in a repository Draken works in. Named W1, W2, ... for the research. */
export async function planWorkflows(signal: AbortSignal): Promise<PlanWorkflow[]> {
  const folders = listRepositories().map(repository => repository.path), found: PlanWorkflow[] = [];
  for (let cursor: number | undefined; ;) {
    const page = await readFactory(cursor, signal);
    for (const proposal of page.proposals) {
      const workflow = proposal.task?.workflow || proposal.decision?.assessment.workflow, graph = proposal.graph;
      if (!workflow || proposal.disabled || proposal.enrichment?.status !== 'ready' || graph?.status !== 'ready' || graph.loop || graph.outOfDate || !folders.includes(proposal.location.path)) continue;
      found.push({ ref: '', id: proposal.id, repository: proposal.location.path, purpose: workflow.purpose, appliesWhen: workflow.appliesWhen, inputs: proposal.enrichment.value!.guidance.inputs, outside: graph.outside });
    }
    if (page.nextCursor === null) break; cursor = page.nextCursor;
  }
  return found.sort((a, b) => a.repository.localeCompare(b.repository) || a.purpose.localeCompare(b.purpose)).map((workflow, i) => ({ ...workflow, ref: `W${i + 1}` }));
}
/** The same workflows named by their own IDs, as saved items name them. */
export const byId = (workflows: readonly PlanWorkflow[]): PlanWorkflow[] => workflows.map(workflow => ({ ...workflow, ref: workflow.id }));

/** Search the history for what was done and decided before on the request. Returns the packet for the research run and the
 * references a plan may name. A search that finds nothing or fails is said in the packet; the research goes on without it. */
async function history(plan: number, request: string, signal: AbortSignal): Promise<{ text: string; refs: string[] }> {
  const model = defaultModels().final; let usage: Usage = { model };
  try {
    const found = await prepareEvidence({ question: request, before: new Date().toISOString(), signal,
      ask: (payload, system) => invokePi(JSON.stringify(payload), { model, system, signal, thinking: 'medium', onAccounting: accounting => { usage = { model, accounting }; } }) }, evidenceDependencies);
    addWork(plan, 'search', { usage, note: found.kind === 'ready' ? `${found.refs.length} history references` : found.message });
    return found.kind === 'ready' ? { text: found.text, refs: found.refs } : { text: JSON.stringify({ note: `The history search found nothing to use: ${found.message}` }), refs: [] };
  } catch (error) {
    if (signal.aborted) throw error;
    const reason = cleanText(error instanceof Error ? error.message : String(error), 600);
    addWork(plan, 'search', { usage, note: `The history search failed: ${reason}` });
    return { text: JSON.stringify({ note: `The history search failed (${reason}). Plan from the code, and say in unknown that earlier work was not searched.` }), refs: [] };
  }
}

const going = new Map<number, AbortController>();

/** Research a plan's request and save the plan it writes. With `note`, revise the saved plan: `itemKey` is the item the note is about.
 * Returns when the research run has started; `onSaved` is called after its plan is saved. */
export async function research(id: number, onSaved: () => void, note?: { itemKey: string; text: string }): Promise<void> {
  const plan = planRow(id);
  if (!plan) throw new HttpError(404, 'Plan not found.');
  if (going.has(id)) throw new HttpError(409, 'Research for this plan is going.');
  const repository = listRepositories().find(saved => saved.path === plan.repository);
  if (!repository) throw new HttpError(409, `Factory does not run in ${plan.repository}. Add it in Settings → Repositories.`);
  const controller = new AbortController(); going.set(id, controller); setPlanStatus(id, 'researching');
  // A plan that the person stopped meanwhile stays stopped, whatever the research did.
  const stopped = () => planRow(id)?.status === 'stopped';
  const fail = (reason: string) => { going.delete(id); if (!stopped()) setPlanStatus(id, itemRows(id).length ? 'ready' : 'failed', reason); };
  try {
    const signal = controller.signal, workflows = await planWorkflows(signal);
    // The history is searched once, for the first research. A revision starts from the saved plan, which holds what was found, and may name the same references.
    const found = note ? { text: JSON.stringify({ note: 'This is a revision. The history was searched for the first research; what it showed is in the saved plan\'s items. Keep their history references.' }), refs: JSON.parse(plan.history_json) as string[] }
      : await history(id, plan.request, signal);
    const ref = publishedBranch(repository, defaultBranch(repository.path)), agents = git(repository.path, ['show', `${ref}:AGENTS.md`]).trim();
    // A revision starts from the saved plan, with workflows named as this research names them.
    const refOf = new Map(workflows.map(workflow => [workflow.id, workflow.ref])), rows = itemRows(id).filter(row => row.status !== 'removed');
    const saved = note ? { understood: plan.understood, notInPlan: JSON.parse(plan.not_in_plan_json), unknown: JSON.parse(plan.unknown_json),
      items: rows.map(row => { const item = bodyOf(row); return { ...item, workflow: refOf.get(item.workflow) || '', started: row.message_id !== null }; }) } : undefined;
    // The plan is read by a person: Draken's own rule for the words it writes goes with the instruction, as it does with chat.
    const preface = [INSTRUCTION, `How to write: ${PLAIN_ENGLISH}`,
      agents ? `The repository's rules (AGENTS.md):\n<agents_md>\n${agents}\n</agents_md>\nRead the documents it points to when they matter for the request.` : 'This repository has no AGENTS.md. Say so in unknown.',
      `The request:\n<request>\n${plan.request}\n</request>`,
      ...(note ? [`This is a REVISION. The plan so far is in /factory/given/current-plan.json. The person wrote this note about the item "${note.itemKey}":\n<note>\n${note.text}\n</note>\nChange what the note asks for and what must follow from it. Leave every other item exactly as it is, with its key, so that it keeps its approval. An item with "started": true is already at work or done: do not change it (leave "started" out of the files you write). Write the whole plan again as files.`] : [])].join('\n\n');
    const check = `const fs=require('node:fs'),path=require('node:path'),{assemble,checkPlan}=require('./check.js');
const read=name=>{try{return fs.readFileSync(path.join('/factory/out/plan',name),'utf8');}catch{return undefined;}};
const given=name=>JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8')),{plan,problems}=assemble(read);
let made=[];try{made=fs.readdirSync('/factory/out/plan/images');}catch{}
const all=[...problems,...(plan?checkPlan(plan,given('workflows.json'),given('history-refs.json'),[...made,...given('kept-images.json')],given('started.json')):[])];
console.log(all.length?all.map(problem=>'- '+problem).join('\\n'):'No problems.');process.exit(all.length?1:0);\n`;
    const names = new Map(listRepositories().map(saved => [saved.path, saved.name]));
    const runId = randomUUID();
    const run = await startResearchRun({ id: runId, plan: id, repository: repository.path, ref, preface,
      instruction: 'Research the request and write the plan as the files described above. Check it with node /factory/given/check-plan.cjs until it prints "No problems." Report in a few sentences what the plan is and what you could not find out.',
      given: { 'history.json': found.text, 'history-refs.json': JSON.stringify(found.refs), 'kept-images.json': JSON.stringify(keptImages(id)), 'started.json': JSON.stringify(startedKeys(id)), 'check-plan.cjs': check, 'check.js': fs.readFileSync(path.join(__dirname, 'check.js'), 'utf8'),
        'workflows.json': JSON.stringify(workflows.map(workflow => ({ ref: workflow.ref, repository: names.get(workflow.repository) || workflow.repository, purpose: workflow.purpose, appliesWhen: workflow.appliesWhen, inputs: workflow.inputs, outside: workflow.outside })), null, 1),
        ...(saved ? { 'current-plan.json': JSON.stringify(saved, null, 1) } : {}) } },
      ended => { try { const wasStopped = stopped(); finish(id, ended, workflows, found.refs, !!agents, fail); if (wasStopped) setPlanStatus(id, 'stopped'); else if (planRow(id)?.status === 'ready') onSaved(); } catch (error) { logFailure('A plan could not be saved', { plan: id }, error); fail('The plan could not be saved. See the server log.'); } });
    addWork(id, 'research', { runId: run.id, ...(note ? { itemKey: note.itemKey, note: note.text } : {}) });
  } catch (error) {
    fail(cleanText(error instanceof Error ? error.message : String(error), 2000));
    if (!(error instanceof HttpError) && !controller.signal.aborted) logFailure('Research for a plan could not start', { plan: id }, error);
  }
}
/** The items of a plan whose work has started. A revision leaves them as they are, so they are not checked against today's workflows. */
const startedKeys = (id: number) => itemRows(id).filter(row => row.message_id !== null).map(row => row.key);
/** The pictures a plan already keeps. A revision may name them again without making them again. */
function keptImages(id: number): string[] { try { return fs.readdirSync(imageFolder(id)).filter(imageName); } catch { return []; } }
/** Whether a file's first bytes are those of a PNG, JPEG or WebP picture. */
function isPicture(file: string): boolean {
  const head = Buffer.alloc(12), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, 12, 0); } finally { fs.closeSync(fd); }
  return head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
    || (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP');
}
/** The research run ended: read what it wrote, check it and save it, or say why there is no plan. */
function finish(id: number, run: WorkspaceRun, workflows: PlanWorkflow[], refs: string[], agentsFile: boolean, fail: (reason: string) => void): void {
  if (run.status !== 'completed') return fail(`The research run ended as ${run.status}. ${cleanText(run.detail, 1500)}`);
  const folder = researchFolder(run.id);
  const { plan, problems } = assemble(name => { try { return fs.readFileSync(path.join(folder, name), 'utf8'); } catch { return undefined; } });
  // Pictures the run made, and those the plan already keeps (a revision names them again).
  const made = path.join(folder, 'images'), kept = keptImages(id);
  let fresh: string[] = []; try { fresh = fs.readdirSync(made).filter(imageName); } catch { /* the run made no pictures */ }
  const all = [...problems, ...(plan ? checkPlan(plan, workflows, refs, [...fresh, ...kept], startedKeys(id)) : [])];
  for (const name of new Set(plan?.items.flatMap(item => (item.images || []).map(image => image.file)) || []))
    if (fresh.includes(name) && !isPicture(path.join(made, name))) all.push(`the picture ${name} is not a PNG, JPEG or WebP image`);
  if (all.length || !plan) return fail(`The research run wrote a plan that cannot be used: ${all.slice(0, 12).join('; ')}`);
  // Saved items name their workflow by its ID, which stays the same when the short names of a later research differ.
  const idOf = new Map(workflows.map(workflow => [workflow.ref, workflow.id]));
  // A new picture is kept under a name made from its content, so a later research cannot replace it by using its name again.
  const keep = (name: string) => {
    if (!fresh.includes(name)) return name;
    const bytes = fs.readFileSync(path.join(made, name)), stored = `${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}${path.extname(name)}`;
    fs.mkdirSync(imageFolder(id), { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(imageFolder(id), stored), bytes, { mode: 0o600 });
    return stored;
  };
  const saved: Plan = { ...plan, items: plan.items.map(item => ({ ...item, workflow: item.workflow ? idOf.get(item.workflow)! : '', images: (item.images || []).map(image => ({ file: keep(image.file), caption: image.caption })) })) };
  going.delete(id); saveResearch(id, saved, refs, agentsFile);
}
/** Stop the preparation of a plan's research; a research run that already started is cancelled as any run is. */
export function stopResearch(id: number): void { going.get(id)?.abort(); }
/** The server stops: no research is being prepared any more. */
export function stopAllResearch(): void { for (const controller of going.values()) controller.abort(); going.clear(); }
/** After a restart no research is going: a plan left in research says so. */
export function researchCutOff(id: number): void {
  if (planRow(id)?.status === 'researching' && !going.has(id)) setPlanStatus(id, itemRows(id).length ? 'ready' : 'failed', 'The research was cut off by a restart. Start it again.');
}
