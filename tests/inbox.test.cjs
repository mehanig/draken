require('./fixtures/fake-memory.cjs');
const {test,beforeEach,afterEach}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto'),Database=require('better-sqlite3'),jwt=require('jsonwebtoken');
const {getDb,closeDb}=require('../dist/db/schema'),{HistoryIndex}=require('../dist/memory/index');
const {sourceEntry}=require('./fixtures/source-entry.cjs');
const service=require('../dist/memory/service'),{generateReply}=require('../dist/sync/manager');
const {HttpError}=require('../dist/errors');
const workspace=require('../dist/factory/workspace'),original={...workspace};
const inbox=require('../dist/inbox');
const before='2026-01-08T00:00:00.000Z';
let root,db,cache,index,prior,read,search,control,server,started,stopListener,cancelled,busy,places;
const write=()=>fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
const calls=()=>fs.existsSync(process.env.DRAKEN_TEST_CALL_LOG)?fs.readFileSync(process.env.DRAKEN_TEST_CALL_LOG,'utf8').split('\n').filter(Boolean).map(JSON.parse):[];
beforeEach(async()=>{
 closeDb();prior={...process.env};root=fs.mkdtempSync(path.join(os.tmpdir(),'draken-inbox-'));
 const fake=path.join(root,'pi');fs.copyFileSync(path.join(__dirname,'fixtures/fake-pi.cjs'),fake);fs.chmodSync(fake,0o700);
 Object.assign(process.env,{DRAKEN_DATA_DIR:path.join(root,'data'),DRAKEN_PI_SESSIONS_DIR:path.join(root,'sessions'),DRAKEN_PI_BIN:fake,DRAKEN_PI_SUMMARY_MODEL:'fixture/summary',DRAKEN_PI_FINAL_MODEL:'fixture/final',
  DRAKEN_FAKE_CONTROL:path.join(root,'control.json'),DRAKEN_TEST_CALL_LOG:path.join(root,'calls.jsonl'),DRAKEN_NO_AUTH:'false',DRAKEN_HOST:'127.0.0.1',DRAKEN_USERNAME:'admin',DRAKEN_PASSWORD:'inbox-test-password',DRAKEN_JWT_SECRET:'inbox-test-secret-0123456789abcdef'});
 db=getDb();db.prepare("INSERT OR REPLACE INTO sync_settings VALUES('activity_days','null')").run();
 fs.mkdirSync(path.join(root,'repo'));
 for(const [i,role,text] of [[0,'user','Fix the parser bug; preserve compatibility.'],[1,'assistant','Added parser regression and corrected escaping.'],[2,'toolResult','Parser compatibility tests: 8 passed.']])
  sourceEntry(db,process.env.DRAKEN_PI_SESSIONS_DIR,text,{role,session:'parser',cwd:path.join(root,'repo'),timestamp:`2026-01-07T12:00:0${i}.000Z`});
 cache=new Database(':memory:');index=new HistoryIndex(cache,db,{fingerprint:'inbox-test',ready:()=>true,setup:async()=>{},embed:async()=>{const v=new Float32Array(384);v[0]=1;return v;}});
 await index.prepare({before});read=service.readHistory;search=service.searchPreparedHistory;
 service.readHistory=async(ref,offset,_s,cutoff)=>index.read(ref,offset,cutoff);service.searchPreparedHistory=async(query)=>index.search(query,undefined,true);
 const now=new Date().toISOString(),syncId=Number(db.prepare('INSERT INTO syncs(created_at,snapshot_at,snapshot_version,briefing,compression_complete,conversation_before) VALUES (?,?,2,?,1,?)').run(now,before,'Parser fix.',before).lastInsertRowid);
 control={evidencePlan:{scope:'project',sessions:[],query:'parser compatibility bug regression',kind:'sources',recent:false,action:'create_workflow'}};write();
 // A real saved, Ready workflow, created from history through chat as users do.
 await generateReply(syncId,'Make a reusable workflow from that parser bug fix, ending at a review-ready PR.',randomUUID());
 started=[];cancelled=[];busy=false;places=12;
 workspace.readWorkspaces=async()=>({available:true,agentAvailable:true,repository:path.join(root,'repo'),maxCalls:16,parallelRuns:places,runs:started.map(x=>x.run)});
 workspace.startWorkspace=async(body,token,options)=>{
  const prior=started.find(x=>x.body.requestId===body.requestId);if(prior)return prior.run;
  // Like the real start: refused when every run place is taken.
  if(busy||started.filter(x=>x.run.status==='running').length>=places)throw new HttpError(409,'All run places are in use.');
  const run={id:body.requestId,workflowId:body.workflowId,ref:body.ref,status:'running',detail:''};started.push({body,token,run,options});return run;};
 workspace.cancelWorkspace=id=>cancelled.push(id);
 workspace.readRun=async id=>{const s=started.find(x=>x.run.id===id);if(!s)throw new HttpError(404,'Run not found.');return {...s.run,workflowName:'Parser fix',blocks:[],graph:null,allow:[],costUsd:0.5};};
 workspace.onRunStopped=listener=>{stopListener=listener;return()=>{};};
 await inbox.startInbox();
});
afterEach(async()=>{inbox.stopInbox();if(server){server.closeAllConnections();await new Promise(r=>server.close(r));server=null;}Object.assign(workspace,original);service.readHistory=read;service.searchPreparedHistory=search;cache.close();closeDb();for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);fs.rmSync(root,{recursive:true,force:true});});
const workflowId=()=>db.prepare('SELECT id FROM workflow_discoveries').get().id;
const select=value=>{control.workflowRunSelection=value;write();};
const start=(extra={})=>select({kind:'start',workflowId:workflowId(),ref:'main',inputs:{},allow:[],...extra});
async function until(check,ms=5000){const end=Date.now()+ms;for(;;){const value=check();if(value)return value;if(Date.now()>end)assert.fail('timed out');await new Promise(r=>setTimeout(r,10));}}
const status=id=>db.prepare('SELECT status FROM inbox_messages WHERE id=?').get(id).status;
const settled=(id,expected)=>until(()=>status(id)===expected);
// A run ends as in Draken: its record shows the result, then every listener for run ends is called.
const end=(entry,fields)=>{Object.assign(entry.run,fields);stopListener();};
const send=(title='Add CSV export',request='Implement CSV export of History on main.')=>inbox.receive({connector:'inboxManual',sourceRef:randomUUID(),sender:'admin',title,request});
async function api(){
 server=require('../dist/server').createApp().listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const base=`http://127.0.0.1:${server.address().port}/api`;
 const {token}=await (await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'inbox-test-password'})})).json();
 return (url,body)=>fetch(base+url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:body&&JSON.stringify(body)});
}

test('a Manual message is picked up, starts the chosen workflow with a fresh sign-in for its sender, and its thread records each step',async()=>{
 start({allow:[],note:'Tests for the export are part of the change.'});const call=await api(),requestId=randomUUID(),before=calls().length;
 const created=await call('/connectors/inbox-manual/messages',{requestId,title:'Add CSV export',request:'Implement CSV export of History on main.'});assert.equal(created.status,201);
 const {id}=await created.json();assert.equal((await (await call('/connectors/inbox-manual/messages',{requestId,title:'Again',request:'Again'})).json()).id,id,'the same form request makes one message');
 await settled(id,'running');assert.equal(db.prepare('SELECT COUNT(*) n FROM inbox_messages').get().n,1);
 assert.deepEqual(calls().slice(before).map(c=>c.task),['select_workflow_run'],'one paid call: selection');
 assert.match(calls().at(-1).current_user_request,/Add CSV export\s+Implement CSV export/);
 assert.equal(started.length,1);assert.equal(started[0].body.workflowId,workflowId());assert.equal(started[0].body.ref,'main');
 assert.equal(jwt.verify(started[0].token,process.env.DRAKEN_JWT_SECRET).username,'admin','the run gets a token for the sender, issued at launch');
 const list=await (await call('/inbox')).json();assert.equal(list.items.length,1);
 assert.deepEqual(list.items[0].connector,{id:'inboxManual',name:'Manual'});assert.equal(list.items[0].status,'running');assert.match(list.items[0].workflowName,/./);
 assert.deepEqual(await (await call('/inbox/summary')).json(),{attention:0,active:true});
 let thread=await (await call(`/inbox/${id}`)).json();assert.equal(thread.connector.name,'Manual');assert.equal(thread.sender,'admin');
 assert.deepEqual(thread.events.map(e=>e.kind),['selected','started']);assert.match(thread.events[0].text,/Tests for the export/);assert.equal(thread.events[0].costUsd>0,true,'selection cost is recorded');
 assert.equal(thread.runId,started[0].run.id);
 end(started[0],{status:'completed',detail:'PR opened.'});await settled(id,'completed');
 thread=await (await call(`/inbox/${id}`)).json();assert.equal(thread.status,'completed');assert.match(thread.events.at(-1).text,/Run completed\. PR opened/);
 assert.deepEqual(await (await call('/inbox/summary')).json(),{attention:0,active:false});
});
test('a question waits for the reply, and the reply runs selection again with the whole thread',async()=>{
 select({kind:'clarify',message:'Which branch should I use?'});const id=send('Fix login','Fix the login redirect.');await settled(id,'needs_reply');
 assert.deepEqual(inbox.summary(),{attention:1,active:false});assert.equal(started.length,0);
 start({ref:'master'});inbox.reply(id,'Use master.');await settled(id,'running');
 const last=calls().at(-1);assert.equal(last.current_user_request,'Use master.');
 assert.deepEqual(last.discussion.map(m=>m.role),['user','assistant']);assert.match(last.discussion[1].text,/Which branch/);
 assert.equal(started[0].body.ref,'master');
 assert.throws(()=>inbox.reply(id,'Also add tests.'),/working on this message/);
});
test('messages start while run places are free; the rest wait in order, show their place, and start when any run ends',async()=>{
 start();places=1;const a=send('First','Do first on main.');await settled(a,'running');
 const b=send('Second','Do second on main.');await settled(b,'queued');const c=send('Third','Do third on main.');await settled(c,'queued');
 assert.deepEqual(inbox.listMessages().items.filter(m=>m.status==='queued').map(m=>[m.title,m.place]),[['Third',2],['Second',1]]);
 const thread=await inbox.readThread(b);assert.match(thread.events.at(-1).text,/free run place\. Starts automatically/);
 assert.deepEqual(thread.waitingFor,{places:1,runs:[{id:started[0].run.id,workflowName:'Parser fix'}]});
 // More places: the next queued message starts without waiting for a run to end; the last still waits.
 places=2;stopListener();await settled(b,'running');assert.equal(status(c),'queued');assert.equal(started.length,2);
 end(started[0],{status:'blocked',detail:'No token.'});await settled(c,'running');
 assert.equal(status(a),'blocked');assert.equal(started.filter(s=>s.run.status==='running').length,2);
});
test('Cancel works while choosing, while queued and while running',async()=>{
 start();control.taskDelays={select_workflow_run:1500};write();const choosing=send();await settled(choosing,'selecting');inbox.cancel(choosing);await settled(choosing,'cancelled');
 control.taskDelays={};write();busy=true;const waiting=send();await settled(waiting,'queued');inbox.cancel(waiting);assert.equal(status(waiting),'cancelled');
 busy=false;const running=send();await settled(running,'running');inbox.cancel(running);assert.deepEqual(cancelled,[started[0].run.id]);
 assert.throws(()=>inbox.cancel(waiting),/not working on this message/);
});
test('work that cannot start says why: no workflow, a workflow still being prepared, or missing setup without a model call',async()=>{
 select({kind:'no_workflow',message:'No workflow publishes documentation.',closest:[workflowId()]});const none=send('Publish docs','Publish the docs site.');await settled(none,'needs_workflow');
 let thread=await inbox.readThread(none);assert.equal(thread.events[0].kind,'no_workflow');assert.equal(thread.events[0].data.closest[0].id,workflowId());assert.match(thread.events[0].data.closest[0].name,/./);
 db.prepare("UPDATE workflow_enrichments SET status='failed',output_json=NULL").run();start();inbox.retry(none);
 await settled(none,'needs_workflow');
 thread=await inbox.readThread(none);assert.match(thread.events.at(-1).text,/still being prepared/);
 assert.deepEqual(thread.events.at(-2),{...thread.events.at(-2),author:'user',kind:'reply',text:'Try again.'},'Retry is recorded as the user asking again');assert.equal(calls().filter(c=>c.task==='select_workflow_run').at(-1).current_user_request,'Try again.');assert.equal(inbox.summary().attention,1);
 // A workflow whose calls go in a circle is not Ready: Factory names the circle and selection says it cannot run.
 const {readFactory}=require('../dist/factory/service'),row=db.prepare("SELECT id,graph_json FROM workflow_graphs WHERE status='completed' ORDER BY id DESC LIMIT 1").get(),looped=JSON.parse(row.graph_json);
 looped.blocks[0].call=workflowId();db.prepare('UPDATE workflow_graphs SET graph_json=? WHERE id=?').run(JSON.stringify(looped),row.id);
 const graph=(await readFactory(undefined,new AbortController().signal)).proposals[0].graph;assert.equal(graph.loop.length,2);assert.equal(graph.loop[0],graph.loop[1]);
 const circle=send('Fix parser','Fix the parser on main.');await settled(circle,'needs_workflow');assert.match((await inbox.readThread(circle)).events.at(-1).text,/calls go in a circle/);
 const before=calls().length;workspace.readWorkspaces=async()=>({available:true,agentAvailable:false,repository:path.join(root,'repo'),maxCalls:16,runs:[]});
 const setup=send();await settled(setup,'cannot_start');assert.match((await inbox.readThread(setup)).events[0].text,/Pi agent/);
 const stranger=inbox.receive({connector:'inboxManual',sourceRef:randomUUID(),sender:'someone-else',title:'X',request:'Y'});assert.equal(status(stranger),'cannot_start');
 assert.match((await inbox.readThread(stranger)).events[0].text,/someone-else.*no longer exists/);assert.equal(calls().length,before,'no paid call for missing setup');
 assert.throws(()=>inbox.retry(send()),/only for messages that could not start/);
});
test('after a restart a cut-off selection waits for Retry, finished runs are recorded and new messages are picked up',async()=>{
 const at=new Date().toISOString(),add=(status,run=null)=>Number(db.prepare("INSERT INTO inbox_messages(connector,source_ref,sender,title,request,status,run_id,created_at,updated_at) VALUES ('inboxManual',?,'admin','T','R',?,?,?,?)").run(randomUUID(),status,run,at,at).lastInsertRowid);
 started.push({body:{requestId:'r1'},run:{id:'r1',status:'completed',detail:'Done.'}});
 const cut=add('selecting'),done=add('running','r1');start();const fresh=add('new'),before=calls().length;
 inbox.stopInbox();await inbox.startInbox();
 assert.equal(status(cut),'interrupted');assert.match((await inbox.readThread(cut)).events[0].text,/Press Retry/);
 assert.equal(status(done),'completed');await settled(fresh,'running');assert.equal(calls().length,before+1,'only the new message is paid for');
});
test('connector and manual API accept missing titles without adding a title to selection input',async()=>{
 select({kind:'clarify',message:'Which branch?'});
 const request='Implement the requested export.';
 const id=inbox.receive({connector:'inboxManual',sourceRef:randomUUID(),sender:'admin',request});
 await settled(id,'needs_reply');
 assert.equal(calls().at(-1).current_user_request,request);
 assert.equal(inbox.listMessages().items.find(item=>item.id===id).title,null);
 assert.equal(inbox.listMessages().items.find(item=>item.id===id).preview,request);
 const call=await api();
 for(const title of [undefined,'','   ']) {
  const result=await call('/connectors/inbox-manual/messages',{requestId:randomUUID(),title,request});
  assert.equal(result.status,201);
  const {id:created}=await result.json();await settled(created,'needs_reply');
  const thread=await (await call('/inbox/'+created)).json();
  assert.equal(thread.title,null);assert.equal(thread.request,request);
  assert.equal(calls().at(-1).current_user_request,request);
 }
 assert.equal((await call('/connectors/inbox-manual/messages',{requestId:randomUUID(),request:''})).status,400);
 assert.equal((await call('/connectors/inbox-manual/messages',{requestId:randomUUID(),title:'x'.repeat(201),request})).status,400);
});
test('the next run in a thread continues from the previous run: its commit, its changes, no questions about branches',async()=>{
 start();const id=send('Add CSV export','Implement CSV export of History.');await settled(id,'running');
 const first=calls().filter(c=>c.task==='select_workflow_run').at(-1);assert.ok('default_branch' in first,'selection knows the default branch');assert.equal(first.continues_run,undefined);
 end(started[0],{commit:'a'.repeat(40),patchBytes:120,detail:'Export added; tests pass.',status:'completed'});await settled(id,'completed');
 start({ref:'whatever'});inbox.reply(id,'Commit this to a new branch and open a PR to master.');await settled(id,'running');
 const next=calls().filter(c=>c.task==='select_workflow_run').at(-1);assert.deepEqual(next.continues_run,{run:started[0].run.id,commit:'a'.repeat(40),summary:'Export added; tests pass.'});
 assert.equal(started[1].body.continueFrom,started[0].run.id);assert.equal(started[1].body.ref,'a'.repeat(40),'it starts on the earlier run\'s commit, whatever ref selection gave');
 const thread=await inbox.readThread(id);assert.match(thread.events.filter(e=>e.kind==='selected').at(-1).text,new RegExp(`continuing run ${started[0].run.id.slice(0,8)} with its changes \\(commit aaaaaaaa\\)`));
 // A run that left no changes is not continued.
 end(started[1],{commit:'b'.repeat(40),patchBytes:0,status:'blocked'});await settled(id,'blocked');
 start({ref:'master'});inbox.reply(id,'Try once more.');await settled(id,'running');assert.equal(started[2].body.continueFrom,undefined);assert.equal(started[2].body.ref,'master');
});
test('a run result that cannot be recorded when the run ends is recorded at the next run end',async()=>{
 start();const id=send();await settled(id,'running');
 const read=workspace.readRun;workspace.readRun=async()=>{throw Error('database is busy');};
 end(started[0],{status:'completed',detail:'Done.'});await new Promise(r=>setTimeout(r,50));assert.equal(status(id),'running','not recorded yet; nothing is guessed');
 workspace.readRun=read;stopListener();await settled(id,'completed');
 assert.deepEqual((await inbox.readThread(id)).events.map(e=>e.kind),['selected','started','finished'],'recorded once');
 stopListener();await new Promise(r=>setTimeout(r,50));assert.equal((await inbox.readThread(id)).events.filter(e=>e.kind==='finished').length,1);
});

test('filters group statuses, apply before pagination, and reject unknown API filters',async()=>{
 inbox.stopInbox();
 const {insertMessage,setStatus}=require('../dist/inbox/store');
 const ids=[];
 for(let i=0;i<50;i++){
  const {id}=insertMessage({connector:'inboxManual',sourceRef:`filter-${i}`,sender:'admin',title:`Filter ${i}`,request:'Synthetic filter fixture'});
  setStatus(id,i%2?'completed':'failed'); ids.push(id);
 }
 const first=inbox.listMessages(undefined,'stopped');
 assert.equal(first.items.length,20); assert.ok(first.items.every(m=>m.status==='failed')); assert.ok(first.next);
 const second=inbox.listMessages(first.next,'stopped');
 assert.equal(second.items.length,5); assert.equal(second.next,null);
 assert.equal(new Set([...first.items,...second.items].map(m=>m.id)).size,25);
 assert.equal(inbox.listMessages().items.length,20);
 setStatus(ids[0],'running'); setStatus(ids[2],'interrupted'); setStatus(ids[4],'declined');
 assert.deepEqual(inbox.listMessages(undefined,'working').items.map(m=>m.id),[ids[0]]);
 // "Needs you" lists exactly what the topbar counts.
 assert.deepEqual(inbox.listMessages(undefined,'needs_you').items.map(m=>m.id),[ids[2]]); assert.equal(inbox.summary().attention,1);
 assert.ok(inbox.listMessages(undefined,'done').items.some(m=>m.id===ids[4]));
 const call=await api();
 const response=await call('/inbox?filter=stopped'); assert.equal(response.status,200);
 assert.ok((await response.json()).items.every(m=>['blocked','failed','cancelled'].includes(m.status)));
 assert.equal((await call('/inbox?filter=failed')).status,400);
 assert.equal((await call('/inbox?filter=done&filter=working')).status,400);
});
