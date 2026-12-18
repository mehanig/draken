const {test,beforeEach,afterEach}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {getDb,closeDb}=require('../dist/db/schema');
const {initProcessSchema}=require('../dist/db/process-schema');
const {frozenEvidence}=require('./fixtures/source-entry.cjs');
const {readWorkflowOriginals}=require('../dist/evidence-adapter');
const {saveSummaryProcess,pendingWorkflows}=require('../dist/factory/learning-store');
const {reconstructPendingTasks,readLearningParent,readLearningParents,independentTasks}=require('../dist/factory/episode-store');
const {learnSummaryWorkflows}=require('../dist/factory/learning');
const {readFactory}=require('../dist/factory/service');
const {reconstructTask}=require('../dist/workflow-learning');
let root,db,prior,controller,calls;
beforeEach(()=>{closeDb();prior={...process.env};root=fs.mkdtempSync(path.join(os.tmpdir(),'task-reconstruction-'));fs.mkdirSync(root+'/repo');Object.assign(process.env,{DRAKEN_DATA_DIR:root+'/state',DRAKEN_PI_SESSIONS_DIR:root+'/sessions'});db=getDb();controller=new AbortController();calls=[];});
afterEach(()=>{controller.abort();closeDb();for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);fs.rmSync(root,{recursive:true,force:true});});
async function fragment(label,{session='one',goal='Release 1.2.3',text='Continue the release of 1.2.3.',cwd=root+'/repo',uncited=false,pointer}={}){
 const primary=pointer||frozenEvidence(db,root+'/sessions',text,{session,cwd,role:'user'}),background=Array.from({length:typeof uncited==='number'?uncited:Number(uncited)},()=>frozenEvidence(db,root+'/sessions','Uncited context.',{session,cwd,role:'assistant'}));
 const records=await readWorkflowOriginals([primary,...background],controller.signal);
 const process={summary:goal,fragments:[{key:label,goal,context:'The requested release',state:'partial',refs:['S1'],coverage:{triggerRefs:[],outcomeRefs:[],gaps:['Partial task history']},
  stages:[{key:'work',action:text,normalizedAction:'Perform release work',role:'main',condition:null,claims:[{description:text,basis:'requested',refs:['S1']}],refs:['S1'],tools:[],skills:[]}],dependencies:[],decisions:[],exceptions:[],questions:[],matching:{goal:'Publish a release',context:'A release is requested'}}],limitations:['Historical fragment']};
 assert.equal(saveSummaryProcess(label,'fixture/model',{table:'background_runs',id:1},JSON.stringify({session,workspace:cwd,evidence:[primary],background}),process,records.map(r=>r.ref),records.map(r=>r.role),new Set()),true);
 return {primary,background};
}
function decision(input,choose=()=>true){const members=input.fragments.filter(f=>choose(f,input.fragments[0]));return{status:'task',members:members.map(f=>f.id),reason:'Fixture task-instance judgment',coverage:{triggerRefs:[],outcomeRefs:[],gaps:['Partial task history']}};}
const ask=async(input)=>{calls.push(input);if(input.task==='reconstruct_task')return JSON.stringify(decision(input));if(input.task==='select_workflow_candidates')return JSON.stringify({selected:input.candidates.slice(0,1).map(c=>c.id)});return JSON.stringify({relation:'same_workflow_candidate',workflow:{purpose:'Publish a release',method:['Perform release work'],appliesWhen:'A release is requested'},stagePairs:[{left:input.left.stages[0].id,right:input.right.stages[0].id}],reason:'Same procedure, separate task instances',limitations:[]});};
const reconstruct=(callback=ask,run=1)=>reconstructPendingTasks(run,'fixture/model',callback,controller.signal);
const tasks=()=>db.prepare("SELECT id episode,revision FROM work_episodes WHERE assembly='reconciled' AND superseded_by IS NULL ORDER BY rowid").all();

test('three disjoint chunks of one task assemble once and cannot form three recurrent workflow pairs',async()=>{
 await fragment('request',{text:'Release 1.2.3.'});await fragment('implementation');await fragment('verification',{text:'Continue by verifying the published 1.2.3.'});
 await learnSummaryWorkflows(1,'fixture/model',ask,controller.signal);
 assert.equal(tasks().length,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM episode_memberships').get().n,3);
 assert.deepEqual(calls.map(c=>c.task),['reconstruct_task']);assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,0);assert.equal(pendingWorkflows(),false);
 const saved=await readLearningParent(tasks()[0],controller.signal);assert.equal(saved.input.stages.length,3);assert.equal(saved.input.complete,false);assert.equal(new Set(saved.input.stages.map(s=>s.id)).size,3);
 await learnSummaryWorkflows(1,'fixture/model',ask,controller.signal);assert.equal(calls.length,1);
});
test('different task IDs without a recorded distinction cannot establish recurrence',async()=>{
 await fragment('first',{session:'a',goal:'Release 1.2.3'});await reconstruct();const first=tasks()[0];
 db.prepare("UPDATE agent_sessions SET included=0 WHERE id='a'").run();await fragment('second',{session:'b',goal:'Release 1.2.4'});await reconstruct(ask,2);
 db.prepare("UPDATE agent_sessions SET included=1 WHERE id='a'").run();const second=tasks()[1];assert.equal(independentTasks(first,second),false);
 const before=calls.length;await learnSummaryWorkflows(3,'fixture/model',ask,controller.signal);assert.equal(calls.length,before);assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,0);
 await fragment('continuation',{session:'b',goal:'Release 1.2.4'});
 const separate=async input=>input.task==='reconstruct_task'?(calls.push(input),JSON.stringify(decision(input,(f,current)=>f.process.goal===current.process.goal))):ask(input);
 await learnSummaryWorkflows(4,'fixture/model',separate,controller.signal);assert.equal(independentTasks(tasks()[0],tasks()[1]),true);assert.equal((await readFactory(undefined,controller.signal)).proposals.length,1);
});
test('a task continuing across sessions is still one task',async()=>{
 await fragment('start',{session:'first',text:'Release 1.2.3.'});await fragment('continuation',{session:'second',text:'Continue the 1.2.3 release from the other session.'});await reconstruct();
 assert.equal(tasks().length,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM episode_memberships').get().n,2);assert.equal(calls.length,1);
});
test('different release instances in one session remain separate despite identical generic methods',async()=>{
 await fragment('first',{goal:'Release 1.2.3',text:'Release 1.2.3.'});await fragment('second',{goal:'Release 1.2.4',text:'Now release 1.2.4.'});
 const separate=async input=>input.task==='reconstruct_task'?(calls.push(input),JSON.stringify(decision(input,(f,first)=>f.process.goal===first.process.goal))):ask(input);
 await learnSummaryWorkflows(1,'fixture/model',separate,controller.signal);
 assert.equal(tasks().length,2);assert.equal(calls.filter(c=>c.task==='compare_workflow_identity').length,1);
 assert.equal((await readFactory(undefined,controller.signal)).proposals.length,1);
 assert.equal(independentTasks(...tasks()),true);
});
test('one initiating record can describe independently requested task instances',async()=>{
 const pointer=frozenEvidence(db,root+'/sessions','Two independent release tasks: publish 1.2.3, and separately publish 2.0.0.',{session:'one',cwd:root+'/repo',role:'user'});
 await fragment('one',{pointer,goal:'Publish 1.2.3',text:'Publish 1.2.3.'});await fragment('two',{pointer,goal:'Publish 2.0.0',text:'Publish 2.0.0.'});
 const separate=async input=>input.task==='reconstruct_task'?(calls.push(input),JSON.stringify(decision(input,(f,current)=>f.process.goal===current.process.goal))):ask(input);
 await learnSummaryWorkflows(1,'fixture/model',separate,controller.signal);assert.equal(tasks().length,2);assert.equal((await readFactory(undefined,controller.signal)).proposals.length,1);
});
test('assembled task matching retains distinct stage and fact identifiers across chunks',async()=>{
 for(const goal of ['Release 1.2.3','Release 1.2.4'])for(const part of ['start','finish'])await fragment(goal+'-'+part,{goal,text:part+' '+goal});
 const separate=async input=>input.task==='reconstruct_task'?(calls.push(input),JSON.stringify(decision(input,(f,current)=>f.process.goal===current.process.goal))):ask(input);
 await learnSummaryWorkflows(1,'fixture/model',separate,controller.signal);assert.equal(tasks().length,2);
 const comparison=calls.find(c=>c.task==='compare_workflow_identity');for(const input of [comparison.left,comparison.right]){assert.equal(input.stages.length,2);assert.equal(new Set(input.stages.map(s=>s.id)).size,2);assert.ok(input.facts.every(f=>!f.stage||input.stages.some(s=>s.id===f.stage)));}
 assert.equal((await readFactory(undefined,controller.signal)).proposals.length,1);
});
test('separately requested work on the same artifact is not forced into one task',async()=>{
 await fragment('release',{goal:'Publish 1.2.3',text:'Publish 1.2.3.'});await fragment('audit',{goal:'Independently audit published 1.2.3',text:'The release is finished. Now independently audit its security; do not publish another release.'});
 await reconstruct(async input=>JSON.stringify(decision(input,(f,current)=>f.process.key===current.process.key)));assert.equal(tasks().length,2);assert.equal(independentTasks(...tasks()),true);
});
test('appended task fragments revise the same task and leave earlier source-backed revisions readable',async()=>{
 await fragment('first');await fragment('second');await reconstruct();const old=tasks()[0],before=await readLearningParent(old,controller.signal);
 await fragment('third');await reconstruct(ask,2);const current=tasks()[0];assert.equal(current.episode,old.episode);assert.equal(current.revision,2);
 assert.deepEqual(await readLearningParent(old,controller.signal),before);assert.equal((await readLearningParent(current,controller.signal)).input.stages.length,3);assert.equal(independentTasks(old,current),false);
});
test('assembly preserves the model-supported historical order rather than putting the new fragment first',async()=>{
 await fragment('first',{text:'Start release 1.2.3.'});await reconstruct();await fragment('last',{text:'Finish release 1.2.3.'});
 await reconstruct(async input=>JSON.stringify({...decision(input),members:input.fragments.map(f=>f.id).reverse()}),2);
 const input=(await readLearningParent(tasks()[0],controller.signal)).input;
 assert.deepEqual(input.facts.filter(f=>f.stage).map(f=>f.description),['Start release 1.2.3.','Finish release 1.2.3.']);
});
test('uncertain continuity is retained, not counted as a task or retried without new evidence',async()=>{
 await fragment('unclear');const uncertain=async input=>{calls.push(input);return JSON.stringify({status:'uncertain',members:[],reason:'Cannot establish task identity',coverage:{triggerRefs:[],outcomeRefs:[],gaps:['Need a task boundary']}});};
 await reconstruct(uncertain);assert.equal(tasks().length,0);assert.equal(pendingWorkflows(),false);await reconstruct(uncertain);assert.equal(calls.length,1);
 await fragment('clarification');await reconstruct(ask,2);assert.equal(tasks().length,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM episode_memberships').get().n,2);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM episode_reconstructions WHERE json_extract(output_json,'$.status')='uncertain'").get().n,1);
});
test('malformed output is retained and cannot automatically replay within the same owner',async()=>{
 await fragment('first');let count=0;await reconstruct(async()=>{count++;return '{broken';});
 const failed=db.prepare('SELECT * FROM episode_reconstructions').get();assert.equal(failed.status,'failed');assert.equal(failed.raw_output,'{broken');assert.ok(failed.error);assert.equal(tasks().length,0);
 await reconstruct(async()=>{count++;return '{}';});assert.equal(count,1);
 await reconstruct(async()=>{count++;return '{}';},2);assert.equal(count,1,'a different owner is not permission to replay a failure');
 require('../dist/sync/preparation-errors').retryPreparationErrors();await reconstruct(ask,2);assert.equal(tasks().length,1);assert.equal(db.prepare("SELECT COUNT(*) n FROM episode_reconstructions WHERE status='failed'").get().n,1);
});
for(const change of ['uncited','unselected','cancel'])test(`${change} changes during reconstruction prevent admission and retain the paid response`,async()=>{
 const a=await fragment('first',{uncited:true});await fragment('other',{session:'other',goal:'Release 9.9.9'});
 const operation=reconstruct(async input=>{
  const output=JSON.stringify(decision(input,f=>f.id==='F0'));
  if(change==='uncited')db.prepare('UPDATE agent_entries SET active=0 WHERE entry_id=? AND session_id=?').run(a.background[0].entry_id,a.background[0].session_id);
  if(change==='unselected')db.prepare("UPDATE agent_sessions SET included=0 WHERE id='other'").run();
  if(change==='cancel')controller.abort();
  return output;
 });
 if(change==='cancel')await assert.rejects(operation);else await operation;
 assert.equal(db.prepare("SELECT COUNT(*) n FROM episode_memberships WHERE fragment_key='first'").get().n,0,'the changed task is never admitted');
 assert.equal(tasks().length,change==='uncited'?1:0,'only independently valid originals may still produce a task');const row=db.prepare('SELECT * FROM episode_reconstructions').get();assert.equal(row.status,change==='cancel'?'cancelled':'failed');assert.ok(row.raw_output);assert.ok(row.error);
});
test('originals omitted from the model excerpt still require fresh permission checks',async()=>{
 const source=await fragment('first',{uncited:20});
 await reconstruct(async input=>{assert.equal(input.fragments[0].records.length,12);assert.equal(input.fragments[0].omittedRecords,9);const hidden=source.background.at(-1);db.prepare('UPDATE agent_entries SET active=0 WHERE entry_id=? AND session_id=?').run(hidden.entry_id,hidden.session_id);return JSON.stringify(decision(input));});
 assert.equal(tasks().length,0);assert.equal(db.prepare('SELECT status FROM episode_reconstructions').get().status,'failed');
});
test('saved reconstruction reads check permissions without reopening original records',async()=>{
 const source=await fragment('first',{uncited:true});await fragment('second',{session:'other'});await reconstruct(async input=>JSON.stringify(decision(input,f=>f.id==='F0')));
 const adapter=require('../dist/evidence-adapter'),original=adapter.readWorkflowOriginals;let batches=0;
 adapter.readWorkflowOriginals=async()=>{batches++;assert.fail('Saved tasks must not reopen originals');};
 try{
  assert.equal((await readLearningParents(tasks(),controller.signal)).length,2);assert.equal(batches,0);
  await readLearningParents(tasks(),controller.signal);assert.equal(batches,0);
  db.prepare('UPDATE agent_entries SET active=0 WHERE entry_id=? AND session_id=?').run(source.background[0].entry_id,source.background[0].session_id);
  await assert.rejects(readLearningParents(tasks(),controller.signal));assert.equal(batches,0);
 }finally{adapter.readWorkflowOriginals=original;}
});
test('a task revision binds its saved prompt rather than requiring the newest prompt text',async()=>{
 await fragment('first');await reconstruct();const row=db.prepare('SELECT * FROM episode_reconstructions').get(),deps=JSON.parse(row.source_dependencies_json);
 const {digest}=require('../dist/sync/normalize'),{learningInputKey}=require('../dist/factory/process-store');deps.prompt+='\nEarlier compatible prompt wording.';
 db.prepare('UPDATE episode_reconstructions SET source_dependencies_json=?,recipe_version=?,input_key=? WHERE id=?').run(JSON.stringify(deps),digest(deps.prompt),learningInputKey(deps,calls[0],row.model),row.id);
 await readLearningParent(tasks()[0],controller.signal);
 db.prepare("UPDATE episode_reconstructions SET recipe_version='wrong' WHERE id=?").run(row.id);await readLearningParent(tasks()[0],controller.signal);
});
test('a completed assembly still checks current permission for uncited sources',async()=>{
 const source=await fragment('first',{uncited:true});await reconstruct();const task=tasks()[0];await readLearningParent(task,controller.signal);
 db.prepare('UPDATE agent_entries SET active=0 WHERE entry_id=? AND session_id=?').run(source.background[0].entry_id,source.background[0].session_id);
 await assert.rejects(readLearningParent(task,controller.signal));
});
test('reconstruction does not cross repository or folder identities',async()=>{
 fs.mkdirSync(root+'/other');await fragment('first');await fragment('second',{session:'other',cwd:root+'/other'});await reconstruct();assert.equal(tasks().length,2);assert.ok(calls.every(c=>c.fragments.length===1));
});
test('a task belongs to the repository that its parts name, and parts in different places do not join',async()=>{
 const gitRepo=name=>{const dir=root+'/'+name;fs.mkdirSync(dir+'/.git/objects',{recursive:true});fs.writeFileSync(dir+'/.git/HEAD','ref: refs/heads/main\n');return fs.realpathSync(dir);};
 const product=gitRepo('product'),library=gitRepo('library'),repositories=[library,product];
 // Like fragment(), with the model's answer about the repository. Each part is from a session that started in root/repo.
 let clock=1;
 const part=async(label,repository,text='Continue the release of 1.2.3.')=>{
  const primary=frozenEvidence(db,root+'/sessions',text,{session:'one',cwd:root+'/repo',role:'user',timestamp:`2020-01-02T00:00:0${clock++}.000Z`}),records=await readWorkflowOriginals([primary],controller.signal);
  const process={summary:'Release 1.2.3',fragments:[{key:label,goal:'Release 1.2.3',context:'The requested release',state:'partial',refs:['S1'],coverage:{triggerRefs:[],outcomeRefs:[],gaps:['Partial task history']},
   stages:[{key:'work',action:text,normalizedAction:'Perform release work',role:'main',condition:null,claims:[{description:text,basis:'requested',refs:['S1']}],refs:['S1'],tools:[],skills:[]}],dependencies:[],decisions:[],exceptions:[],questions:[],matching:{goal:'Publish a release',context:'A release is requested'}}],limitations:[],
   ...(repository===undefined?{}:{repository})};
  return saveSummaryProcess(label,'fixture/model',{table:'background_runs',id:1},JSON.stringify({session:'one',workspace:root+'/repo',evidence:[primary],background:[]}),process,records.map(r=>r.ref),records.map(r=>r.role),new Set(),{repositories});
 };
 const place=label=>JSON.parse(db.prepare("SELECT source_dependencies_json d FROM process_extractions WHERE json_extract(source_dependencies_json,'$.leaf')=?").get(label).d).location;
 for(const [label,repository,text] of [['first','R2'],['second','R2','Continue by verifying the published 1.2.3.'],['elsewhere','R1'],['unsaid',null],['also-unsaid',null,'Continue with the notes of 1.2.3.']])assert.equal(await part(label,repository,text),true,label);
 // With repositories to choose from, a result without the answer is not accepted.
 assert.equal(await part('silent'),false);assert.match(db.prepare("SELECT output_json o FROM process_extractions WHERE status='failed'").get().o,/Missing process repository: give null or one supplied repository id/);
 assert.deepEqual(['first','second','elsewhere','unsaid','also-unsaid'].map(label=>[place(label).kind,place(label).path]),
  [['repository',product],['repository',product],['repository',library],['folder',root+'/repo'],['folder',root+'/repo']]);
 // The hint for the next chunk of this session: the repository of the latest earlier chunk, when it is a repository.
 const {previousRepository}=require('../dist/factory/learning-store'),times=label=>JSON.parse(db.prepare("SELECT source_dependencies_json d FROM process_extractions WHERE status='completed' AND json_extract(source_dependencies_json,'$.leaf')=?").get(label).d).input.evidence[0].timestamp;
 assert.equal(previousRepository('one',times('first')),undefined);assert.equal(previousRepository('one',times('second')),product);assert.equal(previousRepository('one',times('unsaid')),library);
 assert.equal(previousRepository('one',times('also-unsaid')),library,'a chunk without an answer is passed over');assert.equal(previousRepository('another',times('unsaid')),undefined);
 await reconstruct();
 // Three tasks: the two parts in product, the part in library, and the two parts that stay with the session's folder.
 const sizes=tasks().map(task=>db.prepare('SELECT COUNT(*) n FROM episode_memberships WHERE episode_id=?').get(task.episode).n).sort();assert.deepEqual(sizes,[1,2,2]);
 const places=[];for(const task of tasks())places.push((await readLearningParent(task,controller.signal)).location.path);
 assert.deepEqual(places.sort(),[library,product,root+'/repo'].sort());
 // Each reconstruction call had only parts of one place.
 for(const call of calls.filter(c=>c.task==='reconstruct_task'))assert.ok(call.fragments.length<=2);
});
test('a named repository whose folder is no longer a repository does not move the work',async()=>{
 const gone=root+'/gone';fs.mkdirSync(gone);
 const primary=frozenEvidence(db,root+'/sessions','Release 1.2.3.',{session:'one',cwd:root+'/repo',role:'user'}),records=await readWorkflowOriginals([primary],controller.signal);
 const process={summary:'Release 1.2.3',fragments:[{key:'only',goal:'Release 1.2.3',context:'The requested release',state:'partial',refs:['S1'],coverage:{triggerRefs:[],outcomeRefs:[],gaps:['Partial task history']},
  stages:[{key:'work',action:'Release',normalizedAction:'Perform release work',role:'main',condition:null,claims:[{description:'Release requested',basis:'requested',refs:['S1']}],refs:['S1'],tools:[],skills:[]}],dependencies:[],decisions:[],exceptions:[],questions:[],matching:{goal:'Publish a release',context:'A release is requested'}}],limitations:[],repository:'R1'};
 assert.equal(saveSummaryProcess('only','fixture/model',{table:'background_runs',id:1},JSON.stringify({session:'one',workspace:root+'/repo',evidence:[primary],background:[]}),process,records.map(r=>r.ref),records.map(r=>r.role),new Set(),{repositories:[gone]}),true);
 const saved=db.prepare("SELECT source_dependencies_json d,output_json o FROM process_extractions").get();
 assert.deepEqual([JSON.parse(saved.d).location.kind,JSON.parse(saved.d).location.path],['folder',root+'/repo']);assert.equal(JSON.parse(saved.o).repository,gone);
 // An answer that is not one of the supplied repositories fails the result; it is not saved as a completed process.
 assert.equal(saveSummaryProcess('bad','fixture/model',{table:'background_runs',id:1},JSON.stringify({session:'one',workspace:root+'/repo',evidence:[primary],background:[]}),{...process,repository:'R2'},records.map(r=>r.ref),records.map(r=>r.role),new Set(),{repositories:[gone]}),false);
});
test('fragments from sessions outside the activity window are skipped as context without recording errors',async()=>{
 await fragment('old',{session:'old'});await fragment('new',{session:'new'});
 db.prepare("INSERT OR REPLACE INTO sync_settings(key,value) VALUES ('activity_days','7')").run();
 db.prepare("UPDATE agent_sessions SET last_message_at=? WHERE id='new'").run(new Date().toISOString());
 db.prepare("UPDATE agent_sessions SET last_message_at='2020-01-01T00:00:00.000Z' WHERE id='old'").run();
 await reconstruct();
 const forNew=calls.filter(c=>c.fragments.some(f=>f.process.key==='new'));assert.ok(forNew.length);assert.ok(forNew.every(c=>c.fragments.length===1));
 assert.equal(db.prepare("SELECT COUNT(*) n FROM preparation_errors WHERE scope='reconstruction-context'").get().n,0);
});
test('new continuity evidence can join earlier task identities without deleting their revisions',async()=>{
 await fragment('first',{session:'a'});await fragment('second',{session:'b'});
 await reconstruct(async input=>JSON.stringify(decision(input,f=>f.id==='F0')));const old=tasks();assert.equal(old.length,2);
 await fragment('link',{session:'c',text:'These are continuations of the same 1.2.3 release.'});await reconstruct(ask,2);
 assert.equal(tasks().length,1);assert.equal(tasks()[0].episode,old[0].episode);assert.equal(independentTasks(old[0],old[1]),false);
 await readLearningParent(old[0],controller.signal);await readLearningParent(old[1],controller.signal);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM episode_memberships WHERE episode_id=?').get(tasks()[0].episode).n,3);
});
test('a partial selection cannot silently split an existing reconstructed task',async()=>{
 await fragment('first');await fragment('second');await reconstruct();const before=tasks();await fragment('third');
 await reconstruct(async input=>JSON.stringify({...decision(input),members:['F0','F1']}),2);assert.match(db.prepare("SELECT error FROM episode_reconstructions WHERE status='failed'").get().error,/split an existing task/);assert.deepEqual(tasks(),before);
});
test('the reconstruction request lists fragments that already form a saved task',async()=>{
 await fragment('first');await fragment('second');await reconstruct();await fragment('third');
 let seen;await reconstruct(async input=>{seen=input;return JSON.stringify(decision(input));},2);
 assert.deepEqual(seen.existing_tasks,[['F1','F2']]);assert.equal(seen.fragments.length,3);
});
test('a fragment that already belongs to a current saved task is not reconstructed again',async()=>{
 await fragment('first');await fragment('second');await reconstruct();const before=tasks();assert.equal(before.length,1);
 db.prepare("UPDATE work_episodes SET learning_status='pending' WHERE assembly='fragment'").run();
 const n=calls.length;await reconstruct(ask,2);assert.equal(calls.length,n,'no model call');
 assert.equal(db.prepare("SELECT COUNT(*) n FROM episode_reconstructions WHERE status='failed'").get().n,0);
 assert.deepEqual(tasks(),before);assert.equal(db.prepare("SELECT COUNT(*) n FROM work_episodes WHERE assembly='fragment' AND learning_status='pending'").get().n,0);
});
test('migration does not replay completed legacy fragments or rewrite old extraction receipts',async()=>{
 await fragment('legacy');db.prepare("UPDATE work_episodes SET learning_status='completed'").run();const before=db.prepare('SELECT * FROM process_extractions').all();initProcessSchema(db);initProcessSchema(db);await reconstruct();
 assert.equal(calls.length,0);assert.deepEqual(db.prepare('SELECT * FROM process_extractions').all(),before);assert.equal(db.pragma('foreign_key_check').length,0);
});
test('consolidation drafts stay hidden; saved activation retains old-ID aliases and current source permissions',async()=>{
 await fragment('one',{goal:'Release 1.2.3'});await fragment('two',{goal:'Release 1.2.4',session:'other'});
 const separate=async input=>input.task==='reconstruct_task'?JSON.stringify(decision(input,(f,current)=>f.process.goal===current.process.goal)):ask(input);
 await learnSummaryWorkflows(1,'fixture/model',separate,controller.signal);
 const {readProposal,discoveryFromProposal}=require('../dist/factory/discovery'),{digest}=require('../dist/sync/normalize');
 const consolidationBatchId=b=>digest(JSON.stringify([b.source_json,b.model,b.request,b.created_at,b.run_id])),consolidatedWorkflowId=(b,i,p)=>digest(JSON.stringify([b.id,i,p,b.output_json]));
 const original=(await readFactory(undefined,controller.signal)).proposals[0],parents=tasks(),loaded=await readLearningParents(parents,controller.signal);
 const source={format:'workflow-consolidation-v1',proposals:[{id:original.id,revision:discoveryFromProposal(original).revision,tasks:parents}],tasks:parents.map((p,i)=>({...p,identity:loaded[i].identity}))};
 const batch={run_id:1,model:'fixture/model',source_json:JSON.stringify(source),request:'Consolidate the current workflows.',created_at:new Date().toISOString(),output_json:JSON.stringify({groups:[{members:[original.id],workflow:original.decision.assessment.workflow,reason:'Same procedure, retaining the original source evidence'}]})};batch.id=consolidationBatchId(batch);
 db.prepare("INSERT INTO workflow_consolidation_batches(id,run_id,model,status,source_json,output_json,request,created_at) VALUES (?,?,?,'running',?,?,?,?)").run(batch.id,1,batch.model,batch.source_json,batch.output_json,batch.request,batch.created_at);
 const parentJson=JSON.stringify(parents),id=consolidatedWorkflowId(batch,0,parentJson);
 db.prepare("INSERT INTO workflow_discoveries(id,origin,model,created_at) VALUES (?,'requested',?,?)").run(id,batch.model,batch.created_at);
 db.prepare('INSERT INTO workflow_consolidations VALUES (?,?,?,?)').run(id,batch.id,0,parentJson);
 assert.deepEqual((await readFactory(undefined,controller.signal)).proposals.map(p=>p.id),[original.id]);
 require('../dist/factory/display-store').saveMissingWorkflowDisplays([id]);const draft=await readProposal(id,controller.signal);assert.equal(draft.task.exampleCount,2);assert.deepEqual(draft.aliases,[original.id]);
 db.transaction(()=>{db.prepare("UPDATE workflow_consolidation_batches SET status='completed' WHERE id=?").run(batch.id);db.prepare('INSERT INTO workflow_consolidation_members VALUES (?,?)').run(original.id,id);})();
 assert.deepEqual((await readFactory(undefined,controller.signal)).proposals.map(p=>p.id),[id]);assert.equal(discoveryFromProposal(await readProposal(original.id,controller.signal)).revision,source.proposals[0].revision);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,2);assert.equal(db.pragma('foreign_key_check').length,0);
 const nextSource={...source,proposals:[{id,revision:discoveryFromProposal(draft).revision,tasks:parents}]},next={...batch,source_json:JSON.stringify(nextSource),output_json:JSON.stringify({groups:[{members:[id],workflow:draft.task.workflow,reason:'Retain the earlier consolidation and its original aliases'}]})};next.id=consolidationBatchId(next);const nextId=consolidatedWorkflowId(next,0,parentJson);
 db.prepare("INSERT INTO workflow_consolidation_batches(id,run_id,model,status,source_json,output_json,request,created_at) VALUES (?,?,?,'completed',?,?,?,?)").run(next.id,1,next.model,next.source_json,next.output_json,next.request,next.created_at);db.prepare("INSERT INTO workflow_discoveries(id,origin,model,created_at) VALUES (?,'requested',?,?)").run(nextId,next.model,next.created_at);db.prepare('INSERT INTO workflow_consolidations VALUES (?,?,?,?)').run(nextId,next.id,0,parentJson);db.prepare('INSERT INTO workflow_consolidation_members VALUES (?,?)').run(id,nextId);
 require('../dist/factory/display-store').saveMissingWorkflowDisplays([nextId]);const replacement=await readProposal(nextId,controller.signal);assert.deepEqual(replacement.aliases,[id,original.id]);assert.deepEqual((await readFactory(undefined,controller.signal)).proposals.map(p=>p.id),[nextId]);assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,3);
 db.prepare("UPDATE agent_sessions SET included=0 WHERE id='other'").run();await assert.rejects(readProposal(id,controller.signal));await assert.rejects(readProposal(nextId,controller.signal));assert.equal((await readFactory(undefined,controller.signal)).proposals.length,1);
});
test('consolidation must cover every workflow exactly once and cannot invent source IDs',()=>{
 const {CONSOLIDATION_PROMPT,consolidatedWorkflows}=require('../dist/workflow-learning');assert.match(CONSOLIDATION_PROMPT,/not execution/);
 const good={groups:[{members:['A','B'],workflow:{purpose:'Publish the requested release',method:['Check, publish and verify the release'],appliesWhen:'A release is requested'},reason:'Same method and endpoint'}]};assert.equal(consolidatedWorkflows(JSON.stringify(good),['A','B']).length,1);
 for(const change of [v=>v.groups[0].members.pop(),v=>v.groups[0].members.push('C'),v=>v.groups.push(v.groups[0]),v=>v.groups[0].workflow.method=[],v=>v.groups[0].extra=true]){const bad=structuredClone(good);change(bad);assert.throws(()=>consolidatedWorkflows(JSON.stringify(bad),['A','B']));}
});
test('an explicit partition review can split a mistaken task while retaining its earlier receipts',async()=>{
 await fragment('cleanup',{goal:'Remove comments'});await fragment('discussion',{goal:'Explain a proposed check'});await reconstruct();const old=tasks()[0],before=await readLearningParent(old,controller.signal);
 await fragment('clarification',{goal:'Explain a proposed check'});
 const {readProcessParents,learningInputKey}=require('../dist/factory/process-store'),{TASK_REVIEW_PROMPT,reviewTaskReconstruction,reconstructionEvidence}=require('../dist/workflow-learning'),{digest}=require('../dist/sync/normalize');
 const reviewReconstructionPayload=(loaded,visible,context)=>({task:'review_task_reconstruction',stage:'task_reconstruction_review',fragments:loaded.slice(0,visible).map((v,i)=>({id:`F${i}`,process:v.fragment,...reconstructionEvidence(v.fragment,v.records,1000)})),context});
 const raw=db.prepare("SELECT l.extraction_id extraction,l.fragment_key fragment FROM episode_extractions l JOIN work_episodes e ON e.id=l.episode_id WHERE e.assembly='fragment' ORDER BY e.rowid").all(),parents=[raw[2],raw[0],raw[1]],loaded=await readProcessParents(parents,controller.signal);
 const prior=db.prepare('SELECT id,source_dependencies_json,raw_output,output_json FROM episode_reconstructions').get(),priorValue={source_dependencies_json:prior.source_dependencies_json,raw_output:prior.raw_output,output_json:prior.output_json};
 const deps={format:'task-reconstruction-review-v1',projection:'task-excerpts-v2',prompt:TASK_REVIEW_PROMPT,parents,identities:loaded.map(v=>v.identity),location:loaded[0].location.key,visible:3,context:{previousGroup:['F1','F2']},reviewedReceipts:[{id:prior.id,fingerprint:digest(JSON.stringify(priorValue))}]};
 const input=reviewReconstructionPayload(loaded,3,deps.context),output={tasks:[{...decision({fragments:input.fragments}),members:['F1'],reason:'Cleanup is one task'},{...decision({fragments:input.fragments}),members:['F2','F0'],reason:'Discussion is a separate task'}]};
 assert.equal(reviewTaskReconstruction(JSON.stringify(output),input.fragments).length,2);
 for(const change of [v=>v.tasks[1].members.push('F1'),v=>v.tasks[1].members=['F0'],v=>v.tasks[0].coverage.outcomeRefs=[input.fragments[0].records[0].ref]]){const bad=structuredClone(output);change(bad);assert.throws(()=>reviewTaskReconstruction(JSON.stringify(bad),input.fragments));}
 const id=digest('review'),second=digest('discussion');
 db.prepare("INSERT INTO episode_reconstructions(id,input_key,recipe_version,model,current_extraction,current_fragment,run_id,status,source_dependencies_json,raw_output,output_json,created_at) VALUES (?,?,?,?,?,?,2,'completed',?,?,?,?)").run(id,learningInputKey(deps,input,'fixture/model'),digest(TASK_REVIEW_PROMPT),'fixture/model',parents[0].extraction,parents[0].fragment,JSON.stringify(deps),JSON.stringify(output),JSON.stringify(output),new Date().toISOString());
 db.prepare("UPDATE work_episodes SET revision=2 WHERE id=?").run(old.episode);db.prepare("INSERT INTO work_episodes(id,revision,state,description_json,assembly,learning_status) VALUES (?,1,'partial',?,'reconciled','pending')").run(second,JSON.stringify(output.tasks[1]));
 for(const [i,episode,revision]of [[0,old.episode,2],[1,second,1]]){db.prepare('INSERT INTO episode_revisions(episode_id,revision,reconstruction_id,assembly_index) VALUES (?,?,?,?)').run(episode,revision,id,i);for(const member of output.tasks[i].members){const p=parents[Number(member.slice(1))];db.prepare('INSERT OR REPLACE INTO episode_memberships VALUES (?,?,?)').run(p.extraction,p.fragment,episode);db.prepare('INSERT OR IGNORE INTO episode_extractions VALUES (?,?,?)').run(episode,p.extraction,p.fragment);}}
 const current=await readLearningParent({episode:old.episode,revision:2},controller.signal),discussion=await readLearningParent({episode:second,revision:1},controller.signal);
 assert.equal(current.input.stages.length,1);assert.equal(discussion.input.stages.length,2);assert.equal(independentTasks({episode:old.episode,revision:2},{episode:second,revision:1}),true);assert.equal(independentTasks(old,{episode:second,revision:1}),false);
 const historical=await readLearningParent(old,controller.signal);assert.deepEqual(historical.input,before.input);assert.notEqual(historical.identity,before.identity);assert.equal(db.prepare('SELECT output_json FROM episode_reconstructions WHERE id=?').get(prior.id).output_json,prior.output_json);
 db.prepare("UPDATE work_episodes SET learning_status='completed' WHERE assembly='fragment'").run();await fragment('continuation',{goal:'Remove comments'});let considered;
 await reconstructPendingTasks(2,'fixture/model',async value=>{considered=value.fragments.length;return JSON.stringify({status:'uncertain',members:[],reason:'More evidence needed',coverage:{triggerRefs:[],outcomeRefs:[],gaps:['Task not finished']}})},controller.signal);assert.equal(considered,4,'Current groups must not reuse historical membership links');
 const removed=parents[0];db.prepare('UPDATE process_extractions SET status=\'failed\' WHERE id=?').run(removed.extraction);await assert.rejects(readLearningParent({episode:old.episode,revision:2},controller.signal));
});
test('public task contract rejects unknown members, duplicate members and boundary refs from unselected fragments',async()=>{
 await fragment('first');await fragment('second',{session:'other'});
 await reconstruct(async input=>{
  const valid=decision(input,f=>f.id==='F0');assert.deepEqual(reconstructTask(JSON.stringify(valid),input.fragments),valid);
  for(const change of [v=>v.members.push('F99'),v=>v.members.push('F0'),v=>v.coverage.triggerRefs=[input.fragments[1].records[0].ref],v=>v.extra=true,v=>{v.status='uncertain';v.members=[];v.coverage.gaps=[];}]){const bad=structuredClone(valid);change(bad);assert.throws(()=>reconstructTask(JSON.stringify(bad),input.fragments));}
  return JSON.stringify(decision(input));
 });
});
test('candidates carry two short excerpts; a member may cite its own step-data refs, a non-member may not',async()=>{
 await fragment('first',{uncited:20});await fragment('second',{session:'other',uncited:20});
 let seen;await reconstruct(async input=>{seen=structuredClone(input);return JSON.stringify(decision(input));});
 assert.ok(seen&&seen.fragments.length>=2,'a candidate was offered');
 assert.equal(seen.fragments[0].records.length,12,'the new fragment keeps its excerpts');
 assert.ok(seen.fragments.slice(1).every(f=>f.records.length<=2&&f.records.every(r=>r.text.length<=430)),'candidates carry at most 2 short excerpts');
 // Strip the candidate's excerpts so its step data is the only place the ref appears.
 const stripped=structuredClone(seen.fragments);stripped[1].records=[];const memberRef=stripped[1].process.refs[0];
 const joined={...decision(seen),coverage:{triggerRefs:[memberRef],outcomeRefs:[],gaps:['Partial task history']}};
 assert.deepEqual(reconstructTask(JSON.stringify(joined),stripped).coverage.triggerRefs,[memberRef],'a member\'s step-data ref is accepted');
 const alone={...decision(seen,f=>f.id==='F0'),coverage:{triggerRefs:[memberRef],outcomeRefs:[],gaps:['Partial task history']}};
 assert.throws(()=>reconstructTask(JSON.stringify(alone),stripped),/cites another task/,'a non-member ref is still rejected');
});
