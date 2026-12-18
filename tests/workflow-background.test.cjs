require('./fixtures/fake-memory.cjs');
const {test,beforeEach,afterEach}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {getDb,closeDb}=require('../dist/db/schema');
const {scanSessions}=require('../dist/sync/collector');
const store=require('../dist/sync/store');
const {generateReply}=require('../dist/sync/manager');
const {warmSummaryCache,prepareWorkflowEnrichment}=require('../dist/sync/summary-preparation');
const {retryPreparationErrors}=require('../dist/sync/preparation-errors');
const retryWarm=()=>{retryPreparationErrors();return warmSummaryCache(controller.signal);};
const {createAutoIndexer,setAutoSummary,stopBackgroundIndexing}=require('../dist/sync/background');
const {readFactory}=require('../dist/factory/service');
const {pendingWorkflows}=require('../dist/factory/learning-store');
const {examples}=require('./fixtures/workflow-identity-cases.cjs');
let root,controlFile,log,prior,controller;
const fixture=()=>({summary:'Parser repair process',fragments:[examples()[0].left.fragment],limitations:[]});
const controls=value=>fs.writeFileSync(controlFile,JSON.stringify({workflowProcess:fixture(),...value}));
const calls=()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').split('\n').slice(0,-1).filter(Boolean).map(JSON.parse):[];
const warm=()=>warmSummaryCache(controller.signal);
const factory=()=>readFactory(undefined,new AbortController().signal);
beforeEach(()=>{
 closeDb();prior={...process.env};root=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-background-'));fs.mkdirSync(root+'/sessions');
 const fake=root+'/pi';fs.copyFileSync(path.join(__dirname,'fixtures/fake-pi.cjs'),fake);fs.chmodSync(fake,0o700);controlFile=root+'/control.json';log=root+'/calls.jsonl';
 Object.assign(process.env,{DRAKEN_DATA_DIR:root+'/state',DRAKEN_PI_SESSIONS_DIR:root+'/sessions',DRAKEN_PI_BIN:fake,DRAKEN_FAKE_CONTROL:controlFile,DRAKEN_TEST_CALL_LOG:log,DRAKEN_PI_SUMMARY_MODEL:'openai/gpt-6-luna',DRAKEN_PI_FINAL_MODEL:'openai/gpt-6-astra'});
 delete process.env.DRAKEN_PI_MAX_INVOCATIONS;delete process.env.DRAKEN_PI_TIMEOUT_MS;
 getDb().prepare("INSERT INTO sync_settings VALUES('activity_days','null')").run();controller=new AbortController();controls({});
});
afterEach(async()=>{controller.abort();await stopBackgroundIndexing();closeDb();for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);fs.rmSync(root,{recursive:true,force:true});});
function history(count=2,locations=[],skillCall=false){
 fs.mkdirSync(root+'/work',{recursive:true});
 // skillCall: the session really calls the parser-debugging skill (pi's skill-call message), so steps may keep it as a skill.
 const records=[...(skillCall?[{ref:'K',role:'user',text:'<skill name="parser-debugging" location="/skills/parser-debugging/SKILL.md">\nDebug parsers step by step.\n</skill>'}]:[]),...examples()[0].left.records,{ref:'X',role:'toolResult',text:'Uncited context'}];
 for(let s=0;s<count;s++){
  const session='job-'+s,rows=[{type:'session',version:3,id:session,cwd:locations[s]||root+'/work',timestamp:'2026-01-01T00:00:00.000Z'}];
  records.forEach((r,i)=>rows.push({type:'message',id:session+'-'+i,parentId:i?session+'-'+(i-1):null,timestamp:new Date(Date.UTC(2026,0,1,s,i)).toISOString(),message:{role:r.role,content:r.text+' Instance '+session}}));
  fs.writeFileSync(root+'/sessions/'+session+'.jsonl',rows.map(JSON.stringify).join('\n')+'\n');
 }
}
async function waitFor(predicate){for(let i=0;i<500;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}assert.fail('Timed out waiting for background work');}
function noSync(){for(const table of ['syncs','sync_runs','sync_items','sync_coverage','sync_messages'])assert.equal(getDb().prepare(`SELECT COUNT(*) n FROM ${table}`).get().n,0,table);}
for(const failure of ['validation','provider'])test(`a reconstruction ${failure} failure stays failed while independent bug-fix tasks reach a saved Ready workflow`,async()=>{
 history(3);await scanSessions();controls(failure==='provider'?{failTaskCalls:{reconstruct_task:[1]}}:{taskOutputs:{reconstruct_task:{1:'invalid task reconstruction'}}});await warm();
 const db=getDb(),failed=db.prepare("SELECT * FROM episode_reconstructions WHERE status='failed'").get();assert.equal(failed.raw_output,failure==='provider'?null:'invalid task reconstruction');
 assert.equal(db.prepare("SELECT COUNT(*) n FROM episode_reconstructions WHERE status='completed'").get().n,2);
 assert.equal(db.prepare('SELECT learning_status FROM work_episodes WHERE id=(SELECT entity_id FROM preparation_errors WHERE scope=?)').get('reconstruction').learning_status,'pending');
 let page=await factory();assert.equal(page.learning,'enabled');assert.equal(page.preparationErrors,1);assert.equal(page.proposals.length,1);assert.equal(page.proposals[0].enrichment.status,'ready');assert.match(page.proposals[0].decision.assessment.workflow.purpose,/parser defect/i);
 const run=db.prepare('SELECT * FROM background_runs').get();assert.equal(run.status,'completed');assert.equal(run.invocations,calls().length);assert.equal(pendingWorkflows(),false);
 const count=calls().length;await warm();assert.equal(calls().length,count);
 controls({});history(4);await scanSessions();await warm();assert.equal(calls().filter(c=>c.task==='reconstruct_task').length,4,'new history does not replay the failed task');
 assert.deepEqual(db.prepare('SELECT * FROM episode_reconstructions WHERE id=?').get(failed.id),failed);page=await factory();assert.ok(page.proposals.some(p=>p.enrichment.status==='ready'));assert.equal(page.preparationErrors,1);
});
for(const failure of ['validation','provider'])test(`a summary ${failure} failure retains returned responses and does not prevent other sessions reaching Ready`,async()=>{
 history(3);await scanSessions();controls(failure==='provider'?{failTaskCalls:{summarize:[1]}}:{taskOutputs:{summarize:{1:'invalid first summary',2:'invalid corrected summary'}}});await warm();
 const db=getDb(),error=db.prepare("SELECT * FROM preparation_errors WHERE scope='summary-node'").get();assert.deepEqual(JSON.parse(error.details_json).responses,failure==='provider'?[]:['invalid first summary','invalid corrected summary']);
 const failedSession=JSON.parse(error.details_json).session;assert.doesNotMatch(error.details_json,/Instance job/);const before=calls().filter(c=>c.task==='summarize'&&c.input?.session===failedSession).length;assert.equal(before,failure==='provider'?1:2);
 assert.equal((await factory()).proposals[0].enrichment.status,'ready');const run=db.prepare('SELECT * FROM background_runs').get();assert.equal(run.status,'completed');assert.equal(run.stage,'Completed with errors');assert.equal(run.cache_receipt_json,'[]');assert.ok(run.processed_entries<run.total_entries);assert.equal(run.invocations,calls().length);
 const count=calls().length;await warm();assert.equal(calls().length,count);
 controls({});history(4);await scanSessions();await warm();assert.equal(calls().filter(c=>c.task==='summarize'&&c.input?.session===failedSession).length,before);assert.equal(db.prepare("SELECT COUNT(*) n FROM preparation_errors WHERE scope='summary-node'").get().n,1);
});
for(const failure of ['provider','validation'])test(`a candidate-selection ${failure} failure does not block later tasks or replay after new arrivals`,async()=>{
 history(3);await scanSessions();controls(failure==='provider'?{failTaskCalls:{select_workflow_candidates:[1]}}:{taskOutputs:{select_workflow_candidates:{1:'invalid selection'}}});await warm();
 const db=getDb(),failed=db.prepare("SELECT * FROM process_extractions WHERE kind='comparison' AND status='failed'").get();assert.equal(JSON.parse(failed.source_dependencies_json).phase,'select');assert.ok(JSON.parse(failed.output_json).failure.message);
 assert.equal((await factory()).proposals[0].enrichment.status,'ready');assert.equal((await factory()).learning,'enabled');assert.equal(calls().filter(c=>c.task==='select_workflow_candidates').length,2);
 const count=calls().length;await warm();assert.equal(calls().length,count);
 controls({});history(4);await scanSessions();await warm();assert.equal(calls().filter(c=>c.task==='select_workflow_candidates').length,3);assert.deepEqual(db.prepare('SELECT * FROM process_extractions WHERE id=?').get(failed.id),failed);
});
for(const failure of ['validation','provider'])test(`one enrichment ${failure} failure does not block a later Ready workflow and is never automatically replayed`,async()=>{
 history(3);await scanSessions();controls(failure==='provider'?{failTaskCalls:{enrich_workflow:[1]}}:{taskOutputs:{enrich_workflow:{1:{steps:[]}}}});await warm();
 const db=getDb(),failed=db.prepare("SELECT * FROM workflow_enrichments WHERE status='failed'").get();assert.equal(failed.raw_output,failure==='provider'?null:'{"steps":[]}');
 let page=await factory();assert.equal(page.learning,'enabled');assert.equal(page.preparationErrors,1);assert.equal(page.proposals.filter(p=>p.enrichment.status==='ready').length,1);assert.equal(page.proposals.filter(p=>p.enrichment.status==='failed').length,1);
 const count=calls().length;await warm();assert.equal(calls().length,count);controls({});history(4);await scanSessions();await warm();assert.equal(calls().filter(c=>c.task==='enrich_workflow').length,3);assert.deepEqual(db.prepare('SELECT * FROM workflow_enrichments WHERE id=?').get(failed.id),failed);
});
test('a legacy reconstruction pause resumes independent work in the same remaining allowance without replaying its failed output',async()=>{
 history(3);await scanSessions();const db=getDb(),input=store.previewSummaryInput();const {SummaryTree}=require('../dist/sync/tree'),{summaryPreparationKey}=require('../dist/sync/tree-state');
 const run=Number(db.prepare('INSERT INTO background_runs(summary_model,final_model,max_invocations,total_entries,started_at,input_key) VALUES (?,?,?,?,?,?)').run(input.models.summary,input.models.final,input.models.max_invocations,input.items.length,new Date().toISOString(),summaryPreparationKey(input)).lastInsertRowid);
 const tree=SummaryTree.forBackground(input,run,controller.signal);await tree.build();const source=db.prepare('SELECT extraction_id,fragment_key FROM episode_extractions ORDER BY rowid LIMIT 1').get();
 const id='e'.repeat(64);db.prepare("INSERT INTO episode_reconstructions(id,input_key,recipe_version,model,current_extraction,current_fragment,run_id,status,source_dependencies_json,raw_output,error,created_at,completed_at) VALUES (?,?,?,?,?,?,?,'failed',?,?,?,?,?)").run(id,'d'.repeat(64),'c'.repeat(64),input.models.final,source.extraction_id,source.fragment_key,run,'{}','retained invalid reconstruction','Task boundary cites another task or unknown original',new Date().toISOString(),new Date().toISOString());
 const failed=db.prepare('SELECT * FROM episode_reconstructions WHERE id=?').get(id),before=db.prepare('SELECT * FROM background_runs WHERE id=?').get(run);db.prepare("UPDATE background_runs SET status='failed',stage='Task reconstruction',error='Legacy reconstruction failure' WHERE id=?").run(run);db.prepare("INSERT OR REPLACE INTO sync_settings VALUES('auto_summary_error','Legacy reconstruction failure')").run();
 await warm();const after=db.prepare('SELECT * FROM background_runs WHERE id=?').get(run);assert.equal(db.prepare('SELECT COUNT(*) n FROM background_runs').get().n,1);assert.equal(after.max_invocations,before.max_invocations);assert.equal(after.invocations,before.invocations+5+2,'plus two workflow-graph calls');assert.equal(after.status,'completed');assert.equal(after.error,'Legacy reconstruction failure');assert.equal(calls().filter(c=>c.task==='reconstruct_task').length,2);assert.equal((await factory()).proposals[0].enrichment.status,'ready');assert.deepEqual(db.prepare('SELECT * FROM episode_reconstructions WHERE id=?').get(id),failed);assert.equal(db.prepare("SELECT value FROM sync_settings WHERE key='auto_summary_error'").get().value,'');
});
test('selection and matching do not reload their just-read inputs before inference',async t=>{
 history();await scanSessions();const db=getDb(),episodes=require('../dist/factory/episode-store'),read=episodes.readLearningParents,checks=[];
 t.mock.method(episodes,'readLearningParents',async(...args)=>{
  const running=db.prepare("SELECT json_extract(source_dependencies_json,'$.phase') phase FROM process_extractions WHERE kind='comparison' AND status='running'").get();
  const task=running?.phase==='select'?'select_workflow_candidates':'compare_workflow_identity';
  if(running&&!calls().some(call=>call.task===task))checks.push(running.phase);
  return read(...args);
 });
 await warm();assert.deepEqual(checks,[],'inputs must not be reloaded between the initial read and starting inference');
 assert.equal((await factory()).proposals[0].enrichment.status,'ready');
 assert.equal(db.prepare('SELECT invocations FROM background_runs').get().invocations,calls().length);
});
test('normal background tick saves process records with summaries and detects a Factory proposal without a sync or page visit',async()=>{
 history();await scanSessions();
 const worker=createAutoIndexer({enabled:()=>true,idle:()=>true,now:Date.now,scan:scanSessions,stamp:()=>new Map(),baseline:()=>new Map(),prepare:async()=>assert.fail('No new indexing is needed'),completed:()=>{},prepareSummaries:warmSummaryCache});
 await worker.tick();await worker.stop();
 const db=getDb(),run=db.prepare('SELECT * FROM background_runs ORDER BY id DESC LIMIT 1').get();assert.equal(run.status,'completed');
 assert.equal(run.invocations,calls().length);assert.ok(calls().every(c=>c.model===(['enrich_workflow','reconstruct_task','select_workflow_candidates','compare_workflow_identity','group_workflow_blocks','draw_workflow_graph'].includes(c.task)?'openai/gpt-6-astra':'openai/gpt-6-luna')));assert.equal(calls().filter(c=>c.task==='enrich_workflow').length,1);
 const chunks=calls().filter(c=>c.task==='summarize'&&c.stage==='chunk');assert.equal(chunks.length,2);
 assert.ok(chunks.every(c=>c.system.includes('process property alongside observations')));
 assert.equal(db.prepare("SELECT COUNT(*) n FROM process_extractions WHERE kind='summary' AND status='completed'").get().n,2);
 assert.equal(calls().filter(c=>c.task==='reconstruct_task').length,2);
 assert.ok(JSON.parse(run.metrics_json).filter(m=>m.task==='reconstruct_task').every(m=>m.accounting.complete&&m.model===run.final_model));
 assert.equal(calls().filter(c=>c.task==='select_workflow_candidates').length,1);assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,1);
 const {preparationUsage}=require('../dist/sync/usage');
 for(const operation of ['reconstruct_task','select_workflow_candidates','compare_workflow_identity','enrich_workflow']){const usage=preparationUsage(db,{model:run.final_model,operation},Date.now()+1000);assert.equal(usage.totals.requests,calls().filter(c=>c.task===operation).length);assert.ok(usage.totals.cost.usd>0);assert.equal(usage.totals.cost.complete,true);}
 assert.equal(preparationUsage(db,{model:run.summary_model,operation:'compare_workflow_identity'},Date.now()+1000).totals.requests,0);
 assert.equal(pendingWorkflows(),false);noSync();
 const count=calls().length;const page=await factory();assert.equal(page.learning,'enabled');assert.equal(page.proposals.length,1);assert.equal(page.proposals[0].decision.sameWorkflow,true);assert.equal(page.proposals[0].enrichment.status,'ready');assert.equal(calls().length,count);
 for(const row of db.prepare("SELECT source_dependencies_json FROM process_extractions WHERE kind='summary'").all()){assert.ok(row.source_dependencies_json.includes('source_pointer'));assert.doesNotMatch(row.source_dependencies_json,/"text":/);}
 await warm();assert.equal(calls().length,count,'unchanged ticks do not repeat paid work');
});
test('work done in another saved repository is filed there, not in the folder where the session started',async()=>{
 // Two sessions start in one folder. Their work was done in a saved repository in another folder.
 const repo=root+'/product';fs.mkdirSync(repo+'/.git/objects',{recursive:true});fs.writeFileSync(repo+'/.git/HEAD','ref: refs/heads/main\n');
 const other=root+'/unrelated';fs.mkdirSync(other+'/.git/objects',{recursive:true});fs.writeFileSync(other+'/.git/HEAD','ref: refs/heads/main\n');
 const {saveRepository}=require('../dist/factory/repositories');saveRepository({path:repo});saveRepository({path:other});
 history();await scanSessions();controls({processRepository:repo});await warm();
 const db=getDb(),chunks=calls().filter(c=>c.task==='summarize'&&c.stage==='chunk');assert.equal(chunks.length,2);
 // The model gets the saved repositories to choose from, and the folder of the session as the workspace.
 for(const chunk of chunks){
  assert.deepEqual(chunk.repositories,[{id:'R1',name:'product',folder:repo},{id:'R2',name:'unrelated',folder:other}]);assert.equal(chunk.previous_repository,null);
  assert.equal(chunk.chunk_workspace,root+'/work');assert.match(chunk.system,/workspace is only the folder in which the session started/);
 }
 for(const row of db.prepare("SELECT source_dependencies_json d,output_json o FROM process_extractions WHERE kind='summary' AND status='completed'").all()){
  const saved=JSON.parse(row.d);assert.equal(saved.location.kind,'repository');assert.equal(saved.location.path,repo);assert.equal(saved.input.workspace,root+'/work');
  assert.equal(JSON.parse(row.o).repository,repo);
 }
 // The tasks of both sessions join into one workflow of that repository.
 const page=await factory();assert.equal(page.proposals.length,1);assert.equal(page.proposals[0].location.path,repo);assert.equal(page.proposals[0].location.name,'product');
 // The list is not part of a saved summary: another saved repository does not make the summaries stale.
 const third=root+'/third';fs.mkdirSync(third+'/.git/objects',{recursive:true});fs.writeFileSync(third+'/.git/HEAD','ref: refs/heads/main\n');
 const count=calls().length;saveRepository({path:third});await warm();assert.equal(calls().length,count);
});
test('a worktree folder that the history names is given with its repository, also after the worktree is removed',async()=>{
 const cp=require('node:child_process'),repo=root+'/product',tree=root+'/product-fix',git=(...args)=>cp.execFileSync('git',['-C',repo,...args],{encoding:'utf8'});
 fs.mkdirSync(repo);git('init','-q','-b','main');fs.writeFileSync(repo+'/a','1\n');git('add','-A');git('-c','user.name=t','-c','user.email=t@t','commit','-qm','initial');
 git('worktree','add','-q','-b','fix',tree);git('worktree','add','-q','-b','fix-2',tree+'-2');
 const {saveRepository}=require('../dist/factory/repositories'),{rememberWorktrees,namedWorktrees}=require('../dist/factory/worktrees');saveRepository({path:repo});
 rememberWorktrees();
 const db=getDb(),known=()=>db.prepare('SELECT folder,repository FROM repository_worktrees ORDER BY folder').all();
 assert.deepEqual(known(),[{folder:tree,repository:repo},{folder:tree+'-2',repository:repo}]);
 // Only a folder that the text names, and not a longer folder name that starts with it.
 assert.deepEqual(namedWorktrees(`cd ${tree} && npm test`),{[repo]:[tree]});
 assert.deepEqual(namedWorktrees(`cd ${tree}-2 && npm test`),{[repo]:[tree+'-2']});
 assert.deepEqual(namedWorktrees(`edit ${tree}/src/a.ts and ${tree}-2/b`),{[repo]:[tree,tree+'-2']});
 assert.deepEqual(namedWorktrees(`cd ${repo} && git status`),{});assert.deepEqual(namedWorktrees('nothing here'),{});
 assert.deepEqual(namedWorktrees(`The tests ran in ${tree}. They passed.`),{[repo]:[tree]});assert.deepEqual(namedWorktrees(`see ${tree}.old and ${tree}_copy`),{});
 // The worktree is removed after its change is merged. Draken still knows whose folder it was.
 git('worktree','remove','--force',tree);assert.equal(fs.existsSync(tree),false);rememberWorktrees();
 assert.deepEqual(known().map(row=>row.folder),[tree,tree+'-2']);
 // Two sessions that started elsewhere name the removed folder in their records.
 fs.mkdirSync(root+'/work',{recursive:true});
 for(let s=0;s<2;s++){const session='tree-'+s,rows=[{type:'session',version:3,id:session,cwd:root+'/work',timestamp:'2026-01-01T00:00:00.000Z'}];
  examples()[0].left.records.forEach((r,i)=>rows.push({type:'message',id:session+'-'+i,parentId:i?session+'-'+(i-1):null,timestamp:new Date(Date.UTC(2026,0,1,s,i)).toISOString(),message:{role:r.role,content:r.text+` Ran in ${tree}. Instance `+session}}));
  fs.writeFileSync(root+'/sessions/'+session+'.jsonl',rows.map(JSON.stringify).join('\n')+'\n');}
 await scanSessions();controls({processRepository:repo});await warm();
 const chunks=calls().filter(c=>c.task==='summarize'&&c.stage==='chunk');assert.equal(chunks.length,2);
 for(const chunk of chunks)assert.deepEqual(chunk.repositories,[{id:'R1',name:'product',folder:repo,worktrees:[tree]}]);
 assert.equal((await factory()).proposals[0].location.path,repo);
 // A repository that is no longer saved gives no worktrees.
 require('../dist/factory/repositories').deleteRepository(repo);assert.deepEqual(namedWorktrees(`cd ${tree}`),{});
});
test('the next chunk of a session gets the repository of the work just before it as a hint',async()=>{
 const repo=root+'/product';fs.mkdirSync(repo+'/.git/objects',{recursive:true});fs.writeFileSync(repo+'/.git/HEAD','ref: refs/heads/main\n');
 require('../dist/factory/repositories').saveRepository({path:repo});
 history(1);await scanSessions();controls({processRepository:repo});await warm();
 assert.deepEqual(calls().filter(c=>c.task==='summarize'&&c.stage==='chunk').map(c=>c.previous_repository),[null]);
 // The session continues. Its new records name no folder; the model repeats the hint.
 const file=root+'/sessions/job-0.jsonl',last=fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse).at(-1);
 fs.appendFileSync(file,examples()[0].left.records.map((r,i)=>JSON.stringify({type:'message',id:'more-'+i,parentId:i?'more-'+(i-1):last.id,timestamp:new Date(Date.UTC(2026,0,2,0,i)).toISOString(),message:{role:r.role,content:r.text+' Later part'}})).join('\n')+'\n');
 await scanSessions();controls({processRepository:'previous'});await warm();
 const chunks=calls().filter(c=>c.task==='summarize'&&c.stage==='chunk');assert.equal(chunks.length,2);assert.equal(chunks[1].previous_repository,'R1');
 for(const row of getDb().prepare("SELECT source_dependencies_json d FROM process_extractions WHERE kind='summary' AND status='completed'").all())assert.equal(JSON.parse(row.d).location.path,repo);
});
test('a process answer without the repository is corrected once, like other invalid process output',async()=>{
 const repo=root+'/product';fs.mkdirSync(repo+'/.git/objects',{recursive:true});fs.writeFileSync(repo+'/.git/HEAD','ref: refs/heads/main\n');
 require('../dist/factory/repositories').saveRepository({path:repo});
 history(1);await scanSessions();controls({omitProcessRepository:true});await warm();
 const chunks=calls().filter(c=>c.task==='summarize'&&c.stage==='chunk');assert.equal(chunks.length,2);
 assert.match(chunks[1].repair.validation_error,/Missing process repository: give null or one supplied repository id/);
});
test('without an answer the work stays with the folder where the session started',async()=>{
 const repo=root+'/product';fs.mkdirSync(repo+'/.git/objects',{recursive:true});fs.writeFileSync(repo+'/.git/HEAD','ref: refs/heads/main\n');
 require('../dist/factory/repositories').saveRepository({path:repo});
 history();await scanSessions();await warm();
 const rows=getDb().prepare("SELECT source_dependencies_json d,output_json o FROM process_extractions WHERE kind='summary' AND status='completed'").all();assert.equal(rows.length,2);
 for(const row of rows){assert.equal(JSON.parse(row.d).location.path,root+'/work');assert.equal(JSON.parse(row.o).repository,null);}
 assert.equal((await factory()).proposals[0].location.path,root+'/work');
});
test('a disabled learned workflow is still recognised when the same work happens again, and gets no preparation',async()=>{
 history();await scanSessions();await warm();
 const db=getDb(),page=await factory();assert.equal(page.proposals.length,1);const proposal=page.proposals[0],id=proposal.id;
 require('../dist/factory/workflow-state').disableWorkflow(id);
 assert.deepEqual((await factory()).proposals.map(p=>[p.id,p.disabled]),[[id,true]]);
 // A third session does the same work. The model still gets the disabled workflow among the saved ones and names it.
 const before=calls().length,workflows=db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n;
 controls({workflowAssessment:{...proposal.decision.assessment,reuse:id}});history(3);await scanSessions();await warm();
 const later=calls().slice(before);
 assert.ok(later.some(c=>c.task==='summarize'),'the new session is read');
 assert.equal(db.prepare("SELECT COUNT(*) n FROM process_extractions WHERE status='completed' AND json_extract(output_json,'$.assessment.reuse')=?").get(id).n,1,'the new task is recorded as work of the disabled workflow');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,workflows,'no new workflow is made for it');
 for(const task of ['enrich_workflow','group_workflow_blocks','draw_workflow_graph','place_workflow_tasks','amend_workflow_graph'])assert.ok(!later.some(c=>c.task===task),`no ${task} call for a disabled workflow`);
 assert.equal(pendingWorkflows(),false);
 const count=calls().length;await warm();assert.equal(calls().length,count,'unchanged ticks do not repeat paid work');
});
test('a deleted learned workflow is not sent to the model, and the same work can be learned again as a new workflow',async()=>{
 history();await scanSessions();await warm();
 const db=getDb(),id=(await factory()).proposals[0].id;
 require('../dist/factory/workflow-state').deleteWorkflow(id);
 assert.equal((await factory()).proposals.length,0);
 const before=calls().length;history(3);await scanSessions();await warm();
 const later=calls().slice(before),comparisons=later.filter(c=>c.task==='compare_workflow_identity');
 assert.ok(comparisons.length>0,'the new task is compared with the earlier tasks');
 // The comparison carries no saved workflow: the deleted one costs no tokens there.
 for(const row of db.prepare("SELECT source_dependencies_json d FROM process_extractions WHERE kind='comparison' AND json_extract(source_dependencies_json,'$.phase')='match' ORDER BY rowid DESC LIMIT ?").all(comparisons.length))
  assert.equal(JSON.parse(row.d).savedWorkflows,undefined);
 const page=await factory();assert.equal(page.proposals.length,1,'the work is learned again');assert.notEqual(page.proposals[0].id,id,'as a new workflow');
 assert.equal(require('../dist/factory/workflow-state').workflowState(id),'deleted');
});
test('changing the workflow model does not automatically replay a paid task failure; explicit retries retain both attempts',async()=>{
 process.env.DRAKEN_PI_FINAL_MODEL='openai/gpt-6-luna';history(3);await scanSessions();controls({failTaskCalls:{select_workflow_candidates:[1]}});await warm();
 const db=getDb(),failure=db.prepare("SELECT * FROM preparation_errors WHERE scope='workflow-task'").get(),receipt=db.prepare("SELECT * FROM process_extractions WHERE kind='comparison' AND status='failed'").get(),before=calls().length;
 process.env.DRAKEN_PI_FINAL_MODEL='openai/gpt-6-astra';assert.equal(pendingWorkflows(),false);await warm();assert.equal(calls().length,before);assert.deepEqual(db.prepare('SELECT * FROM preparation_errors WHERE id=?').get(failure.id),failure);
 require('../dist/sync/preparation-errors').retryPreparationErrors();assert.equal(pendingWorkflows(),true);
 const next=calls().filter(c=>c.task==='select_workflow_candidates').length+1;controls({failTaskCalls:{select_workflow_candidates:[next]}});await warm();
 assert.equal(calls().filter(c=>c.task==='select_workflow_candidates').at(-1).model,'openai/gpt-6-astra');assert.equal(db.prepare('SELECT retry_state FROM preparation_errors WHERE id=?').get(failure.id).retry_state,2);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM preparation_errors WHERE scope='workflow-task' AND retry_state=0").get().n,1);assert.deepEqual(db.prepare('SELECT * FROM process_extractions WHERE id=?').get(receipt.id),receipt);
 assert.equal(db.prepare('SELECT SUM(invocations) n FROM background_runs').get().n,calls().length);
});
test('workflow preparation follows the configured final model rather than a hardcoded provider',async()=>{
 process.env.DRAKEN_PI_FINAL_MODEL='test/another-final';history();await scanSessions();await warm();
 for(const call of calls())assert.equal(call.model,call.task==='summarize'?'openai/gpt-6-luna':'test/another-final');
 assert.equal(getDb().prepare('SELECT invocations FROM background_runs').get().invocations,calls().length);assert.equal(pendingWorkflows(),false);
});
test('a revised example pair reuses its saved workflow without replacing receipts, enrichment or spending on another enrichment',async()=>{
 history();await scanSessions();await warm();const db=getDb(),page=await factory(),proposal=page.proposals[0];
 const original=db.prepare('SELECT * FROM process_extractions WHERE id=?').get(proposal.id),enrichment=db.prepare('SELECT * FROM workflow_enrichments').get();
 const current=JSON.parse(original.source_dependencies_json).parents[0];
 db.prepare('INSERT INTO episode_revisions(episode_id,revision,reconstruction_id,assembly_index) SELECT episode_id,revision+1,reconstruction_id,assembly_index FROM episode_revisions WHERE episode_id=? AND revision=?').run(current.episode,current.revision);
 db.prepare("UPDATE work_episodes SET revision=revision+1,learning_status='pending' WHERE id=?").run(current.episode);
 controls({workflowAssessment:{...proposal.decision.assessment,reuse:proposal.id}});const before=calls().length;await warm();
 const match=calls().slice(before).find(c=>c.task==='compare_workflow_identity');assert.ok(match.saved_workflows.some(c=>c.id===proposal.id));
 const reused=db.prepare("SELECT * FROM process_extractions WHERE json_extract(output_json,'$.assessment.reuse')=?").get(proposal.id);assert.equal(reused.status,'completed');assert.equal(JSON.parse(reused.source_dependencies_json).parents[0].revision,current.revision+1);
 assert.equal((await factory()).proposals.length,1);assert.equal((await factory()).proposals[0].id,proposal.id);assert.equal(calls().filter(c=>c.task==='enrich_workflow').length,1);
 assert.deepEqual(db.prepare('SELECT * FROM workflow_enrichments').get(),enrichment);assert.deepEqual(db.prepare('SELECT * FROM process_extractions WHERE id=?').get(proposal.id),original);
 assert.equal(db.prepare('SELECT SUM(invocations) n FROM background_runs').get().n,calls().length);
 require('../dist/db/process-schema').initProcessSchema(db);assert.equal((await factory()).proposals.length,1,'startup backfill does not promote reuse receipts');
 const count=calls().length;await warm();assert.equal(calls().length,count);
});
test('a reused definition changing during inference prevents admission',async()=>{
 history();await scanSessions();await warm();const db=getDb(),proposal=(await factory()).proposals[0];
 controls({workflowAssessment:{...proposal.decision.assessment,reuse:proposal.id},taskDelays:{compare_workflow_identity:500}});history(3);await scanSessions();const done=warm();
 await waitFor(()=>calls().filter(c=>c.task==='compare_workflow_identity').length===2);
 const display=JSON.parse(db.prepare('SELECT display_json FROM workflow_discoveries WHERE id=?').get(proposal.id).display_json);display.decision.assessment.workflow.purpose='Changed endpoint';db.prepare('UPDATE workflow_discoveries SET display_json=? WHERE id=?').run(JSON.stringify(display),proposal.id);
 await done;const failed=db.prepare("SELECT output_json FROM process_extractions WHERE kind='comparison' AND status='failed'").get();assert.match(failed.output_json,/Saved workflow definitions changed/);assert.equal((await factory()).proposals.length,1);
});
for(const oldRecipe of ['a578429d87caaf03055f9e248f1f07212e44e355c1c0237031f8e868cb0f59d9','eb8bb04aa3d16078f02612f95bd00782ce9374f9f5f98d0d5e0bf8183c76b71f','384b903ee088ca1a941ab2396ed7e5bcc8a17ad43478cbdf0146794c5155a0f9'])test(`earlier comparison recipe ${oldRecipe.slice(0,8)} and enrichment remain usable without paid regeneration`,async()=>{
 history();await scanSessions();await warm();const db=getDb(),proposal=(await factory()).proposals[0];
 db.prepare('UPDATE process_extractions SET recipe_version=? WHERE id=?').run(oldRecipe,proposal.id);
 db.prepare('UPDATE workflow_enrichments SET recipe_version=?').run(oldRecipe.startsWith('384b')?'a3c97f4b71be8bf0f153873a65a652ca9cbf72ea6e28e62056591a99fecba823':'d22b1e41000f840fc718758f6fca803e9acbb1fe821400b64d07b4b5c410e22d');
 const count=calls().length;const {readDiscovery}=require('../dist/factory/discovery');const discovery=await readDiscovery(proposal.id,controller.signal);
 assert.equal(discovery.id,proposal.id);await prepareWorkflowEnrichment(proposal.id,{requestId:'42345678-1234-4234-8234-123456789abc',retry:false},controller.signal);assert.equal(calls().length,count);assert.equal((await factory()).proposals[0].enrichment.status,'ready');
});
test('an earlier enrichment failure remains failed after the conditional-step prompt change',async()=>{
 history();await scanSessions();await warm();const db=getDb(),id=(await factory()).proposals[0].id;
 db.prepare("UPDATE workflow_enrichments SET status='failed',output_json=NULL,recipe_version=?").run('a3c97f4b71be8bf0f153873a65a652ca9cbf72ea6e28e62056591a99fecba823');
 const before=calls().length,receipt=db.prepare('SELECT * FROM workflow_enrichments').get();
 const discovery=await require('../dist/factory/discovery').readDiscovery(id,controller.signal);
 assert.equal(require('../dist/factory/enrichment').savedEnrichment(discovery).status,'failed');
 await warm();assert.equal(calls().length,before);assert.equal((await factory()).proposals[0].enrichment.status,'failed');
 assert.deepEqual(db.prepare('SELECT * FROM workflow_enrichments').get(),receipt);
});
test('refreshing saved presentation preserves aliases without changing the workflow or enrichment',async()=>{
 history();await scanSessions();await warm();const db=getDb(),proposal=(await factory()).proposals[0],before=calls().length;
 const enrichment=db.prepare('SELECT * FROM workflow_enrichments').get();
 const {saveWorkflowDisplay}=require('../dist/factory/display-store');
 saveWorkflowDisplay({...proposal,aliases:['old-workflow']});saveWorkflowDisplay(proposal);
 assert.deepEqual((await factory()).proposals[0].aliases,['old-workflow']);
 assert.deepEqual(db.prepare('SELECT * FROM workflow_enrichments').get(),enrichment);assert.equal(calls().length,before);
 saveWorkflowDisplay({...proposal,aliases:['old-workflow','another-workflow']});
 assert.deepEqual((await factory()).proposals[0].aliases,['old-workflow','another-workflow']);
});
test('explicit enrichment retries retain failed paid output and do not reset the background learning error',async()=>{
 history();await scanSessions();await warm();const db=getDb(),id=(await factory()).proposals[0].id;db.prepare('DELETE FROM workflow_enrichments').run();
 db.prepare("INSERT OR REPLACE INTO sync_settings VALUES ('auto_summary_error','Existing learning failure')").run();controls({invalidEnrichment:true});
 const requestId='12345678-1234-4234-8234-123456789abc',before=calls().length;
 await assert.rejects(prepareWorkflowEnrichment(id,{requestId,retry:false},controller.signal),/enrichment/);assert.equal(calls().length,before+1);
 const row=db.prepare('SELECT * FROM workflow_enrichments').get();assert.equal(row.status,'failed');assert.ok(row.raw_output);assert.equal(db.prepare('SELECT invocations FROM background_runs WHERE id=?').get(row.run_id).invocations,1);
 await assert.rejects(prepareWorkflowEnrichment(id,{requestId,retry:false},controller.signal),/not ready/);assert.equal(calls().length,before+1);
 controls({});await prepareWorkflowEnrichment(id,{requestId:'22345678-1234-4234-8234-123456789abc',retry:true},controller.signal);assert.equal(calls().length,before+2);
 assert.equal((await factory()).proposals[0].enrichment.status,'ready');assert.equal(db.prepare("SELECT value FROM sync_settings WHERE key='auto_summary_error'").get().value,'Existing learning failure');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_enrichments').get().n,2);const count=calls().length;await factory();await warm();assert.equal(calls().length,count);
});
test('task reconstruction shares the existing allowance and cannot automatically retry a paid failure',async()=>{
 history();await scanSessions();process.env.DRAKEN_PI_MAX_INVOCATIONS='3';await warm();const db=getDb(),run=db.prepare('SELECT * FROM background_runs').get();
 assert.equal(run.status,'interrupted');assert.equal(run.invocations,3);assert.equal(calls().filter(c=>c.task==='reconstruct_task').length,1);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM episode_reconstructions WHERE status='completed'").get().n,1);assert.equal(db.prepare("SELECT COUNT(*) n FROM episode_reconstructions WHERE status='cancelled'").get().n,1);
 const count=calls().length;await warm();assert.equal(calls().length,count);assert.equal((await factory()).proposals.length,0);
});
test('cancelling reconstruction retains the owner and remaining allowance on resume',async()=>{
 history(1);await scanSessions();controls({taskDelays:{reconstruct_task:1000}});const done=warm();await waitFor(()=>calls().some(c=>c.task==='reconstruct_task'));controller.abort();await done;
 const db=getDb(),before=db.prepare('SELECT * FROM background_runs').get();assert.equal(before.status,'cancelled');assert.equal(db.prepare('SELECT status FROM episode_reconstructions').get().status,'cancelled');
 controller=new AbortController();controls({});await warm();const after=db.prepare('SELECT * FROM background_runs').get();assert.equal(after.id,before.id);assert.equal(after.max_invocations,before.max_invocations);assert.equal(after.invocations,before.invocations+1);assert.equal(after.status,'completed');
});
test('cancelled background enrichment resumes with its remaining allowance and retains the cancelled attempt',async()=>{
 history();await scanSessions();controls({taskDelays:{enrich_workflow:1000}});const done=warm();await waitFor(()=>calls().some(c=>c.task==='enrich_workflow'));controller.abort();await done;
 const db=getDb(),before=db.prepare('SELECT * FROM background_runs').get(),cancelled=db.prepare("SELECT * FROM workflow_enrichments WHERE status='cancelled'").get();assert.ok(cancelled);assert.equal((await factory()).proposals[0].enrichment.status,'pending');
 controller=new AbortController();controls({});await warm();const after=db.prepare('SELECT * FROM background_runs').get();assert.equal(after.id,before.id);assert.equal(after.max_invocations,before.max_invocations);assert.equal(after.invocations,before.invocations+1+2,'plus two workflow-graph calls');assert.equal((await factory()).proposals[0].enrichment.status,'ready');assert.equal((await factory()).preparationErrors,0);assert.deepEqual(db.prepare('SELECT * FROM workflow_enrichments WHERE id=?').get(cancelled.id),cancelled);
});
test('enrichment uses the remaining shared preparation allowance, not a new budget',async()=>{
 history();await scanSessions();process.env.DRAKEN_PI_MAX_INVOCATIONS='6';await warm();const db=getDb(),run=db.prepare('SELECT * FROM background_runs').get();assert.equal(run.invocations,6);assert.equal(calls().filter(c=>c.task==='enrich_workflow').length,0);assert.equal((await factory()).proposals[0].enrichment.status,'pending');assert.equal(run.status,'interrupted');
});
test('uncited source revocation during enrichment prevents publication and retains the attempt',async()=>{
 history();await scanSessions();controls({taskDelays:{enrich_workflow:500}});const done=warm();await waitFor(()=>calls().some(c=>c.task==='enrich_workflow'));
 const db=getDb(),entries=db.prepare("SELECT entry_id FROM agent_entries WHERE session_id='job-0'").all();db.prepare("UPDATE agent_entries SET active=0 WHERE session_id='job-0' AND entry_id=?").run(entries.at(-1).entry_id);await done;
 assert.equal((await factory()).proposals[0].enrichment.status,'failed');assert.equal(db.prepare('SELECT status FROM workflow_enrichments').get().status,'failed');assert.ok(db.prepare('SELECT raw_output FROM workflow_enrichments').get().raw_output);
});
test('different repositories never reach candidate selection or workflow matching',async()=>{
 const {execFileSync}=require('node:child_process');const a=root+'/a',b=root+'/b';
 for(const p of [a,b])execFileSync('git',['init','-q',p]);history(2,[a,b]);await scanSessions();await warm();
 assert.equal(calls().filter(c=>['select_workflow_candidates','compare_workflow_identity'].includes(c.task)).length,0);
 assert.equal((await factory()).proposals.length,0);
});
test('different non-Git folders never reach candidate selection',async()=>{
 const a=root+'/a',b=root+'/b';for(const p of [a,b])fs.mkdirSync(p);history(2,[a,b]);await scanSessions();await warm();
 assert.equal(calls().filter(c=>c.task==='select_workflow_candidates').length,0);assert.equal((await factory()).proposals.length,0);
});
test('subdirectories of the same repository can produce a proposal',async()=>{
 require('node:child_process').execFileSync('git',['init','-q',root+'/repo']);const a=root+'/repo/a',b=root+'/repo/b';
 for(const p of [a,b])fs.mkdirSync(p);history(2,[a,b]);await scanSessions();await warm();
 const page=await factory();assert.equal(page.proposals.length,1);assert.equal(page.proposals[0].location.path,root+'/repo');assert.equal(page.proposals[0].location.kind,'repository');
});
test('other folders cannot crowd same-folder candidates out of the 24-record selection',async()=>{
 const a=root+'/a',b=root+'/b';for(const p of [a,b])fs.mkdirSync(p);
 history(2,[a,b]);await scanSessions();await warm();const db=getDb();
 const original=db.prepare("SELECT id,output_json FROM process_extractions WHERE kind='summary' AND json_extract(source_dependencies_json,'$.input.workspace')=?").get(b);
 const fragment=JSON.parse(original.output_json).fragments[0];
 for(let i=0;i<25;i++){
  const id='other-folder-'+i;
  db.prepare(`INSERT INTO process_extractions(id,kind,input_key,recipe_version,model,status,source_dependencies_json,output_json,usage_json,created_at,completed_at)
    SELECT ?,kind,input_key,recipe_version,model,status,source_dependencies_json,output_json,usage_json,created_at,completed_at FROM process_extractions WHERE id=?`).run(id,original.id);
  db.prepare("INSERT INTO work_episodes(id,state,description_json,learning_status) VALUES (?,'partial',?,'completed')").run(id,JSON.stringify(fragment));
  db.prepare('INSERT INTO episode_extractions(episode_id,extraction_id,fragment_key) VALUES (?,?,?)').run(id,id,fragment.key);
 }
 history(3,[a,b,a]);await scanSessions();await warm();
 const page=await factory();assert.equal(page.proposals.length,1);assert.equal(page.proposals[0].location.path,a);
 assert.equal(calls().filter(c=>c.task==='select_workflow_candidates').length,1);
});
test('repository changes during extraction do not relabel the resulting process record',async()=>{
 history(1);await scanSessions();controls({taskDelays:{summarize:400}});
 const done=warm();await waitFor(()=>calls().some(c=>c.task==='summarize'));
 require('node:child_process').execFileSync('git',['init','-q',root+'/work']);await done;
 const db=getDb();assert.equal(db.prepare("SELECT COUNT(*) n FROM process_extractions WHERE kind='summary' AND status='completed'").get().n,0);
 assert.match(JSON.parse(db.prepare("SELECT output_json FROM process_extractions WHERE status='failed'").get().output_json).failure.message,/Repository or folder changed/);
});
test('initializing Git does not invalidate already prepared workflow candidates',async()=>{
 history();await scanSessions();controls({taskDelays:{select_workflow_candidates:400}});
 const done=warm();await waitFor(()=>calls().some(c=>c.task==='select_workflow_candidates'));
 require('node:child_process').execFileSync('git',['init','-q',root+'/work']);await done;
 assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,1);assert.equal((await factory()).proposals.length,1);
});
test('resummarizing the same originals with another model is not a second workflow example',async()=>{
 history(1);await scanSessions();await warm();process.env.DRAKEN_PI_SUMMARY_MODEL='synthetic/new-summary';await warm();
 assert.equal(getDb().prepare("SELECT COUNT(*) n FROM process_extractions WHERE kind='summary' AND status='completed'").get().n,2);
 assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,0);assert.equal((await factory()).proposals.length,0);
});
test('background summarization opt-out stops learning; enabling it works on already-ingested data',async()=>{
 history();await scanSessions();setAutoSummary(false);await warm();assert.equal(calls().length,0);assert.equal((await factory()).learning,'paused');
 setAutoSummary(true);await warm();assert.equal((await factory()).proposals.length,1);noSync();
});
test('shared subprocedures remain different parent workflows',async()=>{
 history();await scanSessions();controls({workflowAssessment:{relation:'shared_subprocedure',workflow:{purpose:'Validate parser compatibility',method:['Run compatibility checks'],appliesWhen:'A parser change needs verification'},stagePairs:[{left:'S2',right:'S2'}],reason:'Only a shared part',limitations:[]}});
 await warm();assert.equal((await factory()).proposals.length,0);assert.equal(pendingWorkflows(),false);
 const row=getDb().prepare("SELECT output_json FROM process_extractions WHERE json_extract(source_dependencies_json,'$.phase')='match'").get();assert.equal(JSON.parse(row.output_json).sameWorkflow,false);
});
const nonMatch={relation:'different',workflow:null,stagePairs:[],reason:'Different supported methods',limitations:[]};
for(const invalid of ['not JSON',{relation:'same_workflow_candidate',workflow:{purpose:'Parser fix',method:['Repair parser'],appliesWhen:'Parser defects'},stagePairs:[{left:'S999',right:'S1'}],reason:'Invalid stage ID',limitations:[]}])test(`invalid comparison gets one accounted correction and preparation finishes (${typeof invalid})`,async()=>{
 history();await scanSessions();controls({workflowAssessment:invalid,workflowRepairAssessment:nonMatch});await warm();
 const db=getDb(),matches=calls().filter(c=>c.task==='compare_workflow_identity');assert.equal(matches.length,2);assert.ok(matches[1].repair);
 const row=db.prepare("SELECT * FROM process_extractions WHERE json_extract(source_dependencies_json,'$.phase')='match'").get(),output=JSON.parse(row.output_json);
 assert.equal(row.status,'completed');assert.equal(output.sameWorkflow,false);assert.equal(output.validationRepairs.length,1);assert.ok(output.validationRepairs[0].raw);assert.ok(output.validationRepairs[0].error);
 const run=db.prepare('SELECT * FROM background_runs').get();assert.equal(run.status,'completed');assert.equal(run.invocations,calls().length);
 assert.ok(JSON.parse(run.metrics_json).some(m=>m.task==='compare_workflow_identity'&&m.repair&&m.accounting.complete));
 const count=calls().length;await warm();assert.equal(calls().length,count,'successful correction is cached');noSync();
});
test('a corrected matching response remains readable and gets normal saved enrichment',async()=>{
 history();await scanSessions();controls({workflowAssessment:'not JSON',workflowRepairAssessment:{relation:'same_workflow_candidate',workflow:{purpose:'Repair parser defects',method:['Reproduce the parser defect','Correct parsing and verify compatibility'],appliesWhen:'A parser regression needs a compatible fix'},stagePairs:[{left:'S1',right:'S1'},{left:'S2',right:'S2'}],reason:'Same supported parser method',limitations:[]}});
 await warm();const page=await factory();assert.equal(page.proposals.length,1);assert.equal(page.proposals[0].enrichment.status,'ready');assert.equal(getDb().prepare('SELECT status FROM background_runs').get().status,'completed');
});
test('a comparison without main stages can correct an unsupported match without inventing stage pairs',async()=>{
 history();await scanSessions();const process=fixture();process.fragments[0].stages.forEach(s=>{s.role='unknown';s.condition=null;});
 fs.writeFileSync(controlFile,JSON.stringify({workflowProcess:process,workflowAssessment:{relation:'same_workflow_candidate',workflow:{purpose:'Parser work',method:['Repair parsing'],appliesWhen:'Parser changes'},stagePairs:[],reason:'Unsupported identity',limitations:[]},workflowRepairAssessment:{...nonMatch,relation:'insufficient',reason:'No supplied main stages support identity'}}));
 await warm();assert.equal(getDb().prepare('SELECT status FROM background_runs').get().status,'completed');assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,2);assert.equal((await factory()).proposals.length,0);
});
test('two invalid comparison responses remain failed in the log without pausing preparation or retrying',async()=>{
 history();await scanSessions();controls({workflowAssessment:'not JSON'});await warm();
 const db=getDb(),row=db.prepare("SELECT * FROM process_extractions WHERE json_extract(source_dependencies_json,'$.phase')='match'").get(),output=JSON.parse(row.output_json);
 assert.equal(row.status,'failed');assert.equal(output.failure.stage,'validation');assert.match(output.failure.message,/JSON|Unexpected/);assert.equal(output.raw_output,'not JSON');assert.equal(output.validationRepairs[0].raw,'not JSON');
 const run=db.prepare('SELECT * FROM background_runs').get();assert.equal(run.status,'completed');assert.equal(run.stage,'Cached');
 assert.equal(JSON.parse(run.failure_events_json)[0].scope,'comparison');assert.equal(db.prepare('SELECT error FROM preparation_errors WHERE id=?').get(JSON.parse(run.failure_events_json)[0].error_id).error,output.failure.message);assert.equal((await factory()).learning,'enabled');assert.equal((await factory()).preparationErrors,1);
 assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,2);const count=calls().length;await warm();assert.equal(calls().length,count);
});
for(const failure of ['validation','provider'])test(`a comparison ${failure} failure does not prevent another task from matching and receiving enrichment`,async()=>{
 history(3);await scanSessions();controls(failure==='provider'?{failTaskCalls:{compare_workflow_identity:[1]}}:{workflowAssessment:'not JSON',taskDelays:{compare_workflow_identity:400}});
 const done=warm();await waitFor(()=>calls().filter(c=>c.task==='compare_workflow_identity').length>=(failure==='provider'?1:2));controls({});await done;
 const db=getDb();assert.equal(db.prepare("SELECT count(*) n FROM process_extractions WHERE kind='comparison' AND status='failed'").get().n,1);
 assert.equal(db.prepare('SELECT status FROM background_runs').get().status,'completed');
 const page=await factory();assert.equal(page.proposals.length,1);assert.equal(page.proposals[0].enrichment.status,'ready');assert.equal(page.learning,'enabled');
 const count=calls().length;await warm();assert.equal(calls().length,count);
 // Revisit after another candidate completed. Selection can change, but the failed pair must not replay.
 const failed=db.prepare("SELECT * FROM process_extractions WHERE kind='comparison' AND status='failed'").get();
 const parent=JSON.parse(failed.source_dependencies_json).parents[0];db.prepare("UPDATE work_episodes SET learning_status='pending' WHERE id=?").run(parent.episode);
 controls({workflowSelection:['C2']});await warm();assert.equal(calls().length,count+1);assert.equal(calls().at(-1).task,'select_workflow_candidates');
 assert.equal(db.prepare('SELECT status FROM process_extractions WHERE id=?').get(failed.id).status,'failed');
 const tree=require('../dist/sync/tree-state'),key=tree.summaryPreparationKey;
 try {
  tree.summaryPreparationKey=input=>'new-owner-'+key(input);
  db.prepare("UPDATE work_episodes SET learning_status='pending' WHERE id=?").run(parent.episode);
  await warm();assert.equal(db.prepare('SELECT count(*) n FROM background_runs').get().n,2);assert.equal(calls().length,count+1,'a new owner cannot automatically replay the same failed comparison');
 } finally {tree.summaryPreparationKey=key;}
 noSync();
});
test('legacy comparison-only pause is released by preparation, retaining the owner allowance and failed response',async()=>{
 history();await scanSessions();controls({workflowAssessment:'not JSON'});await warm();const db=getDb(),before=db.prepare('SELECT * FROM background_runs').get();
 const legacy='Background summaries could not finish. Check provider settings, invocation limits and original session files, then explicitly retry automatic preparation in Settings. Cached work is retained.';
 db.prepare("UPDATE background_runs SET status='failed',error=?,failure_events_json=? WHERE id=?").run(legacy,JSON.stringify([{status:'failed',at:before.completed_at}]),before.id);
 db.prepare("INSERT OR REPLACE INTO sync_settings VALUES ('auto_summary_error',?)").run(legacy);
 const failed=db.prepare("SELECT * FROM process_extractions WHERE kind='comparison' AND status='failed'").get(),parent=JSON.parse(failed.source_dependencies_json).parents[0];
 db.prepare("UPDATE work_episodes SET learning_status='pending' WHERE id=?").run(parent.episode);
 const count=calls().length;await warm();const after=db.prepare('SELECT * FROM background_runs').get();
 assert.equal(calls().length,count);assert.equal(after.id,before.id);assert.equal(after.invocations,before.invocations);assert.equal(after.max_invocations,before.max_invocations);
 assert.equal(after.status,'completed');assert.equal(JSON.parse(after.failure_events_json).length,1);assert.equal((await factory()).learning,'enabled');
 assert.equal(db.prepare('SELECT output_json FROM process_extractions WHERE id=?').get(failed.id).output_json,failed.output_json);
});
test('comparison correction cannot obtain a new invocation allowance',async()=>{
 history();await scanSessions();process.env.DRAKEN_PI_MAX_INVOCATIONS='6';controls({workflowAssessment:'not JSON',workflowRepairAssessment:nonMatch});await warm();
 const db=getDb(),run=db.prepare('SELECT * FROM background_runs').get();assert.equal(run.status,'completed');assert.equal((await factory()).preparationErrors,1);assert.equal(run.invocations,6);assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,1);
 const output=JSON.parse(db.prepare("SELECT output_json FROM process_extractions WHERE json_extract(source_dependencies_json,'$.phase')='match'").get().output_json);assert.match(output.failure.message,/Invocation budget/);assert.equal(output.validationRepairs.length,1);
});
for(const stop of ['revoke','cancel'])test(`${stop} after an invalid comparison prevents a correction call`,async()=>{
 history();await scanSessions();controls({workflowAssessment:'not JSON',workflowRepairAssessment:nonMatch,taskDelays:{compare_workflow_identity:400}});
 const done=warm();await waitFor(()=>calls().some(c=>c.task==='compare_workflow_identity'));
 if(stop==='revoke')getDb().prepare("UPDATE agent_sessions SET included=0 WHERE id='job-0'").run();else controller.abort();
 await done;assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,1);assert.equal((await factory()).proposals.length,0);
});
test('comparison provider failures are retained but are not retried as formatting corrections',async()=>{
 history();await scanSessions();controls({failStage:'workflow_match'});await warm();
 assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,1);
 const row=getDb().prepare("SELECT output_json FROM process_extractions WHERE json_extract(source_dependencies_json,'$.phase')='match'").get();assert.equal(JSON.parse(row.output_json).failure.stage,'provider');assert.ok(JSON.parse(row.output_json).failure.message);
});
test('failed process extraction does not replace or break the ordinary summary and is visible on Factory',async()=>{
 history(1);await scanSessions();controls({invalidProcess:true});await warm();
 const db=getDb();assert.equal(db.prepare('SELECT status FROM background_runs').get().status,'completed');assert.ok(db.prepare('SELECT COUNT(*) n FROM summary_cache').get().n>0);
 assert.equal((await factory()).preparationErrors,1);assert.equal((await factory()).proposals.length,0);
 const count=calls().length;await warm();assert.equal(calls().length,count);
});
test('process validation uses the existing repair attempt without replacing the valid ordinary summary',async()=>{
 history(1);await scanSessions();controls({repairableProcess:true});await warm();
 const db=getDb();assert.equal(calls().filter(c=>c.task==='summarize').length,2);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM process_extractions WHERE status='completed'").get().n,1);
 assert.ok(db.prepare('SELECT output_json FROM summary_cache').all().every(r=>!r.output_json.includes('Changed by process repair')));
});
test('process repair cannot spend the last invocation or discard a valid ordinary summary',async()=>{
 history(1);await scanSessions();process.env.DRAKEN_PI_MAX_INVOCATIONS='1';controls({invalidProcess:true});await warm();
 const db=getDb();assert.equal(calls().length,1);assert.equal(db.prepare('SELECT status FROM background_runs').get().status,'completed');
 assert.ok(db.prepare('SELECT COUNT(*) n FROM summary_cache').get().n>0);assert.equal((await factory()).preparationErrors,1);
});
test('a failed process-repair provider call does not discard a valid ordinary summary',async()=>{
 history(1);await scanSessions();controls({repairableProcess:true,failRepair:true});await warm();
 const db=getDb();assert.equal(calls().length,2);assert.equal(db.prepare('SELECT status FROM background_runs').get().status,'completed');
 assert.ok(db.prepare('SELECT COUNT(*) n FROM summary_cache').get().n>0);assert.equal((await factory()).preparationErrors,1);
});
test('Retry re-extracts failed steps for saved chunks and keeps the failed attempt before correction',async()=>{
 history(1);await scanSessions();controls({invalidProcess:true});await warm();const db=getDb();
 const before=db.prepare('SELECT * FROM summary_cache ORDER BY key').all();
 // Originals are read when a model input needs their text: once here for the chunk, and once by the task step that
 // follows. They are not read again around each of the two model calls (that used to make six reads).
 const adapter=require('../dist/evidence-adapter'),readOriginals=adapter.readWorkflowOriginals;let reads=0;
 adapter.readWorkflowOriginals=(...args)=>{reads++;return readOriginals(...args);};
 try{controls({repairableCachedProcess:true});await retryWarm();}finally{adapter.readWorkflowOriginals=readOriginals;}
 assert.equal(reads,2);
 assert.equal(calls().filter(c=>c.task==='prepare_workflow_process').length,2);
 // The separate process call asks the same question as the summary call: the saved repositories and the session's folder.
 for(const call of calls().filter(c=>c.task==='prepare_workflow_process')){assert.deepEqual(call.repositories,[]);assert.equal(call.workspace,root+'/work');}
 assert.equal(db.prepare("SELECT COUNT(*) n FROM process_extractions WHERE status='failed'").get().n,2);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM process_extractions WHERE kind='summary' AND status='completed'").get().n,1);
 assert.deepEqual(db.prepare('SELECT * FROM summary_cache ORDER BY key').all(),before);
});
test('Retry re-extraction preserves summaries, clears the count and runs once per Retry',async()=>{
 history();await scanSessions();controls({invalidProcess:true});await warm();
 const db=getDb(),before=db.prepare('SELECT * FROM summary_cache ORDER BY key').all();
 const failed=db.prepare("SELECT output_json FROM process_extractions WHERE status='failed'").all();
 assert.equal(failed.length,2);assert.ok(failed.every(r=>JSON.parse(r.output_json).failure.message==='Invalid process object fields'));
 assert.equal((await factory()).preparationErrors,2,'each failed chunk counts once');
 controls({});await retryWarm();
 assert.deepEqual(db.prepare('SELECT * FROM summary_cache ORDER BY key').all(),before);
 assert.equal((await factory()).proposals.length,1);assert.equal((await factory()).preparationErrors,0,'re-extracted chunks are no longer counted');
 const count=calls().length;await warm();assert.equal(calls().length,count,'no re-extraction without another Retry');
});
test('Retry re-extraction respects opt-out and current source permissions',async()=>{
 history(1);await scanSessions();controls({invalidProcess:true});await warm();const db=getDb();
 const count=calls().length;
 setAutoSummary(false);retryPreparationErrors();await warmSummaryCache(controller.signal);assert.equal(calls().length,count);
 db.prepare("UPDATE agent_sessions SET included=0 WHERE id='job-0'").run();setAutoSummary(true);
 await warmSummaryCache(controller.signal);assert.equal(calls().length,count);
});
test('source revocation during candidate inference prevents admission and further matching',async()=>{
 history();await scanSessions();controls({taskDelays:{select_workflow_candidates:400}});
 const done=warm();await waitFor(()=>calls().some(c=>c.task==='select_workflow_candidates'));
 getDb().prepare("UPDATE agent_sessions SET included=0 WHERE id='job-0'").run();await done;
 assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,0);assert.equal((await factory()).proposals.length,0);
 const count=calls().length;await warm();assert.equal(calls().length,count);
});
test('uncited originals and unselected dependencies remain required for preparation, not saved display',async()=>{
 history(3);await scanSessions();await warm();const page=await factory();assert.equal(page.proposals.length,2);
 const db=getDb(),row=db.prepare("SELECT source_dependencies_json FROM process_extractions WHERE json_extract(source_dependencies_json,'$.phase')='match' ORDER BY rowid DESC LIMIT 1").get(),deps=JSON.parse(row.source_dependencies_json);
 assert.equal(deps.parents.length,3);assert.ok(!deps.pair.includes(2));
 const task=deps.parents[2],receipt=db.prepare('SELECT r.source_dependencies_json FROM episode_revisions v JOIN episode_reconstructions r ON r.id=v.reconstruction_id WHERE v.episode_id=? AND v.revision=?').get(task.episode,task.revision);
 const parent=db.prepare('SELECT source_dependencies_json FROM process_extractions WHERE id=?').get(JSON.parse(receipt.source_dependencies_json).parents[0].extraction),input=JSON.parse(parent.source_dependencies_json).input;
 db.prepare('UPDATE agent_entries SET active=0 WHERE session_id=? AND entry_id=?').run(input.session,input.evidence[3].entry_id);
 const after=await factory();assert.equal(after.proposals.length,2);assert.equal(after.unavailable,0);for(const proposal of after.proposals)await assert.rejects(require('../dist/factory/discovery').readDiscovery(proposal.id,controller.signal));
});
test('cancelled matching retains accounting and resumes with cached summaries and candidate selection',async()=>{
 history();await scanSessions();controls({taskDelays:{compare_workflow_identity:1000}});
 const done=warm();await waitFor(()=>calls().some(c=>c.task==='compare_workflow_identity'));controller.abort();await done;
 const db=getDb(),before=db.prepare('SELECT * FROM background_runs').get();assert.equal(before.status,'cancelled');assert.equal((await factory()).proposals.length,0);
 const summaries=calls().filter(c=>c.task==='summarize').length,selections=calls().filter(c=>c.task==='select_workflow_candidates').length;
 controller=new AbortController();controls({});await warm();
 assert.equal(db.prepare('SELECT COUNT(*) n FROM background_runs').get().n,1);assert.equal(db.prepare('SELECT invocations FROM background_runs').get().invocations,before.invocations+2+2,'plus two workflow-graph calls');
 assert.equal(calls().filter(c=>c.task==='summarize').length,summaries);assert.equal(calls().filter(c=>c.task==='select_workflow_candidates').length,selections);assert.equal((await factory()).proposals.length,1);
});
test('foreground summarization feeds background learning even when the open conversation holds all pending history',async()=>{
 history();await scanSessions();setAutoSummary(false);
 const sync=store.startConversationSync('workflow-foreground');await generateReply(sync.id,undefined,undefined,{deferHistory:true});
 assert.equal(store.previewSummaryInput().items.length,0);assert.equal(pendingWorkflows(),true);
 assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,0);
 setAutoSummary(true);await warm();assert.equal((await factory()).proposals.length,1);assert.equal(pendingWorkflows(),false);
 const count=calls().length;await warm();assert.equal(calls().length,count);
});
test('workflow comparisons cannot exceed the summarization job invocation allowance',async()=>{
 history();await scanSessions();process.env.DRAKEN_PI_MAX_INVOCATIONS='3';await warm();
 const run=getDb().prepare('SELECT * FROM background_runs ORDER BY id DESC LIMIT 1').get();
 assert.ok(run.invocations<=3);assert.equal(run.status,'interrupted');assert.equal((await factory()).proposals.length,0);
 const count=calls().length;await warm();assert.equal(calls().length,count);
});
test('original-byte changes during leaf inference prevent retaining procedural claims',async()=>{
 history(1);await scanSessions();controls({taskDelays:{summarize:400}});
 const done=warm();await waitFor(()=>calls().some(c=>c.task==='summarize'));
 const file=root+'/sessions/job-0.jsonl';fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('Uncited context','Changed context'));
 await done;const db=getDb();assert.equal(db.prepare("SELECT COUNT(*) n FROM process_extractions WHERE kind='summary' AND status='completed'").get().n,0);
 assert.equal((await factory()).proposals.length,0);
 assert.equal(JSON.parse(db.prepare("SELECT output_json FROM process_extractions WHERE status='failed'").get().output_json).failure.stage,'source_verification');
});
test('failed matching is not automatically retried; explicit preparation retry retains earlier receipts',async()=>{
 history();await scanSessions();controls({failStage:'workflow_match'});await warm();
 const db=getDb(),run=db.prepare('SELECT status,error,failure_events_json FROM background_runs').get();assert.equal(run.status,'completed');
 assert.equal(run.error,'');assert.ok(db.prepare("SELECT error FROM preparation_errors WHERE scope='comparison'").get().error);
 assert.equal(JSON.parse(run.failure_events_json)[0].scope,'comparison');assert.equal((await factory()).learning,'enabled');assert.equal((await factory()).preparationErrors,1);
 const count=calls().length;await warm();assert.equal(calls().length,count);
 controls({});setAutoSummary(true);await warm();assert.equal((await factory()).proposals.length,1);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM process_extractions WHERE status='failed'").get().n,1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM background_runs').get().n,1,'retry retains the existing allowance');
});
test('background preparation learns each shown workflow\'s block graph once, saves a DOT file, and Factory shows it without opening the file',async()=>{
 history();await scanSessions();await warm();
 const db=getDb(),row=db.prepare('SELECT * FROM workflow_graphs').get();assert.equal(row.status,'completed');
 assert.deepEqual(calls().filter(c=>['group_workflow_blocks','draw_workflow_graph'].includes(c.task)).map(c=>[c.task,c.model]),[['group_workflow_blocks','openai/gpt-6-astra'],['draw_workflow_graph','openai/gpt-6-astra']]);
 assert.ok(row.path.startsWith(path.join(root,'state','workflows')+path.sep)&&row.path.endsWith('.dot'));
 const location=(await factory()).proposals[0].location;assert.equal(path.basename(path.dirname(row.path)),`${location.name}-${require('node:crypto').createHash('sha256').update(location.path).digest('hex').slice(0,8)}`,'one folder per repository path');
 const dot=fs.readFileSync(row.path,'utf8');assert.match(dot,/^digraph workflow \{/);assert.equal(row.revision,require('node:crypto').createHash('sha256').update(dot).digest('hex'));
 assert.equal(JSON.parse(row.raw_outputs_json).length,2);assert.ok(JSON.parse(row.counts_json).tasks>=1);
 fs.rmSync(row.path);const count=calls().length,page=await factory(),graph=page.proposals[0].graph;
 assert.equal(graph.status,'ready');assert.deepEqual(graph.value.mainPath,['work']);assert.equal(graph.path,row.path);assert.equal(calls().length,count,'reading Factory makes no model calls');
 controller=new AbortController();await warm();assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_graphs').get().n,1,'a learned graph is not learned again');
});
test('an invalid graph is a recorded preparation failure that waits for Retry',async()=>{
 history();await scanSessions();controls({graphDraw:{start:'work',edges:[{from:'work',to:'work',kind:'main',when:''}]}});await warm();
 const db=getDb();assert.equal(db.prepare('SELECT status FROM workflow_graphs').get().status,'failed');assert.match(db.prepare('SELECT error FROM workflow_graphs').get().error,/main path repeats work|cannot reach done/);
 let page=await factory();assert.equal(page.proposals[0].graph.status,'failed');assert.equal(page.proposals[0].enrichment.status,'ready','independent work continues');assert.equal(page.preparationErrors,1);
 const count=calls().length;controller=new AbortController();controls({});await warm();assert.equal(calls().length,count,'no automatic paid retry');
 controller=new AbortController();await retryWarm();page=await factory();assert.equal(page.proposals[0].graph.status,'ready');
 assert.equal(db.prepare("SELECT retry_state FROM preparation_errors WHERE scope='workflow-graph'").get().retry_state,2);assert.deepEqual(db.prepare('SELECT status FROM workflow_graphs ORDER BY id').all().map(r=>r.status),['failed','completed'],'the failed attempt is kept');
});
// A matched task for an established workflow is a comparison receipt that reuses its identity.
function matchNewTask(proposalId){
 const db=getDb(),{workflowTaskKeys}=require('../dist/factory/display-store'),graph=db.prepare("SELECT task_keys_json FROM workflow_graphs WHERE status='completed' AND workflow_id=? ORDER BY id DESC").get(proposalId);
 const matched=db.prepare("SELECT json_extract(source_dependencies_json,'$.parents[0]') parent FROM process_extractions WHERE id LIKE 'receipt-%'").all().map(r=>JSON.stringify(JSON.parse(r.parent)));
 const known=new Set([...workflowTaskKeys(proposalId),...(graph?JSON.parse(graph.task_keys_json):[]),...matched]);
 const episode=db.prepare("SELECT id episode,revision FROM work_episodes WHERE assembly='reconciled' AND superseded_by IS NULL ORDER BY rowid").all().find(e=>!known.has(JSON.stringify(e)));
 assert.ok(episode,'history has a task outside the workflow');
 db.prepare("INSERT INTO process_extractions(id,kind,input_key,recipe_version,model,status,source_dependencies_json,output_json,created_at) VALUES (?,'comparison','k','r','m','completed',?,?,?)")
  .run('receipt-'+episode.episode.slice(0,8),JSON.stringify({parents:[episode],pair:[0,0]}),JSON.stringify({sameWorkflow:true,assessment:{reuse:proposalId}}),new Date().toISOString());
 return episode;
}
test('a newly matched task that fits the existing blocks keeps the file and revision; only the evidence counts grow',async()=>{
 history(3);await scanSessions();await warm();const db=getDb(),proposal=(await factory()).proposals[0],before=db.prepare("SELECT * FROM workflow_graphs WHERE status='completed' AND workflow_id=?").get(proposal.id);
 const text=fs.readFileSync(before.path,'utf8');matchNewTask(proposal.id);controller=new AbortController();await warm();
 const after=db.prepare("SELECT * FROM workflow_graphs WHERE status='completed' AND workflow_id=? ORDER BY id DESC").get(proposal.id);
 assert.equal(after.kind,'update');assert.equal(after.revision,before.revision);assert.equal(fs.readFileSync(after.path,'utf8'),text,'the workflow file is unchanged');
 assert.equal(JSON.parse(after.counts_json).tasks,JSON.parse(before.counts_json).tasks+1);assert.match(after.reason,/No change/);
 assert.deepEqual(calls().filter(c=>c.task==='place_workflow_tasks').length,1);assert.equal(calls().filter(c=>c.task==='amend_workflow_graph').length,0);
 const count=calls().length;controller=new AbortController();await warm();assert.equal(calls().length,count,'a placed task is not placed again');
});
test('a step keeps a skill only when the history really calls it; a name the model calls a skill without a call is dropped',async()=>{
 const skillsSaved=()=>[...new Set(getDb().prepare("SELECT output_json FROM process_extractions WHERE kind='summary' AND status='completed'").all()
  .flatMap(r=>JSON.parse(r.output_json).fragments.flatMap(f=>f.stages.flatMap(st=>st.skills.map(k=>k.name)))))];
 // The fake summary labels parser-debugging a skill in every chunk; only the session that calls it keeps it.
 history(1);await scanSessions();await warm();assert.deepEqual(skillsSaved(),[],'no call in the history, no skill');
 fs.rmSync(root+'/sessions',{recursive:true});fs.mkdirSync(root+'/sessions');history(1,[],true);await scanSessions();controller=new AbortController();await warm();
 assert.deepEqual(skillsSaved(),['parser-debugging']);
});
test('a newly matched task with a step no block covers gets the smallest change as a new revision with its reason',async()=>{
 history(3,[],true);await scanSessions();await warm();const db=getDb(),proposal=(await factory()).proposals[0],before=db.prepare("SELECT * FROM workflow_graphs WHERE status='completed' AND workflow_id=?").get(proposal.id);
 matchNewTask(proposal.id);
 // The fake leaves every new step unplaced, then assigns them to one added block reached by an optional arrow.
 controls({graphPlaceNone:true,graphAmendBlock:{id:'announce',label:'Announce',instruction:'Tell the team.',external:true,from:'work',when:'The team asked to be told',reason:'One new task ended with an announcement.'}});
 controller=new AbortController();await warm();
 const after=db.prepare("SELECT * FROM workflow_graphs WHERE status='completed' AND workflow_id=? ORDER BY id DESC").get(proposal.id);
 assert.equal(after.kind,'update');assert.notEqual(after.revision,before.revision);assert.equal(after.path,before.path,'same file, new content');assert.equal(after.reason,'One new task ended with an announcement. Added skill parser-debugging to "Announce" (used in 1 new task)','the skill its steps used is added to the new block');
 const dot=fs.readFileSync(after.path,'utf8');assert.match(dot,/announce \[label="Announce", prompt="Tell the team.", draken_external=true, draken_skills="parser-debugging"\]/);assert.match(dot,/work -> announce \[weight=1, draken_optional=true/);
 const page=(await factory()).proposals.find(p=>p.id===proposal.id);assert.deepEqual(page.graph.value.mainPath,['work']);assert.deepEqual(page.graph.outside,[{id:'announce',label:'Announce'}]);assert.match(page.graph.change,/^One new task ended with an announcement\./);
});
test('a hand edit becomes a new revision when a run next loads the file; a broken edit stops the run start with its reason',async()=>{
 history();await scanSessions();await warm();const db=getDb(),proposal=(await factory()).proposals[0],row=db.prepare("SELECT * FROM workflow_graphs WHERE status='completed'").get();
 const {loadRunGraph}=require('../dist/factory/graph-store');
 const edited=fs.readFileSync(row.path,'utf8').replace('label="Do the work"','label="Do the work carefully"');fs.writeFileSync(row.path,edited);
 const loaded=loadRunGraph(proposal.id);assert.equal(loaded.graph.blocks[0].label,'Do the work carefully');assert.equal(loaded.files[0].text,edited);
 const edit=db.prepare("SELECT * FROM workflow_graphs ORDER BY id DESC").get();assert.equal(edit.kind,'edit');assert.equal(edit.reason,'Edited by hand');assert.equal(edit.revision,loaded.revision);
 assert.equal((await factory()).proposals[0].graph.value.blocks[0].label,'Do the work carefully');
 fs.writeFileSync(row.path,edited.replace('start -> work [weight=10]',''));assert.throws(()=>loadRunGraph(proposal.id),/cannot be used: .*start needs exactly one edge/);
 // Calls may never go in a circle: an edit making the block call its own workflow is refused and saves no revision.
 const revisions=db.prepare('SELECT COUNT(*) n FROM workflow_graphs').get().n;
 fs.writeFileSync(row.path,edited.replace('label="Do the work carefully"',`label="Do the work carefully", type="draken.workflow", draken_call="${proposal.id}"`));
 assert.throws(()=>loadRunGraph(proposal.id),/cannot be used: block "Do the work carefully" calls a workflow that leads back to this one/);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_graphs').get().n,revisions);
 fs.rmSync(row.path);assert.throws(()=>loadRunGraph(proposal.id),/Workflow file is missing/);
});
test('Relearn blocks queues a rebuild that relearns from saved tasks into the same file at the next preparation',async()=>{
 history();await scanSessions();await warm();const db=getDb(),proposal=(await factory()).proposals[0],before=db.prepare("SELECT * FROM workflow_graphs WHERE status='completed' AND workflow_id=?").get(proposal.id);
 const {requestGraphRebuild}=require('../dist/factory/graph-store');assert.throws(()=>requestGraphRebuild('f'.repeat(64)),/not found/);
 requestGraphRebuild(proposal.id);assert.equal((await factory()).proposals[0].graph.updating,true);assert.equal(calls().filter(c=>c.task==='group_workflow_blocks').length,1,'requesting starts no work');
 controller=new AbortController();await warm();
 const after=db.prepare("SELECT * FROM workflow_graphs WHERE status='completed' AND workflow_id=? ORDER BY id DESC").get(proposal.id);
 assert.equal(after.kind,'rebuild');assert.equal(after.path,before.path);assert.equal(calls().filter(c=>c.task==='group_workflow_blocks').length,2);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_graph_requests').get().n,0);assert.equal((await factory()).proposals[0].graph.updating,false);
 // A failed rebuild shows as failed, and asking again runs it again.
 requestGraphRebuild(proposal.id);controls({graphDraw:{start:'work',edges:[{from:'work',to:'work',kind:'main',when:''}]}});controller=new AbortController();await warm();
 let graph=(await factory()).proposals[0].graph;assert.equal(graph.updating,false);assert.match(graph.problem,/main path repeats|cannot reach done/);
 const failures=(await factory()).preparationErrors;assert.ok(failures>=1);
 controls({});await new Promise(r=>setTimeout(r,5));requestGraphRebuild(proposal.id);assert.equal((await factory()).proposals[0].graph.updating,true);
 controller=new AbortController();await warm();graph=(await factory()).proposals[0].graph;assert.equal(graph.updating,false);assert.equal(graph.problem,undefined);
 assert.equal(db.prepare("SELECT kind FROM workflow_graphs WHERE status='completed' ORDER BY id DESC").get().kind,'rebuild');
 assert.equal((await factory()).preparationErrors,failures-1,'the replaced failure leaves the count without Retry');
});
test('a hand edit and a new match in the same preparation: the update builds on the edit and is the newest revision',async()=>{
 history(3);await scanSessions();await warm();const db=getDb(),proposal=(await factory()).proposals[0];
 const row=db.prepare("SELECT * FROM workflow_graphs WHERE status='completed' AND workflow_id=?").get(proposal.id);
 fs.writeFileSync(row.path,fs.readFileSync(row.path,'utf8').replace('label="Do the work"','label="Do the work carefully"'));matchNewTask(proposal.id);
 controller=new AbortController();await warm();
 const rows=db.prepare("SELECT kind,task_keys_json,receipts_json,graph_json FROM workflow_graphs WHERE status='completed' AND workflow_id=? ORDER BY id DESC").all(proposal.id);
 assert.deepEqual(rows.map(r=>r.kind),['update','edit','learn']);assert.equal(JSON.parse(rows[0].receipts_json).length,1);
 assert.equal(JSON.parse(rows[0].task_keys_json).length,JSON.parse(rows[1].task_keys_json).length+1);assert.equal(JSON.parse(rows[0].graph_json).blocks[0].label,'Do the work carefully');
 const placed=calls().filter(c=>c.task==='place_workflow_tasks').length;controller=new AbortController();await warm();
 assert.equal(calls().filter(c=>c.task==='place_workflow_tasks').length,placed,'the matched task is not placed again');
});
test('Relearn blocks rebuilds from every saved task: original evidence, tasks placed since, and matches still waiting',async()=>{
 history(4);await scanSessions();await warm();const db=getDb(),proposal=(await factory()).proposals[0];
 const latest=()=>db.prepare("SELECT * FROM workflow_graphs WHERE status='completed' AND workflow_id=? ORDER BY id DESC").get(proposal.id);
 const original=JSON.parse(latest().task_keys_json).length;
 const placed=matchNewTask(proposal.id);controller=new AbortController();await warm();assert.equal(latest().kind,'update');
 const waiting=matchNewTask(proposal.id);
 const {requestGraphRebuild}=require('../dist/factory/graph-store');requestGraphRebuild(proposal.id);
 const before=calls().length;controller=new AbortController();await warm();const rebuilt=latest();
 assert.equal(rebuilt.kind,'rebuild');assert.deepEqual(JSON.parse(rebuilt.task_keys_json).slice(original),[JSON.stringify(placed),JSON.stringify(waiting)]);
 assert.equal(JSON.parse(rebuilt.receipts_json).length,2);assert.equal(JSON.parse(rebuilt.counts_json).tasks,original+2);
 assert.equal(calls().slice(before).find(c=>c.task==='group_workflow_blocks').graph_tasks,original+2,'grouping sees every saved task');
 const placements=calls().filter(c=>c.task==='place_workflow_tasks').length;controller=new AbortController();await warm();
 assert.equal(calls().filter(c=>c.task==='place_workflow_tasks').length,placements,'nothing is placed again after the rebuild');
});

// Repository changes: a cheap model reads new commits for changes to how work is done; matching blocks are corrected.
function gitRepo(){
 const repo=root+'/work',cp=require('node:child_process');fs.mkdirSync(repo,{recursive:true});
 const git=(args,env={})=>cp.execFileSync('git',['-C',repo,...args],{encoding:'utf8',env:{...process.env,...env}});
 git(['init','-q','-b','main']);fs.writeFileSync(repo+'/AGENTS.md','Always write release notes in CHANGELOG.md.\n');fs.writeFileSync(repo+'/app.js','1\n');
 git(['add','-A']);git(['-c','user.name=t','-c','user.email=t@t','commit','-qm','initial']);
 // Later commits are dated after the workflow was learned, as real ones are.
 const commit=(message,files,minutes)=>{for(const [name,text] of Object.entries(files))fs.writeFileSync(repo+'/'+name,text);const at=new Date(Date.now()+minutes*60000).toISOString();
  git(['add','-A']);git(['-c','user.name=t','-c','user.email=t@t','commit','-qm',message],{GIT_COMMITTER_DATE:at,GIT_AUTHOR_DATE:at});return git(['rev-parse','HEAD']).trim();};
 return {repo,commit};
}
test('a commit that changes how work is done corrects the workflow step that relies on it; ordinary commits cost one cheap read and nothing else',async()=>{
 const {repo,commit}=gitRepo();history();await scanSessions();await warm();
 const db=getDb(),proposal=(await factory()).proposals[0];assert.equal(proposal.location.kind,'repository');
 const code=commit('Speed up the parser',{'app.js':'2\n'},5),rule=commit('Release notes are generated now',{'AGENTS.md':'GitHub generates release notes; do not write them by hand.\n'},6);
 const steps=(await factory()).proposals[0].graph.value.blocks;assert.deepEqual(steps.map(b=>b.id),['work']);
 const gs=require('../dist/factory/graph-store');assert.equal((await factory()).proposals[0].graph.notRun,undefined,'never run: nothing is marked');
 gs.recordRunRevision(proposal.id,(await factory()).proposals[0].graph.revision);
 controls({taskOutputs:{read_commit_facts:{1:{commits:[{commit:rule,facts:['AGENTS.md no longer asks for hand-written release notes; GitHub generates them.']}]}},
  match_repository_fact:{1:{changes:[{fact:'F1',step:'S1',reason:'The step writes release notes by hand.'}]}},
  update_workflow_from_repository:{1:{kind:'update',reason:'Release notes are generated by GitHub now.',start:'work',blocks:[{id:'work',label:'Do the work',instruction:'Carry out the workflow steps; GitHub writes the release notes.',external:false}],edges:[{from:'work',to:'done',kind:'main',when:''}],guidance_steps:[]}}}});
 controller=new AbortController();await warm();
 const read=calls().filter(c=>c.task==='read_commit_facts');assert.equal(read.length,1,'one cheap call reads both commits');
 assert.equal(read[0].model,'openai/gpt-6-luna','the cheap model');
 assert.deepEqual(db.prepare('SELECT commit_id FROM repository_commits ORDER BY committed_at').all().map(r=>r.commit_id),[code,rule],'only commits after the workflow was learned');
 const sent=read[0].commits;assert.deepEqual(sent.map(c=>c.commit),[code,rule]);
 assert.deepEqual(sent[0].diffs,[],'code files are named, not sent');assert.deepEqual(sent[0].files,[{status:'M',path:'app.js'}]);
 assert.equal(sent[1].diffs[0].path,'AGENTS.md');assert.match(sent[1].diffs[0].diff,/-Always write release notes/,'instruction files come with their diff');
 const match=calls().filter(c=>c.task==='match_repository_fact');assert.equal(match.length,1,'one cheap call for all new facts and all steps');
 assert.deepEqual(match[0].facts,[{ref:'F1',fact:'AGENTS.md no longer asks for hand-written release notes; GitHub generates them.'}]);assert.deepEqual(match[0].steps.map(x=>[x.ref,x.step]),[['S1','Do the work']]);assert.equal(match[0].model,'openai/gpt-6-luna');
 let graph=(await factory()).proposals[0].graph;assert.deepEqual(graph.pendingChanges,[{fact:'AGENTS.md no longer asks for hand-written release notes; GitHub generates them.',reason:'The step writes release notes by hand.'}]);
 controller=new AbortController();await warm();
 graph=(await factory()).proposals[0].graph;assert.equal(graph.value.blocks[0].instruction,'Carry out the workflow steps; GitHub writes the release notes.');
 assert.equal(graph.change,'After repository changes: Release notes are generated by GitHub now.');assert.equal(graph.pendingChanges,undefined);
 // Changed since its last run: the changed step is marked, until a run uses this version.
 assert.deepEqual(graph.notRun,{added:[],updated:[{id:'work',before:'Carry out the workflow steps.'}],removed:[]});
 gs.recordRunRevision(proposal.id,graph.revision);assert.equal((await factory()).proposals[0].graph.notRun,undefined,'a run of this version clears it');
 assert.equal(calls().filter(c=>c.task==='update_workflow_from_repository').length,1);assert.equal(calls().at(-1).model,'openai/gpt-6-astra');
 assert.match(fs.readFileSync(graph.path,'utf8'),/GitHub writes the release notes/);
 // Nothing new: no more calls. An ordinary commit: one cheap read, no matching, no update.
 const count=calls().length;controller=new AbortController();await warm();assert.equal(calls().length,count);
 commit('Fix a typo',{'app.js':'3\n'},7);controls({});controller=new AbortController();await warm();
 assert.deepEqual(calls().slice(count).map(c=>c.task),['read_commit_facts']);
});
test('a correction that breaks a rule is sent back once with what was wrong; a second bad answer is recorded and the changes stay open',async()=>{
 const {commit}=gitRepo();history();await scanSessions();await warm();
 const rule=commit('Release notes are generated now',{'AGENTS.md':'GitHub generates release notes.\n'},5);
 const answer=instruction=>({kind:'update',reason:'GitHub writes release notes now.',start:'work',blocks:[{id:'work',label:'Do the work',instruction,external:false}],edges:[{from:'work',to:'done',kind:'main',when:''}],guidance_steps:[]});
 const long=answer('Carry out the workflow steps. '+'GitHub writes the release notes. '.repeat(40)),good=answer('Carry out the workflow steps; GitHub writes the release notes.');
 assert.ok(long.blocks[0].instruction.length>1200);
 const facts={read_commit_facts:{1:{commits:[{commit:rule,facts:['AGENTS.md no longer asks for hand-written release notes.']}]}},match_repository_fact:{1:{changes:[{fact:'F1',step:'S1',reason:'The step writes release notes by hand.'}]}}};
 // Both answers break the rule: two calls, no third; the failure is recorded and the workflow keeps its open change and its old text.
 controls({taskOutputs:{...facts,update_workflow_from_repository:{1:long,2:long}}});
 controller=new AbortController();await warm();controller=new AbortController();await warm();
 let updates=calls().filter(c=>c.task==='update_workflow_from_repository');assert.equal(updates.length,2);
 assert.equal(updates[0].previous_answer,undefined);assert.equal(updates[0].problem,undefined);
 assert.equal(updates[1].problem,'Invalid workflow graph: block work instruction must be 1-1200 characters');assert.deepEqual(JSON.parse(updates[1].previous_answer),long,'the rejected answer goes back with the reason');
 assert.deepEqual(updates[1].changes,updates[0].changes,'with the same request');
 let graph=(await factory()).proposals[0].graph;assert.equal(graph.value.blocks[0].instruction,'Carry out the workflow steps.');assert.equal(graph.pendingChanges.length,1);
 const db=getDb();assert.equal(db.prepare("SELECT error FROM preparation_errors WHERE scope='workflow-graph' ORDER BY id DESC").get().error,'Invalid workflow graph: block work instruction must be 1-1200 characters');
 controller=new AbortController();await warm();assert.equal(calls().filter(c=>c.task==='update_workflow_from_repository').length,2,'a failed correction is not repeated on its own');
 // Retry runs it again: the first answer is too long, the second is accepted.
 require('../dist/sync/preparation-errors').retryPreparationErrors();controls({taskOutputs:{update_workflow_from_repository:{3:long,4:good}}});
 controller=new AbortController();await warm();
 updates=calls().filter(c=>c.task==='update_workflow_from_repository');assert.equal(updates.length,4);
 graph=(await factory()).proposals[0].graph;assert.equal(graph.value.blocks[0].instruction,'Carry out the workflow steps; GitHub writes the release notes.');assert.equal(graph.pendingChanges,undefined);
 assert.equal(graph.change,'After repository changes: GitHub writes release notes now.');
});
test('Retry applies a failed repository correction in the same pass that places a new task of that workflow',async()=>{
 const {commit}=gitRepo();history(3);await scanSessions();await warm();const db=getDb(),graphOf=async id=>(await factory()).proposals.find(p=>p.id===id).graph;
 const rule=commit('Release notes are generated now',{'AGENTS.md':'GitHub generates release notes.\n'},5);
 const answer=instruction=>({kind:'update',reason:'GitHub writes release notes now.',start:'work',blocks:[{id:'work',label:'Do the work',instruction,external:false}],edges:[{from:'work',to:'done',kind:'main',when:''}],guidance_steps:[]});
 const long=answer('Carry out the workflow steps. '+'GitHub writes the release notes. '.repeat(40)),good=answer('Carry out the workflow steps; GitHub writes the release notes.');
 controls({taskOutputs:{read_commit_facts:{1:{commits:[{commit:rule,facts:['AGENTS.md no longer asks for hand-written release notes.']}]}},match_repository_fact:{1:{changes:[{fact:'F1',step:'S1',reason:'The step writes release notes by hand.'}]}},
  update_workflow_from_repository:{1:long,2:long}}});
 controller=new AbortController();await warm();controller=new AbortController();await warm();
 const proposal=(await factory()).proposals.find(p=>p.graph.pendingChanges);assert.equal(proposal.graph.pendingChanges.length,1,'the correction failed and the change is open');
 // A new task of the same workflow arrives, then the user presses Retry.
 matchNewTask(proposal.id);controls({taskOutputs:{update_workflow_from_repository:{3:good}}});
 controller=new AbortController();await retryWarm();
 assert.equal(calls().filter(c=>c.task==='place_workflow_tasks').length,1,'the new task is placed');
 const graph=await graphOf(proposal.id);assert.equal(graph.pendingChanges,undefined,'and the correction is applied, not left for a pass that never retries it');
 assert.equal(graph.value.blocks[0].instruction,'Carry out the workflow steps; GitHub writes the release notes.');
 assert.deepEqual(db.prepare("SELECT kind,status FROM workflow_graphs WHERE workflow_id=? ORDER BY id DESC LIMIT 2").all(proposal.id).map(r=>r.status),['completed','completed']);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM preparation_errors WHERE scope='workflow-graph' AND retry_state IN (0,1,3)").get().n,0,'no failure of this workflow is left waiting');
});
test('a repository that no longer does the procedure marks the workflow out of date; it cannot be selected or run',async()=>{
 const {commit}=gitRepo();history();await scanSessions();await warm();const rule=commit('Drop the old process',{'AGENTS.md':'This repository is archived.\n'},5);
 controls({taskOutputs:{read_commit_facts:{1:{commits:[{commit:rule,facts:['The repository is archived; no work is done in it.']}]}},match_repository_fact:{1:{changes:[{fact:'F1',step:'S1',reason:'Nothing is done any more.'}]}},
  update_workflow_from_repository:{1:{kind:'out_of_date',reason:'The repository is archived.'}}}});
 controller=new AbortController();await warm();controller=new AbortController();await warm();
 const p=(await factory()).proposals[0];assert.equal(p.graph.outOfDate,'The repository is archived.');assert.equal(p.graph.pendingChanges,undefined);
 assert.match(p.graph.change,/^Out of date after repository changes/);
});
test('a relearned workflow is checked again against known facts, so an old step a commit removed does not come back unnoticed',async()=>{
 const {commit}=gitRepo();history();await scanSessions();await warm();const db=getDb(),proposal=(await factory()).proposals[0];
 const rule=commit('Release notes are generated now',{'AGENTS.md':'GitHub generates release notes.\n'},5);
 const fixed={kind:'update',reason:'GitHub writes release notes now.',start:'work',blocks:[{id:'work',label:'Do the work',instruction:'Carry out the workflow steps; GitHub writes the release notes.',external:false}],edges:[{from:'work',to:'done',kind:'main',when:''}],guidance_steps:[]};
 const flagged={changes:[{fact:'F1',step:'S1',reason:'The step writes release notes by hand.'}]};
 controls({taskOutputs:{read_commit_facts:{1:{commits:[{commit:rule,facts:['AGENTS.md no longer asks for hand-written release notes.']}]}},match_repository_fact:{1:flagged,2:flagged},update_workflow_from_repository:{1:fixed,2:fixed}}});
 controller=new AbortController();await warm();controller=new AbortController();await warm();
 assert.match((await factory()).proposals[0].graph.value.blocks[0].instruction,/GitHub writes/);
 // Relearn blocks learns from the same old tasks: the old instruction is back, in a new revision. It is checked against the known fact again.
 require('../dist/factory/graph-store').requestGraphRebuild(proposal.id);controller=new AbortController();await warm();
 assert.equal((await factory()).proposals[0].graph.value.blocks[0].instruction,'Carry out the workflow steps.');
 const second=calls().filter(c=>c.task==='match_repository_fact')[1];assert.deepEqual(second.facts,[{ref:'F1',fact:'AGENTS.md no longer asks for hand-written release notes.'}],'all known facts against the new revision');
 assert.equal((await factory()).proposals[0].graph.pendingChanges.length,1);assert.equal(require('../dist/factory/repository-changes').pendingFactMatches(),false,'waiting for its correction, it is not matched again');
 controller=new AbortController();await warm();assert.match((await factory()).proposals[0].graph.value.blocks[0].instruction,/GitHub writes/);
 assert.equal(calls().filter(c=>c.task==='match_repository_fact').length,2);
 assert.equal(calls().filter(c=>c.task==='read_commit_facts').length,1,'the commit itself is read once');
});
test('a failed commit read waits for Retry: new commits do not make it a new paid attempt, and no empty preparation runs start',async()=>{
 const {commit}=gitRepo();history();await scanSessions();await warm();const db=getDb();
 commit('Change the build',{'package.json':'{"scripts":{"build":"tsc"}}\n'},5);controls({taskOutputs:{read_commit_facts:{1:'not json'}}});
 controller=new AbortController();await warm();assert.equal(calls().filter(c=>c.task==='read_commit_facts').length,1);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM preparation_errors WHERE scope='repository-commits'").get().n,1);
 const runs=db.prepare('SELECT COUNT(*) n FROM background_runs').get().n;
 commit('Another change',{'package.json':'{"scripts":{"build":"tsc -b"}}\n'},6);controller=new AbortController();await warm();
 assert.equal(calls().filter(c=>c.task==='read_commit_facts').length,1,'not repeated by itself');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM background_runs').get().n,runs,'nothing to do, so no run starts');
 controls({taskOutputs:{read_commit_facts:{2:{commits:[]}}}});require('../dist/sync/preparation-errors').retryPreparationErrors();
 controller=new AbortController();await warm();assert.equal(calls().filter(c=>c.task==='read_commit_facts').length,2,'Retry reads them');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM repository_commits').get().n,2);
});
