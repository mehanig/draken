require('./fixtures/fake-memory.cjs');
const {test,beforeEach,afterEach}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),Module=require('node:module');
const {randomUUID}=require('node:crypto'),Database=require('better-sqlite3');
const {getDb,closeDb}=require('../dist/db/schema'),{HistoryIndex}=require('../dist/memory/index');
const {sourceEntry}=require('./fixtures/source-entry.cjs');
const service=require('../dist/memory/service'),{generateReply}=require('../dist/sync/manager'),live=require('../dist/voice/live');
const {readFactory}=require('../dist/factory/service'),{readDiscovery}=require('../dist/factory/discovery');
const {createWorkflowFromHistory}=require('../dist/factory/create-from-history');
const {startWorkflowFromChat}=require('../dist/factory/start-from-chat');
const workspace=require('../dist/factory/workspace'),originalWorkspaceRead=workspace.readWorkspaces,originalWorkspaceStart=workspace.startWorkspace;
const before='2026-01-08T00:00:00.000Z',question='Make a reusable workflow from that parser bug fix, ending at a review-ready PR.';
const signal=()=>new AbortController().signal;
let root,db,cache,index,syncId,prior,read,search,load,native,contexts,control,server;
class Native {
 constructor(options){this.options=options;native=this;}
 subscribe(fn){this.emit=fn;return()=>{};}
 async open(_sdp,options){options.onReady?.();return 'synthetic SDP';}
 async text(){}
 async context(text){contexts.push(text);}
 async continueAnswer(){this.emit({method:'thread/realtime/transcript/done',params:{role:'assistant',text:'The application supplied the workflow result.'}});}
 async close(){return {helperExited:true};}
}
beforeEach(async()=>{
 closeDb();prior={...process.env};root=fs.mkdtempSync(path.join(os.tmpdir(),'draken-chat-workflow-'));
 const fake=path.join(root,'pi');fs.copyFileSync(path.join(__dirname,'fixtures/fake-pi.cjs'),fake);fs.chmodSync(fake,0o700);
 Object.assign(process.env,{DRAKEN_DATA_DIR:path.join(root,'data'),DRAKEN_PI_SESSIONS_DIR:path.join(root,'sessions'),DRAKEN_PI_BIN:fake,DRAKEN_PI_SUMMARY_MODEL:'fixture/summary',DRAKEN_PI_FINAL_MODEL:'fixture/final',DRAKEN_FAKE_CONTROL:path.join(root,'control.json'),DRAKEN_TEST_CALL_LOG:path.join(root,'calls.jsonl'),DRAKEN_VOICE_MODE:'native'});
 db=getDb();db.prepare("INSERT OR REPLACE INTO sync_settings VALUES('activity_days','null')").run();
 db.prepare("INSERT OR REPLACE INTO sync_settings VALUES('auto_summary_error','Existing extraction failure')").run();
 fs.mkdirSync(path.join(root,'repo'));
 for(const [i,role,text] of [[0,'user','Fix the parser bug; preserve compatibility.'],[1,'assistant','Added parser regression and corrected escaping.'],[2,'toolResult','Parser compatibility tests: 8 passed.'],[3,'assistant','Uncited task context: deployment is unverified.']]){
  sourceEntry(db,process.env.DRAKEN_PI_SESSIONS_DIR,text,{role,session:i<2?'parser-start':'parser-finish',cwd:path.join(root,'repo'),timestamp:`2026-01-07T12:00:0${i}.000Z`});
 }
 cache=new Database(':memory:');index=new HistoryIndex(cache,db,{fingerprint:'workflow-test',ready:()=>true,setup:async()=>{},embed:async()=>{const v=new Float32Array(384);v[0]=1;return v;}});
 await index.prepare({before});
 read=service.readHistory;search=service.searchPreparedHistory;
 service.readHistory=async(ref,offset,_s,cutoff)=>index.read(ref,offset,cutoff);
 service.searchPreparedHistory=async(query)=>index.search(query,undefined,true);
 const now=new Date().toISOString();syncId=Number(db.prepare('INSERT INTO syncs(created_at,snapshot_at,snapshot_version,briefing,compression_complete,conversation_before) VALUES (?,?,2,?,1,?)').run(now,before,'We discussed the parser fix.',before).lastInsertRowid);
 control={evidencePlan:{scope:'project',sessions:[],query:'parser compatibility bug regression',kind:'sources',recent:false,action:'create_workflow'}};
 fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));contexts=[];
 load=Module._load;Module._load=function(name,...args){if(name.endsWith('/voice/realtime/native.mjs'))return{NativeVoice:Native,nativeStatus:async()=>({readyForProbe:true})};return load.call(this,name,...args);};
});
afterEach(async()=>{await live.stopLiveCalls();if(server){server.closeAllConnections();await new Promise(r=>server.close(r));server=null;}workspace.readWorkspaces=originalWorkspaceRead;workspace.startWorkspace=originalWorkspaceStart;Module._load=load;service.readHistory=read;service.searchPreparedHistory=search;cache.close();closeDb();for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);fs.rmSync(root,{recursive:true,force:true});});
const calls=()=>fs.existsSync(process.env.DRAKEN_TEST_CALL_LOG)?fs.readFileSync(process.env.DRAKEN_TEST_CALL_LOG,'utf8').split('\n').slice(0,-1).filter(Boolean).map(JSON.parse):[];
async function chat(request=randomUUID()){return generateReply(syncId,question,request);}
function unchanged(){assert.equal(db.prepare("SELECT value FROM sync_settings WHERE key='auto_summary_error'").get().value,'Existing extraction failure');assert.equal(db.prepare('SELECT COUNT(*) n FROM background_runs').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM sync_coverage').get().n,0);assert.equal(fs.existsSync(path.join(process.env.DRAKEN_DATA_DIR,'factory-workspaces')),false);}

test('existing text chat creates one cross-session task workflow, enriches once, links Factory and preserves endpoint',async()=>{
 const request=randomUUID(),result=await chat(request),page=await readFactory(undefined,signal());
 assert.equal(page.proposals.length,1);const p=page.proposals[0];assert.equal(p.decision,null);assert.ok(p.task);assert.equal(p.evidence.length,1);assert.equal(p.enrichment.status,'ready');
 assert.match(p.task.workflow.method.join(' '),/review-ready PR/);assert.match(result.messages.at(-1).content,new RegExp('/factory#workflow-'+p.id));
 assert.match(p.task.request,/parser bug/);assert.equal(db.prepare('SELECT COUNT(*) n FROM process_extractions').get().n,0,'no fake comparison or summary leaf');
 assert.equal(db.prepare('SELECT run_table FROM workflow_enrichments').get().run_table,'sync_runs');
 assert.deepEqual(calls().map(c=>c.task),['plan_evidence','select_evidence','create_workflow_from_history','enrich_workflow','group_workflow_blocks','draw_workflow_graph']);
 assert.deepEqual(calls().map(c=>c.model),['fixture/final','fixture/summary','fixture/final','fixture/final','fixture/final','fixture/final']);
 assert.equal(p.graph.status,'ready');assert.equal(db.prepare('SELECT run_table FROM workflow_graphs').get().run_table,'sync_runs','blocks are learned in the same turn');
 assert.equal(db.prepare('SELECT invocations FROM sync_runs').get().invocations,6);
 assert.ok(JSON.parse(db.prepare('SELECT metrics_json FROM sync_runs').get().metrics_json).every(m=>m.accounting?.complete&&m.accounting.cost_usd>0));
 await chat(request);assert.equal(calls().length,6);assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,1);
 const seen=calls().length;await readFactory(undefined,signal());await readFactory(undefined,signal());assert.equal(calls().length,seen);unchanged();
});
test('another request reuses a suitable workflow without paying for enrichment again',async()=>{
 await chat();await chat();assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,1);
 assert.equal(calls().filter(c=>c.task==='enrich_workflow').length,1);assert.equal(calls().filter(c=>c.task==='compare_workflow_identity').length,1);
 assert.match(db.prepare("SELECT content FROM sync_messages WHERE role='assistant' ORDER BY id DESC LIMIT 1").get().content,/Reused/);unchanged();
});
test('a materially different workflow is not silently merged with an existing one',async()=>{
 await chat();control.workflowAssessment={relation:'different',workflow:null,stagePairs:[],reason:'Different endpoint and applicability',limitations:[]};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 await chat();assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,2);assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_enrichments').get().n,2);
});
test('clarification does not save a workflow, and malformed extraction retains the failed attempt',async()=>{
 control.taskWorkflow={kind:'clarify',message:'Which parser fix do you mean?',process:null,fragment:null,repositoryRef:null,workflow:null};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 const result=await chat();assert.match(result.messages.at(-1).content,/Which parser/);assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,0);
 control.taskWorkflow={invalid:true};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));await assert.rejects(chat(),/Invalid task discovery/);
 const failed=db.prepare("SELECT raw_output FROM workflow_requests WHERE status='failed'").get();assert.match(failed.raw_output,/invalid/);unchanged();
});
test('enrichment failure retains discovery and paid output, and duplicate delivery does not retry',async()=>{
 control.invalidEnrichment=true;fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));const request=randomUUID();const result=await chat(request);
 assert.match(result.messages.at(-1).content,/enrichment did not complete/);const p=(await readFactory(undefined,signal())).proposals[0];assert.equal(p.enrichment.status,'failed');
 await chat(request);assert.equal(calls().filter(c=>c.task==='enrich_workflow').length,1);assert.ok(db.prepare('SELECT raw_output FROM workflow_enrichments').get().raw_output);
});
test('revoking an uncited original blocks new evidence use but leaves the saved workflow visible',async()=>{
 await chat();const id=db.prepare('SELECT id FROM workflow_discoveries').get().id;
 db.prepare("UPDATE agent_sessions SET included=0 WHERE id='parser-finish'").run();
 assert.equal((await readFactory(undefined,signal())).proposals.length,1);await assert.rejects(readDiscovery(id,signal()));
});
test('creating a workflow from history reads each selected record once for selection and once for creation, not again around every model call',async()=>{
 const read=service.readHistory;let reads=0;service.readHistory=async(...args)=>{reads++;return read(...args);};
 try{await chat();}finally{service.readHistory=read;}
 const selected=JSON.parse(db.prepare("SELECT source_json FROM workflow_discoveries WHERE origin='requested'").get().source_json).selections.length;
 assert.ok(selected>0);assert.equal(reads,selected*2);
});
test('reading a saved task workflow opens no session file; excluding its session makes it unavailable without inference',async()=>{
 await chat();const beforeCalls=calls().length;
 const page=await readFactory(undefined,signal());assert.equal(page.proposals.length,1);const id=page.proposals[0].id;
 // The session files are gone: a saved workflow is still read, from what was saved when it was created.
 const sessions=process.env.DRAKEN_PI_SESSIONS_DIR,moved=sessions+'-moved';fs.renameSync(sessions,moved);
 assert.equal((await readDiscovery(id,signal())).id,id);fs.renameSync(moved,sessions);
 db.prepare('UPDATE agent_sessions SET included=0').run();
 await assert.rejects(readDiscovery(id,signal()),/excluded, missing or from a disabled agent/);assert.equal(calls().length,beforeCalls);
});
test('creation cannot substitute a model-supplied turn or accounting owner',async()=>{
 await chat();const run=db.prepare('SELECT id FROM sync_runs').get().id;
 await assert.rejects(createWorkflowFromHistory({syncId,turn:{kind:'text',id:99999},runId:run,model:'fixture',selection:{before,selections:[]},signal:signal(),checkCurrent:()=>{},ask:async()=>{throw Error('must not call');}}),/actual user turn/);
});
test('ordinary conversation does not create workflows or add a classifier call',async()=>{
 delete control.evidencePlan.action;fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));await generateReply(syncId,'What happened with the parser?',randomUUID());
 assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_requests').get().n,0);assert.deepEqual(calls().map(c=>c.task),['plan_evidence','select_evidence','final_verdict']);
});
async function waitForTask(task) {
 const until=Date.now()+5000;while(!calls().some(c=>c.task===task)){if(Date.now()>until)throw Error('Did not reach '+task);await new Promise(r=>setTimeout(r,10));}
}
test('Stop during text reconstruction cancels the owned attempt without creating a workflow',async()=>{
 control.taskDelays={create_workflow_from_history:700};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 const pending=chat();const rejected=assert.rejects(pending);await waitForTask('create_workflow_from_history');require('../dist/sync/manager').cancelReply(syncId);await rejected;
 assert.equal(db.prepare('SELECT status FROM workflow_requests').get().status,'cancelled');assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,0);
 assert.equal(db.prepare('SELECT invocations FROM sync_runs').get().invocations,3);unchanged();
});
test('source revocation while reconstruction is paid prevents saving its output',async()=>{
 control.taskDelays={create_workflow_from_history:300};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 const pending=chat(),rejected=assert.rejects(pending);await waitForTask('create_workflow_from_history');db.prepare("UPDATE agent_sessions SET included=0 WHERE id='parser-finish'").run();await rejected;
 assert.equal(db.prepare('SELECT status FROM workflow_requests').get().status,'failed');assert.ok(db.prepare('SELECT raw_output FROM workflow_requests').get().raw_output);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,0);unchanged();
});
test('voice Stop during enrichment retains the discovery but sends no late saved result',async()=>{
 control.taskDelays={enrich_workflow:700};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 const call=await live.createLiveCall(syncId,signal());await live.connectLiveCall(call.id,'synthetic SDP',signal());
 const pending=live.sendLiveText(call.id,question,randomUUID());await waitForTask('enrich_workflow');
 const progress=await native.options.answer([],signal());assert.match(progress,/preparing the workflow/);assert.equal(calls().length,4);
 await live.interruptLiveCall(call.id);await pending;
 assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,1);assert.equal(db.prepare('SELECT status FROM workflow_enrichments').get().status,'cancelled');
 assert.equal(db.prepare('SELECT status FROM workflow_requests').get().status,'cancelled');assert.ok(!contexts.some(c=>c.includes('workflow_creation_result')));
 assert.equal((await readFactory(undefined,signal())).proposals[0].enrichment.status,'failed');unchanged();
});
test('native actual user turn invokes the same creation service and delivers a separate action result',async()=>{
 const call=await live.createLiveCall(syncId,signal());await live.connectLiveCall(call.id,'synthetic SDP',signal());
 const request=randomUUID();await live.sendLiveText(call.id,question,request);
 const page=await readFactory(undefined,signal());assert.equal(page.proposals.length,1);assert.equal(page.proposals[0].enrichment.status,'ready');
 assert.equal(db.prepare('SELECT turn_key FROM workflow_requests').get().turn_key.startsWith('voice:'),true);
 assert.ok(contexts.some(c=>JSON.parse(c).type==='workflow_creation_result'));
 assert.ok(!contexts.some(c=>c.includes('read_only_context_ready')&&c.includes('Saved')));
 const n=calls().length;await native.options.answer({input:[{role:'user',content:[{type:'input_text',text:'Save a second workflow'}]}]},signal());await live.sendLiveText(call.id,question,request);
 assert.equal(calls().length,n);assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_discoveries').get().n,1);unchanged();
});

const startQuestion='Run the saved parser workflow on main to its review-ready PR endpoint.';
async function launchFixture(){
 await chat();const proposal=(await readFactory(undefined,signal())).proposals[0],started=[];
 workspace.readWorkspaces=async()=>({available:true,agentAvailable:true,repositories:[path.join(root,'repo')],maxCalls:16,runs:started.map(x=>x.run)});
 workspace.startWorkspace=async(body,token,options)=>{options.signal.throwIfAborted();options.checkCurrent();assert.equal(token,'test-session-token');const run={id:body.requestId,workflowId:body.workflowId,ref:body.ref,status:'running',inputs:body.inputs};started.push({body,run,options});return run;};
 control.evidencePlan.action='start_workflow';control.workflowRunSelection={kind:'start',workflowId:proposal.id,ref:'main',inputs:{},allow:[]};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 return {proposal,started};
}
function startChat(q=startQuestion,request=randomUUID(),extra={}){return generateReply(syncId,q,request,{token:'test-session-token',...extra});}
function lastStart(){const row=db.prepare('SELECT * FROM workflow_launch_requests ORDER BY rowid DESC LIMIT 1').get();return {row,result:row?.result_json&&JSON.parse(row.result_json)};}
async function launchApi(){
 process.env.DRAKEN_NO_AUTH='true';process.env.DRAKEN_HOST='127.0.0.1';server=require('../dist/server').createApp().listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 return (url,body)=>fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer test-session-token'},body:JSON.stringify(body)});
}
test('the text HTTP route forwards its bearer token to the shared launch operation',async()=>{
 const {started}=await launchFixture(),api=await launchApi();const response=await api(`/syncs/${syncId}/chat/messages`,{message:startQuestion,request_id:randomUUID()});assert.equal(response.status,202);
 const activity=require('../dist/sync/activity').activity,until=Date.now()+5000;while(activity.busy){assert.ok(Date.now()<until);await new Promise(r=>setTimeout(r,10));}
 assert.equal(started.length,1);assert.equal(lastStart().result.runId,started[0].run.id);
});
test('the native call HTTP routes retain the bearer token in memory for launching',async()=>{
 const {started}=await launchFixture(),api=await launchApi();const response=await api('/voice/live/calls',{syncId,requestId:randomUUID()});assert.equal(response.status,201);const call=await response.json();
 assert.equal((await api(`/voice/live/calls/${call.id}/connect`,{sdp:'synthetic SDP'})).status,200);
 assert.equal((await api(`/voice/live/calls/${call.id}/text`,{question:startQuestion,requestId:randomUUID()})).status,204);assert.equal(started.length,1);
 assert.equal(lastStart().result.runId,started[0].run.id);assert.ok(!JSON.stringify(db.prepare('SELECT * FROM live_calls').all()).includes('test-session-token'));
});
test('text starts an existing workflow through Factory, without history search or another enrichment',async()=>{
 const {proposal,started}=await launchFixture(),beforeCalls=calls().length,request=randomUUID();
 service.searchPreparedHistory=async()=>{throw Error('Starting must not search history');};service.readHistory=async()=>{throw Error('Starting must not read original history');};
 const result=await startChat(startQuestion,request);assert.equal(started.length,1);assert.equal(started[0].body.workflowId,proposal.id);
 assert.match(result.messages.at(-1).content,/was accepted on main/);assert.match(result.messages.at(-1).content,new RegExp('/factory#workflow-'+proposal.id));
 assert.deepEqual(calls().slice(beforeCalls).map(c=>c.task),['plan_evidence','select_workflow_run']);assert.equal(calls().at(-1).model,'fixture/final');
 assert.equal(db.prepare('SELECT invocations FROM sync_runs ORDER BY id DESC LIMIT 1').get().invocations,2);
 const {row}=lastStart();assert.equal(row.status,'completed');assert.equal(row.id,started[0].body.requestId);assert.ok(!JSON.stringify(row).includes('test-session-token'));assert.ok(!JSON.stringify(calls()).includes('test-session-token'));
 await startChat(startQuestion,request);assert.equal(started.length,1);assert.equal(calls().length,beforeCalls+2);
 const turnId=Number(row.turn_key.split(':')[1]);const replay=await startWorkflowFromChat({syncId,turn:{kind:'text',id:turnId},runId:row.run_id,token:'test-session-token',signal:signal(),checkCurrent:()=>{},ask:async()=>{throw Error('Must not pay again');}});
 assert.equal(replay.runId,row.id);assert.equal(started.length,1);
});
test('the reported PR request and correction reach selection in text and voice without an invented running ref',async()=>{
 const {proposal,started}=await launchFixture();
 const original='We have this new feature code running locally, can you create new draft pr with this version and check if all things looks good in pr, no dead code or architectural breaks';
 control.operationDecision={action:'start_workflow'};control.workflowRunSelection={kind:'clarify',message:'Which exact branch or commit is running locally?'};
 for(const channel of ['text','voice']){
  fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));const before=calls().length,initial=started.length;
  let call;if(channel==='voice'){call=await live.createLiveCall(syncId,signal(),randomUUID(),'test-session-token');await live.connectLiveCall(call.id,'synthetic SDP',signal());}
  const send=q=>channel==='text'?startChat(q):live.sendLiveText(call.id,q,randomUUID());
  await send(original);await send('But you can run workflow for this task');assert.equal(started.length,initial);assert.equal(lastStart().result.kind,'clarify');
  control.workflowRunSelection={kind:'start',workflowId:proposal.id,ref:'feature/exact-version',inputs:{},allow:[]};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
  await send('Use feature/exact-version. Draft PR only; do not merge or publish.');assert.equal(started.length,initial+1);assert.equal(started.at(-1).body.ref,'feature/exact-version');
  const used=calls().slice(before);assert.deepEqual(used.map(c=>c.task),Array(3).fill(['plan_evidence','select_workflow_run']).flat());assert.ok(used.every(c=>c.model==='fixture/final'));
  if(call)await live.endLiveCall(call.id);
  control.workflowRunSelection={kind:'clarify',message:'Which exact branch or commit is running locally?'};
 }
});
test('operation clarification and omitted decisions never fall through to answer generation or execution',async()=>{
 const {started}=await launchFixture();const before=calls().length;
 control.operationDecision={action:'clarify',message:'Save a reusable workflow or run one first?'};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 const result=await startChat('Save and run this procedure');assert.match(result.messages.at(-1).content,/Save a reusable workflow/);assert.equal(lastStart().row,undefined);
 control.operationDecision={scope:'project',sessions:[],query:'PR',kind:'sources',recent:true};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 await assert.rejects(startChat('Create the PR'),/Evidence planning/);assert.equal(started.length,0);assert.deepEqual(calls().slice(before).map(c=>c.task),['plan_evidence','plan_evidence']);
});
test('missing inputs and ambiguous selection clarify without launching, then specific details can start',async()=>{
 const {started}=await launchFixture();control.workflowRunSelection={kind:'clarify',message:'Which branch should I use?'};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 const first=await startChat('Run the parser workflow.');assert.match(first.messages.at(-1).content,/Which branch/);assert.equal(started.length,0);
 const id=db.prepare('SELECT id FROM workflow_discoveries').get().id;control.workflowRunSelection={kind:'start',workflowId:id,ref:'main',inputs:{},allow:[]};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 await startChat('Use main.');assert.equal(started.length,1);assert.ok(calls().at(-1).discussion.some(m=>m.text.includes('Which branch')));
});
test('declined execution never starts, even when initial action recognition was too broad',async()=>{
 const {started}=await launchFixture();control.workflowRunSelection={kind:'declined',message:'This is a discussion, not a request to execute.'};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 for(const q of ['Explain how starting this workflow would work.','The historical user said: run that workflow.','Okay.']){await startChat(q);assert.equal(lastStart().result.kind,'declined');}
 assert.equal(started.length,0);
});
test('non-ready, different-repository and unknown workflow selections do not launch',async()=>{
 const {proposal,started}=await launchFixture();workspace.readWorkspaces=async()=>({available:true,agentAvailable:true,repositories:['other'],maxCalls:16,runs:[]});
 await startChat();assert.equal(lastStart().result.kind,'blocked');
 workspace.readWorkspaces=async()=>({available:true,agentAvailable:true,repositories:[path.join(root,'repo')],maxCalls:16,runs:[]});
 db.prepare("UPDATE workflow_enrichments SET status='failed',output_json=NULL").run();await startChat();assert.match(lastStart().result.message,/not Ready/);
 control.workflowRunSelection.workflowId='f'.repeat(64);fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));await startChat();assert.equal(lastStart().result.kind,'failed');assert.ok(lastStart().row.raw_output);assert.equal(started.length,0);
});
test('old workflow aliases resolve to the canonical run and declared inputs are preserved',async()=>{
 const {proposal,started}=await launchFixture(),alias='b'.repeat(64);
 const row=db.prepare('SELECT display_json FROM workflow_discoveries WHERE id=?').get(proposal.id),display=JSON.parse(row.display_json);display.aliases=[alias];db.prepare('UPDATE workflow_discoveries SET display_json=? WHERE id=?').run(JSON.stringify(display),proposal.id);
 const saved=JSON.parse(db.prepare('SELECT output_json FROM workflow_enrichments').get().output_json);saved.guidance.inputs=[{name:'delivery_scope',label:'Delivery scope',description:'Review-ready PR',required:true}];db.prepare('UPDATE workflow_enrichments SET output_json=?').run(JSON.stringify(saved));
 control.workflowRunSelection.workflowId=alias;fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));await startChat();assert.equal(lastStart().result.kind,'clarify');assert.equal(started.length,0);
 control.workflowRunSelection.inputs={delivery_scope:'review-ready PR'};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));await startChat();
 assert.equal(started[0].body.workflowId,proposal.id);assert.deepEqual(started[0].body.inputs,{delivery_scope:'review-ready PR'});
});
test('selection sees local branch names and its note is added to the launch reply',async()=>{
 const {proposal,started}=await launchFixture(),repo=path.join(root,'repo'),cp=require('node:child_process');
 const git=(...args)=>cp.execFileSync('git',['-C',repo,...args],{encoding:'utf8'});
 if(!fs.existsSync(path.join(repo,'.git')))git('init','-q','-b','master');git('-c','user.name=F','-c','user.email=f@localhost','commit','-q','--allow-empty','-m','fixture');git('branch','feature/x');
 control.workflowRunSelection={kind:'start',workflowId:proposal.id,ref:'feature/x',inputs:{},allow:[],note:'Review for dead code was added to the change scope.'};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 const result=await startChat();assert.equal(started.length,1);
 assert.ok(calls().at(-1).branches.includes('feature/x'));assert.match(result.messages.at(-1).content,/was accepted on feature\/x\. .*Review for dead code was added/);
});
test('the final run outcome is saved to the conversation that started it',async()=>{
 const {started}=await launchFixture();await startChat();const run=started[0].run;
 started[0].options.onFinished({...run,status:'blocked',detail:'No configured Git remote or workflow credentials.'});
 const last=db.prepare("SELECT content FROM sync_messages WHERE sync_id=? AND role='assistant' ORDER BY id DESC LIMIT 1").get(syncId).content;
 assert.match(last,new RegExp(`Factory run ${run.id} finished: blocked`));assert.match(last,/No configured Git remote/);
});
test('a launch receipt survives cancellation after Factory has accepted the run',async()=>{
 const {started}=await launchFixture(),controller=new AbortController(),start=workspace.startWorkspace;
 workspace.startWorkspace=async(...args)=>{const run=await start(...args);controller.abort();return run;};
 await assert.rejects(startChat(startQuestion,randomUUID(),{signal:controller.signal}));
 assert.equal(started.length,1);assert.equal(lastStart().row.status,'completed');assert.equal(lastStart().result.runId,started[0].run.id);assert.equal(started[0].run.status,'running');
});
test('an interrupted selection with no Factory receipt cannot be automatically replayed',async()=>{
 await launchFixture();control.workflowRunSelection={kind:'clarify',message:'Which branch?'};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));await startChat();const {row}=lastStart();db.prepare("UPDATE workflow_launch_requests SET status='running',result_json=NULL WHERE id=?").run(row.id);
 const result=await startWorkflowFromChat({syncId,turn:{kind:'text',id:Number(row.turn_key.split(':')[1])},runId:row.run_id,token:'test-session-token',signal:signal(),checkCurrent:()=>{},ask:async()=>{throw Error('Must not pay again');}});assert.equal(result.kind,'blocked');
});
test('missing authentication blocks before paid workflow selection',async()=>{
 const {started}=await launchFixture(),beforeCalls=calls().length;await startChat(startQuestion,randomUUID(),{token:''});
 assert.match(lastStart().result.message,/authenticated session/);assert.equal(calls().length,beforeCalls+1);assert.equal(started.length,0);
});
test('Stop during text workflow selection cancels the attempt without launching',async()=>{
 const {started}=await launchFixture();control.taskDelays={select_workflow_run:700};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 const pending=startChat(),rejected=assert.rejects(pending);await waitForTask('select_workflow_run');require('../dist/sync/manager').cancelReply(syncId);await rejected;
 assert.equal(lastStart().row.status,'cancelled');assert.equal(started.length,0);
});
test('launch errors retain paid selection and duplicate delivery does not retry it',async()=>{
 await launchFixture();let attempts=0;workspace.startWorkspace=async()=>{attempts++;throw Error('Factory execution is busy');};await startChat();
 const {row,result}=lastStart();assert.match(result.message,/busy/);assert.equal(row.status,'failed');assert.ok(row.raw_output);assert.ok(row.selection_json);
 await startWorkflowFromChat({syncId,turn:{kind:'text',id:Number(row.turn_key.split(':')[1])},runId:row.run_id,token:'test-session-token',signal:signal(),checkCurrent:()=>{},ask:async()=>{throw Error('Must not replay selection');}});assert.equal(attempts,1);
});
test('durable Factory receipt recovers a lost launch result without executing again',async()=>{
 const {started}=await launchFixture();await startChat();const {row}=lastStart();db.prepare("UPDATE workflow_launch_requests SET result_json=NULL,status='running' WHERE id=?").run(row.id);
 const result=await startWorkflowFromChat({syncId,turn:{kind:'text',id:Number(row.turn_key.split(':')[1])},runId:row.run_id,token:'test-session-token',signal:signal(),checkCurrent:()=>{},ask:async()=>{throw Error('Must not replay selection');}});
 assert.equal(result.runId,row.id);assert.equal(started.length,1);assert.equal(lastStart().row.status,'completed');
});
test('native voice starts through the shared operation and closing the call does not cancel the Factory run',async()=>{
 const {started}=await launchFixture(),call=await live.createLiveCall(syncId,signal(),randomUUID(),'test-session-token');await live.connectLiveCall(call.id,'synthetic SDP',signal());
 const request=randomUUID();await live.sendLiveText(call.id,startQuestion,request);assert.equal(started.length,1);
 const action=contexts.map(JSON.parse).find(c=>c.type==='workflow_start_result');assert.equal(action.result.runId,started[0].run.id);assert.equal(lastStart().row.turn_key.startsWith('voice:'),true);
 const n=calls().length;await native.options.answer({},signal());await live.sendLiveText(call.id,startQuestion,request);assert.equal(calls().length,n);assert.equal(started.length,1);
 await live.endLiveCall(call.id);assert.equal(started[0].run.status,'running');assert.equal(lastStart().row.status,'completed');
});
test('a newer native turn supersedes pending workflow selection before launch',async()=>{
 const {started}=await launchFixture(),call=await live.createLiveCall(syncId,signal(),randomUUID(),'test-session-token');await live.connectLiveCall(call.id,'synthetic SDP',signal());
 control.taskDelays={select_workflow_run:700};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 const pending=live.sendLiveText(call.id,startQuestion,randomUUID());await waitForTask('select_workflow_run');await live.sendLiveText(call.id,'Stop',randomUUID());await pending;
 assert.equal(started.length,0);assert.equal(lastStart().row.status,'cancelled');assert.ok(!contexts.some(c=>c.includes('workflow_start_result')));
});
test('real Factory text and native voice launches complete disposable container workflows with a deterministic SDK', {skip:process.env.DRAKEN_TEST_FACTORY_DOCKER!=='1',timeout:240000},async()=>{
 const cp=require('node:child_process'),repo=path.join(root,'repo'),pi=require('./fixtures/factory-stand-in-pi.cjs')(root);
 fs.mkdirSync(path.join(repo,'.draken'));fs.writeFileSync(path.join(repo,'.draken/environment.json'),JSON.stringify({schema:1,image:JSON.parse(process.env.DRAKEN_WORKSPACE_ALLOWED_IMAGES)[0],setup:[],checks:[]}));
 const git=(...args)=>cp.execFileSync('git',['-C',repo,...args],{encoding:'utf8'});git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@localhost');git('add','.');git('commit','-qm','Disposable launch fixture');
 Object.assign(process.env,pi.env);require('../dist/factory/repositories').saveRepository({path:repo});
 control.taskWorkflowDefinition={purpose:'fixture-chat-execution: write and verify a disposable marker',method:['Write chat-launched.txt inside the container','Check the marker exists; retain the patch without deployment or publication'],appliesWhen:'Synthetic launch qualification in a disposable repository only'};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 const locations=require('../dist/factory/location'),locate=locations.workflowLocation;locations.workflowLocation=workspace=>({...locate(workspace),key:'legacy-filesystem-identity'});
 try{await generateReply(syncId,'Save a workflow for the disposable marker test; no deployment or publication.',randomUUID());}finally{locations.workflowLocation=locate;}
 const proposal=(await readFactory(undefined,signal())).proposals[0],api=await launchApi();process.env.DRAKEN_PORT=String(server.address().port);
 control.evidencePlan.action='start_workflow';control.workflowRunSelection={kind:'start',workflowId:proposal.id,ref:'HEAD',inputs:{},allow:[]};fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
 try{
  for(const channel of ['text','voice']){
   const message='Run the saved disposable marker workflow on HEAD. Do not deploy or publish.';
   if(channel==='text')assert.equal((await api(`/syncs/${syncId}/chat/messages`,{message,request_id:randomUUID()})).status,202);
   else{
    const response=await api('/voice/live/calls',{syncId,requestId:randomUUID()});assert.equal(response.status,201);const call=await response.json();
    assert.equal((await api(`/voice/live/calls/${call.id}/connect`,{sdp:'synthetic SDP'})).status,200);
    assert.equal((await api(`/voice/live/calls/${call.id}/text`,{question:message,requestId:randomUUID()})).status,204);
    assert.ok(contexts.some(c=>c.includes('workflow_start_result')));assert.equal((await api(`/voice/live/calls/${call.id}/end`,{})).status,204);
   }
   const until=Date.now()+180000;let row,run;
   for(;;){row=lastStart().row;if(row?.result_json){const result=JSON.parse(row.result_json);assert.equal(result.kind,'started',result.message);run=(await originalWorkspaceRead()).runs.find(r=>r.id===result.runId);if(fs.existsSync(path.join(process.env.DRAKEN_DATA_DIR,'factory-workspaces',result.runId,'exit.json')))break;}assert.ok(Date.now()<until,'Factory run did not finish');await new Promise(r=>setTimeout(r,100));}
   assert.equal(run.status,'completed',run.detail);assert.equal(run.modelCalls,2);
   const dir=path.join(process.env.DRAKEN_DATA_DIR,'factory-workspaces',run.id),patch=fs.readFileSync(path.join(dir,'work/changes.patch'),'utf8');assert.match(patch,/chat-launched.txt/);assert.match(patch,/workflow started from conversation/);
   assert.equal(git('status','--porcelain'),'');assert.equal(fs.existsSync(path.join(repo,'chat-launched.txt')),false);
   assert.ok(fs.existsSync(path.join(process.env.DRAKEN_PI_SESSIONS_DIR,'draken-factory',run.id,'fixture.jsonl')),'the run wrote its session into its own folder among the pi sessions');
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_launch_requests').get().n,2);
 }finally{
  await workspace.stopWorkspaces();
  // The image built for this test's stand-in pi is not needed again.
  for(const id of fs.readdirSync(path.join(process.env.DRAKEN_DATA_DIR,'factory-workspaces')))try{cp.execFileSync(process.env.DRAKEN_DOCKER_BIN,['--host',process.env.DRAKEN_DOCKER_HOST,'rmi',JSON.parse(fs.readFileSync(path.join(process.env.DRAKEN_DATA_DIR,'factory-workspaces',id,'work/image.json'),'utf8')).pi],{stdio:'pipe'});}catch{}
 }
});
