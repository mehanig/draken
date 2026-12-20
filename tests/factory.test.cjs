const {test,beforeEach,afterEach}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {getDb,closeDb}=require('../dist/db/schema');
const {frozenEvidence}=require('./fixtures/source-entry.cjs');
const {examples}=require('./fixtures/workflow-identity-cases.cjs');
const {saveSummaryProcess,readProcessParent,learningInputKey,workflowComparisonPayload,COMPARISON_FORMAT}=require('../dist/factory/learning-store');
const {CONTRACT_MATCH_PROMPT,decideContractMatch}=require('../dist/workflow-learning');
const {digest}=require('../dist/sync/normalize');
const {readFactory}=require('../dist/factory/service');
const {readDiscovery}=require('../dist/factory/discovery');
const {saveWorkflowDisplay,saveMissingWorkflowDisplays}=require('../dist/factory/display-store');
async function storedButNotValidEvidence(){const result=await readFactory(undefined,signal());assert.equal(result.proposals.length,1);assert.equal(result.unavailable,0);await assert.rejects(readDiscovery(result.proposals[0].id,signal()));}
const {createApp}=require('../dist/server');
let dir,db,prior,server;
const signal=()=>new AbortController().signal;
beforeEach(()=>{
 closeDb();dir=fs.mkdtempSync(path.join(os.tmpdir(),'factory-'));prior={...process.env};
 Object.assign(process.env,{DRAKEN_DATA_DIR:dir,DRAKEN_PI_SESSIONS_DIR:path.join(dir,'sessions'),DRAKEN_NO_AUTH:'true',DRAKEN_HOST:'127.0.0.1',DRAKEN_PI_BIN:'/no-provider',DRAKEN_USERNAME:'test',DRAKEN_PASSWORD:'test-password',DRAKEN_JWT_SECRET:'factory-test-secret'});db=getDb();fs.mkdirSync(path.join(dir,'work'));
});
afterEach(async()=>{if(server){await new Promise(r=>server.close(r));server=undefined;}closeDb();for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);fs.rmSync(dir,{recursive:true,force:true});});
async function seed(locations=[]){
 const c=examples()[0],parents=[];
 for(const [i,side] of [c.left,c.right].entries()){
  const session='episode-'+i,records=[...side.records,{ref:'X',role:'toolResult',text:'Uncited dependency'}];
  const pointers=records.map(r=>frozenEvidence(db,path.join(dir,'sessions'),r.text,{ref:r.ref,session,cwd:locations[i]||path.join(dir,'work'),role:r.role,timestamp:'2020-01-02T00:00:00.000Z'}));
  const refs={U:'S1',I:'S2',O:'S3'};
  function remap(v,key){if(Array.isArray(v))return v.map(x=>typeof x==='string'&&['refs','triggerRefs','outcomeRefs'].includes(key)?refs[x]:remap(x,key));if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,remap(x,k)]));return v;}
  saveSummaryProcess('parent-'+i,'fake/model',{table:'sync_runs',id:1},JSON.stringify({session,workspace:locations[i]||path.join(dir,'work'),evidence:pointers,background:[]}),{summary:'Saved process',fragments:[remap(side.fragment,'')],limitations:[]},pointers.map(p=>p.source_key),records.map(r=>r.role),new Set());
  const row=db.prepare("SELECT id FROM process_extractions WHERE json_extract(source_dependencies_json,'$.leaf')=?").get('parent-'+i);
  parents.push({extraction:row.id,fragment:'example'});
 }
 const sides=[];for(const parent of parents)sides.push(await readProcessParent(parent,signal()));
 const model='fake/model',recipe=digest(CONTRACT_MATCH_PROMPT),id=digest('Factory fixture');
 const assessment={relation:'same_workflow_candidate',workflow:{purpose:'Repair a parser defect',method:['Reproduce the defect with a failing regression test','Correct the parser and run the regression and compatibility tests'],appliesWhen:'A parser defect must be fixed without changing the documented format'},stagePairs:[{left:'S1',right:'S1'},{left:'S2',right:'S2'}],reason:'Same purpose and method',limitations:[]};
 const decision=decideContractMatch(assessment,sides.map(s=>s.input));
 const deps={format:COMPARISON_FORMAT,phase:'match',parents,identities:sides.map(s=>s.identity),pair:[0,1],location:sides[0].location},payload=workflowComparisonPayload(sides.map(s=>s.input));
 db.prepare("INSERT INTO process_extractions(id,kind,input_key,recipe_version,model,status,source_dependencies_json,output_json,created_at) VALUES (?,'comparison',?,?,?,'completed',?,?,?)")
  .run(id,learningInputKey(deps,payload,model),recipe,model,JSON.stringify(deps),JSON.stringify(decision),new Date().toISOString());
 saveWorkflowDisplay({id,model,createdAt:new Date().toISOString(),location:sides[0].location,decision,evidence:sides.map(s=>s.input)});
 return {id,parents};
}
test('Factory reads stored proposals without syncs, provider calls or new work',async()=>{
 await seed();const before=db.prepare('SELECT COUNT(*) n FROM process_extractions').get().n;
 const result=await readFactory(undefined,signal());assert.equal(result.learning,'enabled');assert.equal(result.proposals.length,1);assert.equal(result.proposals[0].decision.sameWorkflow,true);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM process_extractions').get().n,before);
 for(const table of ['syncs','sync_runs','background_runs'])assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n,0);
 assert.equal(result.proposals[0].location.path,path.join(dir,'work'));
 assert.equal(result.proposals[0].location.kind,'folder');
 assert.ok(!JSON.stringify(result).includes(path.join(dir,'sessions')));
});
test('display migration uses stored results and repeated page reads neither read originals nor write data',async()=>{
 const {id}=await seed();db.prepare('UPDATE workflow_discoveries SET display_json=NULL WHERE id=?').run(id);fs.rmSync(path.join(dir,'sessions'),{recursive:true});saveMissingWorkflowDisplays();
 const original=fs.readFileSync;let reads=0;fs.readFileSync=(...args)=>{reads++;throw Error('Factory must read the database only')};
 try{const changes=db.prepare('SELECT total_changes() n').get().n;for(let i=0;i<3;i++)assert.equal((await readFactory(undefined,signal())).proposals.length,1);assert.equal(reads,0);assert.equal(db.prepare('SELECT total_changes() n').get().n,changes);}finally{fs.readFileSync=original;}
 assert.equal((await readDiscovery(id,signal())).id,id);
});
test('enrichment rejects uncited source revocation after its accounted planning callback',async()=>{
 const {readDiscovery}=require('../dist/factory/discovery'),{proposeEnrichment}=require('../dist/factory-enrichment');const {id}=await seed(),d=await readDiscovery(id,signal());let calls=0;
 await assert.rejects(proposeEnrichment(d,{assertCurrent:async s=>{if((await readDiscovery(id,s)).revision!==d.revision)throw Error('Changed');},ask:async()=>{calls++;db.prepare("UPDATE agent_entries SET active=0 WHERE session_id='episode-0' AND entry_id='4'").run();return '{}';}},signal()));assert.equal(calls,1);
});
test('Factory reads pending workflows without inference; preparation persists reusable source/policy-scoped enrichment',async()=>{
 const {id}=await seed(),{readDiscovery}=require('../dist/factory/discovery'),{prepareEnrichment,requireEnrichment}=require('../dist/factory/enrichment'),{sessionPlan}=require('../dist/factory-enrichment');
 const d=await readDiscovery(id,signal());assert.equal((await readFactory(undefined,signal())).proposals[0].enrichment.status,'pending');assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_enrichments').get().n,0);let calls=0;
 const ask=async()=>{calls++;return JSON.stringify(require('./fixtures/workflow-enrichment.cjs')(d).guidance);};const saved=await prepareEnrichment(id,{table:'background_runs',id:0},'fixture',ask,signal());
 assert.deepEqual(await readDiscovery(id,signal()),d);assert.deepEqual((await readFactory(undefined,signal())).proposals[0].enrichment.value,saved);
 assert.deepEqual(await prepareEnrichment(id,{table:'background_runs',id:1},'another-model',ask,signal()),saved);assert.equal(calls,1);
 for(const task of ['Fix integers','Fix escaped strings'])assert.deepEqual(sessionPlan(d,task,d.locationKey,await requireEnrichment(id,signal())).enrichment,saved);
 assert.equal(calls,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_enrichments').get().n,1);
 db.prepare("UPDATE workflow_enrichments SET policy_version='old-policy'").run();assert.equal((await readFactory(undefined,signal())).proposals[0].enrichment.status,'pending','the page says what a run would find');await assert.rejects(requireEnrichment(id,signal()),/not ready/);
});
test('invalid enrichment retains the paid output and needs explicit retry; background does not retry it',async()=>{
 const {id}=await seed(),{readDiscovery}=require('../dist/factory/discovery'),{prepareEnrichment,prepareDiscoveredEnrichments}=require('../dist/factory/enrichment');let calls=0;
 await assert.rejects(prepareEnrichment(id,{table:'background_runs',id:0},'fixture',async()=>{calls++;return '{"steps":[]}';},signal()),/enrichment/);
 assert.equal(db.prepare('SELECT raw_output FROM workflow_enrichments').get().raw_output,'{"steps":[]}');assert.equal((await readFactory(undefined,signal())).proposals[0].enrichment.status,'failed');
 const d=await readDiscovery(id,signal()),ask=async()=>{calls++;return JSON.stringify(require('./fixtures/workflow-enrichment.cjs')(d).guidance);};
 await prepareDiscoveredEnrichments(1,'fixture',ask,signal());await assert.rejects(prepareEnrichment(id,{table:'background_runs',id:1},'fixture',ask,signal()),/explicit/);assert.equal(calls,1);
 await prepareEnrichment(id,{table:'background_runs',id:1},'fixture',ask,signal(),true);assert.equal(calls,2);assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_enrichments').get().n,2);
});
function enrichmentOwners() {
 const now=new Date().toISOString();
 const sync=Number(db.prepare('INSERT INTO syncs(created_at) VALUES (?)').run(now).lastInsertRowid);
 const chat=Number(db.prepare("INSERT INTO sync_runs(sync_id,summary_model,final_model,max_invocations,total_entries,started_at) VALUES (?,'fixture/summary','fixture/final',1,0,?)").run(sync,now).lastInsertRowid);
 const background=Number(db.prepare("INSERT INTO background_runs(summary_model,final_model,max_invocations,total_entries,started_at,input_key,status) VALUES ('fixture/summary','fixture/final',1,0,?,'unrelated-preparation','failed')").run(now).lastInsertRowid);
 assert.equal(chat,background,'exercise overlapping IDs in the two accounting tables');
 return {chat,background};
}
test('enrichment belongs to the existing sync owner, not a background job with the same ID',async()=>{
 const {id}=await seed(),{chat,background}=enrichmentOwners();
 const {readDiscovery}=require('../dist/factory/discovery'),{prepareEnrichment,savedEnrichment}=require('../dist/factory/enrichment');
 const discovery=await readDiscovery(id,signal()),before=db.prepare('SELECT * FROM background_runs WHERE id=?').get(background);
 let calls=0;
 const saved=await prepareEnrichment(id,{table:'sync_runs',id:chat},'fixture/final',async()=>{
  calls++;assert.equal(savedEnrichment(discovery).status,'running');
  assert.deepEqual(db.prepare('SELECT run_table,run_id FROM workflow_enrichments').get(),{run_table:'sync_runs',run_id:chat});
  return JSON.stringify(require('./fixtures/workflow-enrichment.cjs')(discovery).guidance);
 },signal());
 assert.equal(calls,1);assert.deepEqual(savedEnrichment(discovery).value,saved);
 assert.deepEqual(db.prepare('SELECT * FROM background_runs WHERE id=?').get(background),before);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM background_runs').get().n,1);
});
test('sync enrichment uses the existing final-model allowance and does not pay twice for saved guidance',async()=>{
 const {id}=await seed(),{chat}=enrichmentOwners(),{prepareEnrichment}=require('../dist/factory/enrichment'),{modelCall}=require('../dist/sync/model-call');
 const fake=path.join(dir,'pi');fs.copyFileSync(path.join(__dirname,'fixtures/fake-pi.cjs'),fake);fs.chmodSync(fake,0o700);
 process.env.DRAKEN_PI_BIN=fake;process.env.DRAKEN_TEST_CALL_LOG=path.join(dir,'calls.jsonl');
 const models={summary:'fixture/summary',final:'fixture/final',max_invocations:1},owner={table:'sync_runs',id:chat};
 const ask=(payload,system)=>modelCall(payload,system,{models,runId:chat,final:true,signal:signal()});
 const saved=await prepareEnrichment(id,owner,models.final,ask,signal());
 assert.deepEqual(await prepareEnrichment(id,owner,models.final,ask,signal()),saved);
 const run=db.prepare('SELECT invocations,metrics_json FROM sync_runs WHERE id=?').get(chat),metrics=JSON.parse(run.metrics_json);
 assert.equal(run.invocations,1);assert.equal(metrics.length,1);assert.equal(metrics[0].model,models.final);assert.equal(metrics[0].task,'enrich_workflow');assert.equal(metrics[0].status,'completed');
 assert.equal(fs.readFileSync(process.env.DRAKEN_TEST_CALL_LOG,'utf8').trim().split('\n').length,1);
 db.prepare("UPDATE workflow_enrichments SET policy_version='previous-policy'").run();
 await assert.rejects(prepareEnrichment(id,owner,models.final,ask,signal()),/Invocation budget/);
 assert.equal(db.prepare('SELECT invocations FROM sync_runs WHERE id=?').get(chat).invocations,1);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM workflow_enrichments WHERE status='failed'").get().n,1);
 assert.equal(fs.readFileSync(process.env.DRAKEN_TEST_CALL_LOG,'utf8').trim().split('\n').length,1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM background_runs').get().n,1);
});
test('stopped sync ownership cannot be mistaken for an active background enrichment',async()=>{
 const {id}=await seed(),{chat,background}=enrichmentOwners(),{readDiscovery}=require('../dist/factory/discovery'),{prepareEnrichment,savedEnrichment}=require('../dist/factory/enrichment');
 const discovery=await readDiscovery(id,signal()),controller=new AbortController();
 await assert.rejects(prepareEnrichment(id,{table:'sync_runs',id:chat},'fixture',async()=>{
  db.prepare("UPDATE sync_runs SET status='cancelled' WHERE id=?").run(chat);
  db.prepare("UPDATE background_runs SET status='running' WHERE id=?").run(background);
  assert.equal(savedEnrichment(discovery).status,'failed');
  controller.abort();return JSON.stringify(require('./fixtures/workflow-enrichment.cjs')(discovery).guidance);
 },controller.signal));
 const row=db.prepare('SELECT status,raw_output,run_table,run_id FROM workflow_enrichments').get();
 assert.equal(row.status,'cancelled');assert.ok(row.raw_output);assert.equal(row.run_table,'sync_runs');assert.equal(row.run_id,chat);
 assert.equal(savedEnrichment(discovery).status,'failed');
});
test('sync-owned enrichment retains invalid paid output and cannot bypass source revocation',async()=>{
 const {id}=await seed(),{chat}=enrichmentOwners(),{prepareEnrichment}=require('../dist/factory/enrichment');
 const owner={table:'sync_runs',id:chat};let calls=0;
 await assert.rejects(prepareEnrichment(id,owner,'fixture',async()=>{calls++;return '{"steps":[]}';},signal()),/enrichment/);
 assert.equal(db.prepare('SELECT raw_output FROM workflow_enrichments').get().raw_output,'{"steps":[]}');
 await assert.rejects(prepareEnrichment(id,owner,'fixture',async()=>{calls++;return '{}';},signal()),/explicit/);
 assert.equal(calls,1);
 await assert.rejects(prepareEnrichment(id,owner,'fixture',async()=>{
  calls++;db.prepare("UPDATE agent_entries SET active=0 WHERE session_id='episode-0' AND entry_id='4'").run();return '{}';
 },signal(),true));
 assert.equal(calls,2);await storedButNotValidEvidence();
 assert.equal(db.prepare("SELECT COUNT(*) n FROM workflow_enrichments WHERE status='failed'").get().n,2);
});
test('saved workflows do not depend on filesystem metadata after preparation',async()=>{
 const {id}=await seed(),before=await readDiscovery(id,signal());require('node:child_process').execFileSync('git',['init','-q',path.join(dir,'work')]);assert.deepEqual(await readDiscovery(id,signal()),before);
});
test('revoking an uncited original affects preparation, not the saved display',async()=>{
 await seed();db.prepare("UPDATE agent_entries SET active=0 WHERE session_id='episode-0' AND entry_id='4'").run();await storedButNotValidEvidence();
});
test('saved comparisons do not require replaying their old recipe or input fingerprint',async()=>{
 const {id}=await seed(),before=await readDiscovery(id,signal());db.prepare("UPDATE process_extractions SET input_key='old-input',recipe_version='old-recipe' WHERE id=?").run(id);assert.deepEqual(await readDiscovery(id,signal()),before);
});
test('session exclusion prevents new evidence use without deleting the saved workflow',async()=>{
 await seed();db.prepare("UPDATE agent_sessions SET included=0 WHERE id='episode-1'").run();await storedButNotValidEvidence();
});
test('saved workflow reads do not reopen originals to compare unchanged records',async()=>{
 const {id}=await seed(),before=await readDiscovery(id,signal());const read=fs.readFileSync;fs.readFileSync=()=>{throw Error('No original reads for a prepared workflow');};
 try{assert.deepEqual(await readDiscovery(id,signal()),before);}finally{fs.readFileSync=read;}
});
test('stored display ignores legacy external paths while preparation rejects them',async()=>{
 const {id}=await seed();db.prepare('UPDATE process_extractions SET source_dependencies_json=? WHERE id=?').run(JSON.stringify({sources:[{kind:'historical',store:'/external.sqlite'}]}),id);
 await storedButNotValidEvidence();
});
test('Factory rejects invalid cursors and cancellation without returning content',async()=>{
 for(const cursor of [0,-1,NaN,1.5])await assert.rejects(readFactory(cursor,signal()),/cursor/);
 const c=new AbortController();c.abort();await assert.rejects(readFactory(undefined,c.signal));
});
test('saved workspace results and logs remain readable without revisiting original evidence',async()=>{
 require('node:child_process').execFileSync('git',['init','-q',path.join(dir,'work')]);const {id}=await seed();const {readDiscovery}=require('../dist/factory/discovery');const {readWorkspaces,workspaceLog,startWorkspace}=require('../dist/factory/workspace');const discovery=await readDiscovery(id,signal());
 require('../dist/factory/repositories').saveRepository({path:path.join(dir,'work')});Object.assign(process.env,{DRAKEN_DOCKER_BIN:'/not-called',DRAKEN_DOCKER_HOST:'unix:///not-called',DRAKEN_FACTORY_PI_SDK:__filename,DRAKEN_PI_FINAL_MODEL:'fixture/test'});
 await assert.rejects(startWorkspace({requestId:'22345678-1234-4234-8234-123456789abc',ref:'HEAD',workflowId:id,inputs:{}},'fixture-token'),/enrichment is not ready/);
 assert.equal(fs.existsSync(path.join(dir,'factory-workspaces')),false);
 const enrichment=await require('../dist/factory/enrichment').prepareEnrichment(id,{table:'background_runs',id:0},'fixture',async()=>JSON.stringify(require('./fixtures/workflow-enrichment.cjs')(discovery).guidance),signal()),task=require('../dist/factory-enrichment').workflowRequest(enrichment,{}).task;
 await assert.rejects(startWorkspace({requestId:'32345678-1234-4234-8234-123456789abc',ref:'HEAD',workflowId:id,inputs:{}},'fixture-token'),/blocks are not learned yet/);
 const graph=require('./fixtures/workflow-graph.cjs').single(),dot=require('../dist/workflow-learning').renderGraphDot(graph,{label:'Fixture',workflowId:id}),graphFile=path.join(dir,'fixture.dot');fs.writeFileSync(graphFile,dot);
 db.prepare("INSERT INTO workflow_graphs(workflow_id,kind,recipe_version,model,run_id,status,graph_json,counts_json,path,revision,created_at) VALUES (?,'learn','r','m',0,'completed',?,?,?,?,?)")
  .run(id,JSON.stringify(graph),JSON.stringify({tasks:1,transitions:[],starts:{complete:{},incomplete:{}},ends:{complete:{},incomplete:{}}}),graphFile,digest(dot),new Date().toISOString());
 const requestId='12345678-1234-4234-8234-123456789abc',run=path.join(dir,'factory-workspaces',requestId);fs.mkdirSync(path.join(run,'work'),{recursive:true});
 fs.writeFileSync(path.join(run,'request.json'),JSON.stringify({id:requestId,ref:'HEAD',propose:false,workflowId:id,revision:discovery.revision,task,inputs:{},location:discovery.locationKey,createdAt:new Date().toISOString()}));
 fs.writeFileSync(path.join(run,'work/result.json'),JSON.stringify({status:'completed',modelCalls:2,sessionId:'fixture'}));fs.writeFileSync(path.join(run,'work/events.jsonl'),JSON.stringify({type:'stage-result',name:'Test',code:0,stdout:'Verified fixture output'})+'\n');
 fs.mkdirSync(path.join(run,'work/agent'));fs.writeFileSync(path.join(run,'work/agent/enrichment.json'),JSON.stringify({guidance:{review:['Private task review']},requirements:['Do not publish']}));
 assert.equal((await readWorkspaces()).runs[0].workflowId,id);assert.match((await workspaceLog(requestId)).text,/fixture output/);assert.match((await workspaceLog(requestId)).text,/Private task review/);
 // Requests saved before the limit became optional ran with 16 calls.
 require('../dist/factory/workspace').saveExecutionSettings({maxCalls:16});
 assert.equal((await startWorkspace({requestId,ref:'HEAD',workflowId:id,inputs:{}},'fixture-token')).id,requestId);
 await assert.rejects(startWorkspace({requestId,ref:'HEAD',workflowId:id,inputs:{task:'A different task'}},'fixture-token'),/Unexpected workflow input/);
 await assert.rejects(startWorkspace({requestId,ref:'HEAD',workflowId:id,task:'A different task'},'fixture-token'),/request ID/);
 require('../dist/factory/workspace').saveExecutionSettings({maxCalls:24});assert.equal((await readWorkspaces()).maxCalls,24);
 await assert.rejects(startWorkspace({requestId,ref:'HEAD',workflowId:id,inputs:{}},'fixture-token'),/already used/);
 // Continuing a run needs its saved changes and starts on its commit.
 const next='42345678-1234-4234-8234-123456789abc';
 await assert.rejects(startWorkspace({requestId:next,ref:'HEAD',workflowId:id,inputs:{},continueFrom:'not-a-run'},'fixture-token'),/Invalid run to continue/);
 await assert.rejects(startWorkspace({requestId:next,ref:'HEAD',workflowId:id,inputs:{},continueFrom:requestId},'fixture-token'),/no saved changes/);
 fs.writeFileSync(path.join(run,'work/changes.patch'),'diff');fs.writeFileSync(path.join(run,'work/source.json'),JSON.stringify({commit:'c'.repeat(40)}));
 await assert.rejects(startWorkspace({requestId:next,ref:'HEAD',workflowId:id,inputs:{},continueFrom:requestId},'fixture-token'),/starts on the commit of the run it continues/);
 assert.equal(fs.existsSync(path.join(dir,'factory-workspaces',next)),false,'nothing was started');
 fs.rmSync(path.join(run,'work/changes.patch'));fs.rmSync(path.join(run,'work/source.json'));
 require('../dist/factory/workspace').saveExecutionSettings({maxCalls:16});
 await assert.rejects(startWorkspace({requestId,ref:'HEAD',workflowId:id,inputs:{}}),/authenticated/);
 db.prepare("UPDATE agent_entries SET active=0 WHERE session_id='episode-0' AND entry_id='4'").run();assert.equal((await readWorkspaces()).runs.length,1);assert.match((await workspaceLog(requestId)).text,/fixture output/);await assert.rejects(readDiscovery(id,signal()));
 for(const table of ['sync_runs','background_runs'])assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n,0);
});
test('execution settings persist and reject invalid call allowances',async()=>{
 const {saveExecutionSettings,readWorkspaces}=require('../dist/factory/workspace');
 assert.equal((await readWorkspaces()).maxCalls,null,'no limit by default');
 for(const value of [0,-1,1.5,'32',undefined])assert.throws(()=>saveExecutionSettings({maxCalls:value}),/whole number/);
 assert.throws(()=>saveExecutionSettings({maxCalls:32,extra:true}),/Send maxCalls, parallelRuns and\/or thinking\./);
 saveExecutionSettings({maxCalls:120});assert.equal((await readWorkspaces()).maxCalls,120);assert.equal(db.prepare("SELECT value FROM sync_settings WHERE key='factory_max_calls'").get().value,'120');
 saveExecutionSettings({maxCalls:null});assert.equal((await readWorkspaces()).maxCalls,null);assert.equal(db.prepare("SELECT value FROM sync_settings WHERE key='factory_max_calls'").get(),undefined);
 // Runs at the same time: 12 unless set; whole numbers from 1 to 100.
 assert.equal((await readWorkspaces()).parallelRuns,12);
 for(const value of [0,101,2.5,'3'])assert.throws(()=>saveExecutionSettings({parallelRuns:value}),/1 to 100/);
 saveExecutionSettings({parallelRuns:3});assert.equal((await readWorkspaces()).parallelRuns,3);assert.equal((await readWorkspaces()).maxCalls,null,'the call limit is unchanged');
 saveExecutionSettings({maxCalls:40,parallelRuns:4});assert.deepEqual([(await readWorkspaces()).maxCalls,(await readWorkspaces()).parallelRuns],[40,4],'both in one save');
 // How much a run's model thinks before it acts: medium unless set.
 assert.equal((await readWorkspaces()).thinking,'medium');
 for(const value of ['none','HIGH','',3,null])assert.throws(()=>saveExecutionSettings({thinking:value}),/Thinking must be one of: off, low, medium, high\./);
 for(const value of ['off','low','high','medium']){saveExecutionSettings({thinking:value});assert.equal((await readWorkspaces()).thinking,value);}
 assert.deepEqual([(await readWorkspaces()).maxCalls,(await readWorkspaces()).parallelRuns],[40,4],'the other settings are unchanged');
 db.prepare("UPDATE sync_settings SET value='loud' WHERE key='factory_thinking'").run();assert.equal((await readWorkspaces()).thinking,'medium','a saved value that is not a level is not used');
});
test('run places: runs in progress and runs without a confirmed cleanup each hold one; a start beyond the limit is refused',()=>{
 const {claimFactoryExecution}=require('../dist/factory/execution-owner'),root=path.join(dir,'factory-workspaces');
 const run=(n,files)=>{const d=path.join(root,`${String(n).padStart(8,'0')}-0000-4000-8000-000000000000`);fs.mkdirSync(path.join(d,'work'),{recursive:true});fs.writeFileSync(path.join(d,'request.json'),'{}');for(const [f,v] of Object.entries(files))fs.writeFileSync(path.join(d,f),JSON.stringify(v));};
 run(1,{'work/result.json':{status:'completed'}});run(2,{'exit.json':{code:0}});
 run(3,{});run(4,{'exit.json':{code:null},'work/resources.json':{}});
 assert.throws(()=>claimFactoryExecution('a',2),/All run places are in use/,'one going, one not cleaned up: 2 of 2 held');
 const release=claimFactoryExecution('a',3);assert.throws(()=>claimFactoryExecution('b',3),/All run places are in use/);
 release();const again=claimFactoryExecution('b',3);again();
});
test('execution refuses invalid input, unauthenticated starts and unknown cancellations',async()=>{
 const {startWorkspace,cancelWorkspace}=require('../dist/factory/workspace');
 await assert.rejects(startWorkspace({requestId:'../../escape',ref:'HEAD'}),/request ID/);
 assert.throws(()=>cancelWorkspace('../../escape'),/Invalid/);
 assert.throws(()=>cancelWorkspace('12345678-1234-4234-8234-123456789abc'),/no longer running/);
 assert.equal(fs.existsSync(path.join(dir,'factory-workspaces')),false);
});
test('Factory API uses existing authentication, same-origin and no-store policy; GET starts no work',async()=>{
 server=createApp().listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url=`http://127.0.0.1:${server.address().port}/api/factory`;
 const response=await fetch(url);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.deepEqual((await response.json()).proposals,[]);
 assert.equal((await fetch(url+'?before=invalid')).status,400);
 assert.equal((await fetch(url,{headers:{Origin:'https://other.example'}})).status,403);
 assert.equal((await fetch(url+'/workspaces')).status,200);
 assert.equal((await fetch(url+'/workspaces/settings',{method:'POST',headers:{Origin:'https://other.example','Content-Type':'application/json'},body:'{"maxCalls":32}'})).status,403);
 assert.equal((await fetch(url+'/'+'a'.repeat(64)+'/enrichment',{method:'POST',headers:{Origin:'https://other.example','Content-Type':'application/json'},body:'{}'})).status,403);
 assert.equal((await fetch(url+'/workspaces',{method:'POST',headers:{Origin:'https://other.example','Content-Type':'application/json'},body:'{}'})).status,403);
 process.env.DRAKEN_NO_AUTH='false';assert.equal((await fetch(url)).status,401);
 assert.equal((await fetch(url+'/'+'a'.repeat(64)+'/enrichment',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
 assert.equal((await fetch(url+'/workspaces')).status,401);
 assert.equal((await fetch(url+'/workspaces/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"maxCalls":32}'})).status,401);
 assert.equal((await fetch(url+'/workspaces',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM background_runs').get().n,0);
});
test('the Runs list shows every run of the repository newest first by workflow name; one run opens with its block results',async()=>{
 require('node:child_process').execFileSync('git',['init','-q',path.join(dir,'work')]);const {id}=await seed();const {readRuns,readRun}=require('../dist/factory/workspace');
 require('../dist/factory/repositories').saveRepository({path:path.join(dir,'work')});Object.assign(process.env,{DRAKEN_DOCKER_BIN:'/not-called',DRAKEN_DOCKER_HOST:'unix:///not-called'});
 const repo=fs.realpathSync(path.join(dir,'work')),purpose=(await readFactory(undefined,signal())).proposals[0].decision.assessment.workflow.purpose;
 const make=(n,extra={})=>{const runId=`${String(n).padStart(8,'0')}-0000-4000-8000-000000000000`,run=path.join(dir,'factory-workspaces',runId);fs.mkdirSync(path.join(run,'work/agent'),{recursive:true});
  fs.writeFileSync(path.join(run,'request.json'),JSON.stringify({id:runId,ref:'main',workflowId:id,location:'key',repository:repo,createdAt:new Date(Date.UTC(2026,0,1,0,n)).toISOString(),allow:['publish'],...extra}));
  fs.writeFileSync(path.join(run,'work/result.json'),JSON.stringify({status:'completed',modelCalls:3}));return runId;};
 const ids=Array.from({length:22},(_,n)=>make(n+1));make(30,{repository:'/elsewhere',workflowId:undefined});
 const first=await readRuns();assert.equal(first.runs.length,20);assert.equal(first.runs[0].id,ids[21]);assert.equal(first.runs[0].workflowName,purpose);assert.ok(first.next);
 const second=await readRuns(first.next);assert.deepEqual(second.runs.map(r=>r.id),[ids[1],ids[0]]);assert.equal(second.next,null,'runs of another repository are not listed');
 await assert.rejects(readRuns('not a date'),/cursor/);
 const run=path.join(dir,'factory-workspaces',ids[0]);
 fs.writeFileSync(path.join(run,'brief.json'),JSON.stringify({graph:{blocks:[{id:'check',label:'Check the version'},{id:'publish',label:'Publish notes'}]}}));
 fs.writeFileSync(path.join(run,'work/agent/block-2-publish.json'),JSON.stringify({block:'publish',label:'Publish notes',status:'fail',next:'stop',why:'No token',summary:'Could not publish.'}));
 fs.writeFileSync(path.join(run,'work/agent/block-1-check.json'),JSON.stringify({block:'check',label:'Check the version',status:'success',next:'publish',why:'',summary:'Registry shows 0.10.1.'}));
 fs.writeFileSync(path.join(run,'work/agent/block-10-check.json'),JSON.stringify({block:'check',label:'Check the version',status:'success',next:'done',why:'',summary:'Again.'}));
 fs.writeFileSync(path.join(run,'work/agent/status.json'),JSON.stringify({modelCalls:3,costUsd:0.42}));
 const detail=await readRun(ids[0]);assert.equal(detail.workflowName,purpose);assert.deepEqual(detail.allow,['publish']);assert.equal(detail.costUsd,0.42);
 assert.deepEqual(detail.blocks.map(b=>[b.label,b.status,b.next]),[['Check the version','success','Publish notes'],['Publish notes','fail','Stop and report'],['Check the version','success','Done']],'blocks in the order they ran');
 assert.deepEqual(detail.blocks.map(b=>[b.id,b.nextId]),[['check','publish'],['publish','stop'],['check','done']]);assert.deepEqual(detail.graph.blocks.map(b=>b.id),['check','publish'],'the graph the run used comes with it');
 assert.equal((await readRun(ids[1])).graph,null,'runs from before graphs have none');assert.deepEqual(detail.calls,[]);
 // A script a run's block ran is read from the copy the run kept.
 const {runScript}=require('../dist/factory/workspace');
 fs.writeFileSync(path.join(run,'brief.json'),JSON.stringify({graph:{blocks:[{id:'check',label:'Check the version',script:'12345678/check.mjs'},{id:'publish',label:'Publish notes'}]}}));
 fs.mkdirSync(path.join(run,'scripts/12345678'),{recursive:true});fs.writeFileSync(path.join(run,'scripts/12345678/check.mjs'),'console.log(1)\n');
 assert.deepEqual(runScript(ids[0],'12345678/check.mjs'),{text:'console.log(1)\n'});
 for(const name of ['12345678/other.mjs','../request.json','../../x'])assert.throws(()=>runScript(ids[0],name),error=>error.status===404,name);
 assert.throws(()=>runScript(ids[1],'12345678/check.mjs'),error=>error.status===404);
 // Runs saved before run versions were recorded fill in the workflow's last run version from their folders; a newer record is kept.
 const {recordPastRunRevisions}=require('../dist/factory/workspace'),{recordRunRevision}=require('../dist/factory/graph-store'),lastRun=()=>db.prepare('SELECT revision FROM workflow_run_revisions WHERE workflow_id=?').get(id)?.revision;
 for(const [n,rev] of [[2,'old'],[3,'newest']]){const f=path.join(dir,'factory-workspaces',ids[n],'request.json');fs.writeFileSync(f,JSON.stringify({...JSON.parse(fs.readFileSync(f,'utf8')),graphRevision:rev}));}
 recordPastRunRevisions();assert.equal(lastRun(),'newest');recordRunRevision(id,'current');recordPastRunRevisions();assert.equal(lastRun(),'current');
 // The run keeps the files it used: its own workflow calls another, which calls a third. Their blocks are named in the run.
 const {renderGraphDot}=require('../dist/workflow-learning'),b=(id,extra={})=>({id,label:id,instruction:id,external:false,...extra}),e=(from,to)=>({from,to,kind:'main',when:'',support:1});
 const g=(blocks,start)=>({start,tasks:1,mainPath:blocks.map(x=>x.id),blocks,edges:blocks.map((x,i)=>e(x.id,blocks[i+1]?.id||'done'))});
 const calledB='b'.repeat(64),calledC='c'.repeat(64);
 fs.writeFileSync(path.join(run,'workflow.dot'),renderGraphDot(g([b('check'),b('deliver',{call:calledB})],'check'),{label:'Own',workflowId:id}));
 fs.writeFileSync(path.join(run,'workflow-bbbbbbbb.dot'),renderGraphDot(g([b('pr'),b('ship',{call:calledC})],'pr'),{label:'Second',workflowId:calledB}));
 fs.writeFileSync(path.join(run,'workflow-cccccccc.dot'),renderGraphDot(g([b('tag')],'tag'),{label:'Third',workflowId:calledC}));
 assert.deepEqual((await readRun(ids[0])).calls,[{prefix:'deliver__',name:'Unknown workflow'},{prefix:'deliver__ship__',name:'Unknown workflow'}]);
 fs.writeFileSync(path.join(run,'workflow.dot'),renderGraphDot(g([b('check'),b('deliver',{call:id})],'check'),{label:'Own',workflowId:id}));
 assert.deepEqual((await readRun(ids[0])).calls.map(c=>c.name),[purpose],'called workflows are named by their purpose');
 await assert.rejects(readRun('../../escape'),/Invalid/);await assert.rejects(readRun(`${'0'.repeat(6)}30-0000-4000-8000-000000000000`),/not found/);
});

test('a running run shows the block it is in, since when, and the agent\'s latest action; a finished block is not current',()=>{
 const {currentBlock}=require('../dist/factory/workspace'),line=v=>JSON.stringify(v)+'\n';
 const log=line({type:'stage-started',name:'Inspect',phase:'block',block:'inspect',at:'2026-12-07T07:40:00.000Z'})+line({type:'stage-result',name:'Inspect',phase:'block',block:'inspect',code:0,at:'2026-12-07T07:41:00.000Z'})
  +line({type:'stage-started',name:'Run tests',phase:'block',block:'test',at:'2026-12-07T07:43:00.000Z'})+line({type:'agent-tool',tool:'bash',id:'1',action:'npm test',at:'2026-12-07T07:44:00.000Z'})
  +line({type:'agent-request',call:5,at:'2026-12-07T07:45:00.000Z'})+line({type:'agent-tool',tool:'bash',id:'2',action:'npx playwright test',at:'2026-12-07T07:50:00.000Z'});
 assert.deepEqual(currentBlock(log),{id:'test',label:'Run tests',startedAt:'2026-12-07T07:43:00.000Z',tool:'bash',action:'npx playwright test',actionAt:'2026-12-07T07:50:00.000Z',asking:false});
 assert.equal(currentBlock(log+line({type:'stage-result',name:'Run tests',phase:'block',block:'test',code:1})),null,'a block with a result is not current');
 assert.deepEqual(currentBlock(line({type:'stage-started',name:'Run tests',phase:'block',block:'test'})),{id:'test',label:'Run tests',startedAt:null,tool:null,action:null,actionAt:null,asking:false},'older runs have no times');
 // A question block that has asked and has no result yet: the run waits for a person.
 assert.equal(currentBlock(line({type:'stage-started',name:'Confirm',phase:'block',block:'confirm'})+line({type:'ask-request',id:3,block:'confirm'})).asking,true);
 assert.equal(currentBlock(line({type:'ask-request',id:1,block:'confirm'})+line({type:'stage-started',name:'Run tests',phase:'block',block:'test'})).asking,false,'an earlier question does not make a later block wait');
 assert.equal(currentBlock(line({type:'stage-started',name:'Install server dependencies',phase:'setup'})),null,'setup is not a block');
});
