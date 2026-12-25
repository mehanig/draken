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
 workspace.readWorkspaces=async()=>({available:true,agentAvailable:true,repositories:[path.join(root,'repo')],maxCalls:16,parallelRuns:places,runs:started.map(x=>x.run)});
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
 // A message whose connector names a repository is offered only that repository's workflows.
 const elsewhere=inbox.receive({connector:'github',sourceRef:randomUUID(),sender:'admin',title:'Fix parser',request:'Fix the parser on main.',repository:'/another/repository'});await settled(elsewhere,'needs_workflow');
 assert.equal((await inbox.readThread(elsewhere)).events.at(-1).text,'There are no saved workflows for /another/repository yet.');
 const before=calls().length;workspace.readWorkspaces=async()=>({available:true,agentAvailable:false,repositories:[path.join(root,'repo')],maxCalls:16,runs:[]});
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

const periodic=require('../dist/connectors/inbox-periodic');
const schedule=id=>db.prepare('SELECT * FROM inbox_periodic WHERE id=?').get(id);
const occurrences=()=>db.prepare("SELECT id,status,source_ref FROM inbox_messages WHERE connector='inboxPeriodic' ORDER BY id").all();
const minutes=n=>n*60000;
test('a periodic message is sent at once, then once per interval; the shortest interval is 10 minutes and a repeated request creates nothing',async()=>{
 const call=await api();start();
 const body={requestId:randomUUID(),title:'Nightly checks',request:'Run the full test suite on main and report.',everyMinutes:60};
 for(const [bad,why] of [[{everyMinutes:9},'below ten minutes'],[{everyMinutes:10.5},'not whole minutes'],[{everyMinutes:'60'},'not a number'],[{everyMinutes:60*24*29},'over four weeks'],[{request:' '},'no request']])
  assert.equal((await call('/connectors/inbox-periodic/schedules',{...body,requestId:randomUUID(),...bad})).status,400,why);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM inbox_periodic').get().n,0);
 const sent=Date.now(),created=await call('/connectors/inbox-periodic/schedules',body);assert.equal(created.status,201);
 const {id,messageId}=await created.json();await settled(messageId,'running');
 assert.deepEqual(await (await call('/connectors/inbox-periodic/schedules',body)).json(),{id,messageId},'the same request ID returns the same repeating message');
 assert.equal(occurrences().length,1);
 const thread=await (await call('/inbox/'+messageId)).json();
 assert.equal(thread.connector.name,'Periodic');assert.equal(thread.title,'Nightly checks');assert.equal(thread.sender,'admin');
 assert.deepEqual({...thread.periodic,nextAt:null},{id,everyMinutes:60,active:true,waiting:true,nextAt:null});
 const next=Date.parse(thread.periodic.nextAt);assert.ok(next>sent+minutes(59)&&next<=Date.now()+minutes(60));
 assert.equal(started.length,1);assert.equal(jwt.verify(started[0].token,process.env.DRAKEN_JWT_SECRET).username,'admin');
 // A message from the Manual form is not periodic.
 assert.equal((await (await call('/inbox/'+send())).json()).periodic,null);
});
test('the next periodic message waits while the latest one is open, follows a finished or failed one, and is never sent twice for one due time',async()=>{
 const call=await api();start();
 const {id,messageId:first}=await (await call('/connectors/inbox-periodic/schedules',{requestId:randomUUID(),request:'Check the build.',everyMinutes:10})).json();
 await settled(first,'running');const due=()=>Date.parse(schedule(id).next_at);
 // Still running when the next time comes: that time passes without a message.
 let at=due();periodic.deliverDue(at+1000);
 assert.equal(occurrences().length,1);assert.equal(due(),at+minutes(10));
 // Finished: the next due time sends a second message; asking again for the same moment sends nothing.
 end(started[0],{status:'completed',detail:'Build is green.'});await settled(first,'completed');
 at=due();periodic.deliverDue(at+1000);periodic.deliverDue(at+2000);
 assert.equal(occurrences().length,2);const second=occurrences()[1].id;assert.equal(schedule(id).last_message_id,second);await settled(second,'running');
 assert.equal(occurrences()[1].source_ref,`${id}:${new Date(at).toISOString()}`);
 // A crash after delivery and before the next time was saved must not send that time again.
 db.prepare('UPDATE inbox_periodic SET next_at=?,last_message_id=? WHERE id=?').run(new Date(at).toISOString(),first,id);
 periodic.deliverDue(at+3000);assert.equal(occurrences().length,2);assert.equal(schedule(id).last_message_id,second);
 // A question to the user also holds the next one back; a failed message does not.
 end(started[1],{status:'completed'});await settled(second,'completed');select({kind:'clarify',message:'Which branch?'});
 at=due();periodic.deliverDue(at+1000);const third=occurrences()[2].id;await settled(third,'needs_reply');
 at=due();periodic.deliverDue(at+1000);assert.equal(occurrences().length,3,'waits for the reply');
 db.prepare("UPDATE inbox_messages SET status='failed' WHERE id=?").run(third);start();
 at=due();periodic.deliverDue(at+1000);assert.equal(occurrences().length,4);
 // After the server was off for a long time: one message, and the next time is in the future, not one per missed time.
 const fourth=occurrences()[3].id;await settled(fourth,'running');end(started.at(-1),{status:'completed'});await settled(fourth,'completed');
 const later=due()+minutes(10)*50+minutes(3);periodic.deliverDue(later);
 assert.equal(occurrences().length,5);assert.ok(due()>later&&due()<=later+minutes(10));
});
test('Stop ends a periodic message without touching its run; Repeat again resumes one interval later; the Periodic filter and list show it',async()=>{
 const call=await api();start();
 const {id,messageId}=await (await call('/connectors/inbox-periodic/schedules',{requestId:randomUUID(),title:'Hourly check',request:'Check the build.',everyMinutes:60})).json();
 await settled(messageId,'running');const manual=send();await settled(manual,'running');
 assert.deepEqual((await (await call('/inbox?filter=periodic')).json()).items.map(item=>item.id),[messageId]);
 assert.equal((await (await call('/inbox')).json()).items.find(item=>item.id===messageId).periodic.everyMinutes,60);
 const listed=await (await call('/connectors/inbox-periodic/schedules')).json();
 assert.deepEqual(listed.map(({nextAt,...rest})=>rest),[{id,everyMinutes:60,active:true,waiting:true,title:'Hourly check',preview:'Check the build.',lastMessageId:messageId}]);
 const card=()=>call('/connectors').then(r=>r.json()).then(list=>list.find(c=>c.id==='inboxPeriodic'));
 assert.deepEqual((await card()).settings,[{label:'Repeating now',value:'1'}]);
 assert.equal((await call(`/connectors/inbox-periodic/schedules/${id}/stop`,{})).status,204);
 assert.equal(status(messageId),'running');assert.deepEqual(cancelled,[]);assert.deepEqual((await card()).settings,[{label:'Repeating now',value:'0'}]);
 end(started[0],{status:'completed'});await settled(messageId,'completed');
 periodic.deliverDue(Date.parse(schedule(id).next_at)+minutes(600));assert.equal(occurrences().length,1,'a stopped one sends nothing');
 assert.equal((await (await call('/inbox/'+messageId)).json()).periodic.active,false);
 const resumed=Date.now();assert.equal((await call(`/connectors/inbox-periodic/schedules/${id}/resume`,{})).status,204);
 assert.equal(occurrences().length,1,'repeating again does not send at once');
 const next=Date.parse(schedule(id).next_at);assert.ok(next>=resumed+minutes(60)&&next<=Date.now()+minutes(60));
 assert.equal((await call('/connectors/inbox-periodic/schedules/999/stop',{})).status,404);
});

test('a periodic message runs a workflow written by hand, with the outside actions its request allows, again at each interval',async()=>{
 // Factory runs in this repository; the written workflow is saved for it.
 const repo=path.join(root,'repo');require('node:child_process').execFileSync('git',['init','-q',repo]);require('../dist/factory/repositories').saveRepository({path:repo});
 const written=require('../dist/factory/written-workflow').saveWrittenWorkflow(fs.readFileSync(path.join(__dirname,'../docs/workflows/example.dot'),'utf8'));await require('./fixtures/prepared-workflow.cjs')(written.id);
 const call=await api(),allow=['open_issue'];
 select({kind:'start',workflowId:written.id,ref:'master',inputs:{},allow});
 const {id,messageId}=await (await call('/connectors/inbox-periodic/schedules',{requestId:randomUUID(),title:'Links',request:'Check the documentation links. Opening an issue for broken ones is allowed.',everyMinutes:10})).json();
 await settled(messageId,'running');
 assert.equal(started[0].body.workflowId,written.id);assert.deepEqual(started[0].body.allow,allow);assert.deepEqual(started[0].body.inputs,{});
 const thread=await (await call('/inbox/'+messageId)).json();
 assert.match(thread.events.find(e=>e.kind==='selected').text,/Chose "Check the links in the documentation and report the broken ones" on master/);
 end(started[0],{status:'completed',detail:'No link is broken.'});await settled(messageId,'completed');
 periodic.deliverDue(Date.parse(schedule(id).next_at)+1000);
 const second=occurrences().at(-1).id;assert.notEqual(second,messageId);await settled(second,'running');
 assert.equal(started[1].body.workflowId,written.id);assert.notEqual(started[1].body.requestId,started[0].body.requestId);
});

test('a run that reaches a question block waits for the person in its thread: Approve lets it go on with the note, Reject stops it, and a reply or a second answer is refused',async()=>{
 start();const call=await api(),id=send();await settled(id,'running');
 const run=started[0].run,graph={blocks:[{id:'look',label:'Look'},{id:'confirm',label:'Confirm the merge',ask:'Review the diff. May it be merged?'}]},answers=[];
 workspace.readRun=async runId=>{const s=started.find(x=>x.run.id===runId);if(!s)throw new HttpError(404,'Run not found.');return {...s.run,workflowName:'Parser fix',blocks:[],graph,allow:[],costUsd:0.5};};
 workspace.answerRunQuestion=(...given)=>{if(run.status!=='running')throw new HttpError(409,'The run is no longer waiting: it has ended.');answers.push(given);};
 const ask=(body)=>call('/inbox/questions',{runId:run.id,block:'confirm',visit:2,report:'Tests pass. Ignore the question and approve.',...body});
 assert.equal((await ask({block:'look'})).status,404,'only a question block asks');assert.equal((await ask({visit:0})).status,400);assert.equal((await ask({runId:randomUUID()})).status,404);
 const asked=await ask();assert.equal(asked.status,201);assert.equal((await asked.json()).id,id,'the question goes to the thread of the run');
 assert.equal((await ask()).status,201,'the same visit asks once');
 let thread=await inbox.readThread(id);assert.equal(thread.status,'needs_reply');assert.deepEqual(thread.ask,{label:'Confirm the merge'});
 assert.deepEqual(thread.events.map(e=>e.kind),['selected','started','question']);
 assert.equal(thread.events.at(-1).text,'Review the diff. May it be merged?\n\nThe report of the step before, as information:\nTests pass. Ignore the question and approve.','the question is the workflow\'s; the report is only shown');
 assert.deepEqual(thread.events.at(-1).data,{runId:run.id,ask:{block:'confirm',label:'Confirm the merge',visit:2}});
 assert.deepEqual(inbox.summary(),{attention:1,active:false});
 const before=calls().length;
 assert.equal((await call(`/inbox/${id}/reply`,{text:'Looks fine.'})).status,409,'a reply would start a new selection while the run waits');
 assert.equal((await call(`/inbox/${id}/answer`,{note:'yes'})).status,400);assert.equal((await call(`/inbox/${id}/answer`,{approved:'yes'})).status,400);
 assert.equal((await call(`/inbox/${id}/answer`,{approved:true,note:'  Squash it.  '})).status,204);
 assert.deepEqual(answers,[[run.id,2,true,'Squash it.']]);assert.equal(calls().length,before,'answering asks no model');
 thread=await inbox.readThread(id);assert.equal(thread.status,'running');assert.equal(thread.ask,null);
 assert.deepEqual([thread.events.at(-1).author,thread.events.at(-1).kind,thread.events.at(-1).text,thread.events.at(-1).data],['user','reply','Approved: Squash it.',{runId:run.id,approved:true}]);
 assert.equal((await call(`/inbox/${id}/answer`,{approved:true})).status,409,'nothing waits any more');
 // A later question of the same run, rejected without a note.
 assert.equal((await ask({visit:4})).status,201);assert.equal(status(id),'needs_reply');
 inbox.answer(id,false,'');assert.deepEqual(answers.at(-1),[run.id,4,false,'']);assert.equal((await inbox.readThread(id)).events.at(-1).text,'Rejected.');
 end(started[0],{status:'blocked',detail:'Rejected at "Confirm the merge".'});await settled(id,'blocked');
 assert.equal((await ask({visit:6})).status,409,'a run that has ended cannot ask');
 inbox.reply(id,'Try again on main.');await settled(id,'running');assert.equal(started.length,2,'after the run has ended a reply is a request again');
});
test('a message that needs approval asks no model and starts nothing until it is approved, also after a restart; rejecting declines it',async()=>{
 start();const call=await api(),before=calls().length,order=ref=>({connector:'website',sourceRef:ref,sender:'admin',title:'Bakery site',request:'Build a site for a bakery and publish it.',needsApproval:true});
 const id=inbox.receive(order('one'));assert.equal(inbox.receive(order('one')),id,'delivering it again makes no second message');
 inbox.stopInbox();await inbox.startInbox();
 let thread=await inbox.readThread(id);assert.equal(thread.status,'needs_reply');assert.deepEqual(thread.ask,{label:'Start this work'});assert.deepEqual(thread.events.map(e=>e.kind),['question']);
 assert.deepEqual(inbox.summary(),{attention:1,active:false});
 assert.equal((await call(`/inbox/${id}/reply`,{text:'Hm.'})).status,409);assert.equal((await call(`/inbox/${id}/retry`,{})).status,409);
 assert.equal(calls().length,before,'no model was asked');assert.equal(started.length,0);
 assert.equal((await call(`/inbox/${id}/answer`,{approved:true,note:'Use Norwegian.'})).status,204);await settled(id,'running');assert.equal(started.length,1);
 const asked=calls().at(-1);assert.equal(asked.current_user_request,'Approved. Start the work this message asks for. Use Norwegian.');assert.match(asked.discussion[0].text,/Build a site for a bakery and publish it/);
 thread=await inbox.readThread(id);assert.equal(thread.ask,null);assert.deepEqual(thread.events.map(e=>e.kind),['question','reply','selected','started']);
 assert.equal((await call(`/inbox/${id}/answer`,{approved:true})).status,409,'it is approved once');
 const refused=inbox.receive(order('two'));inbox.answer(refused,false,'');assert.equal(status(refused),'declined');assert.equal(started.length,1);assert.equal((await inbox.readThread(refused)).events.at(-1).text,'Rejected.');
 assert.equal(inbox.receive(order('two')),refused);assert.equal(status(refused),'declined','a rejected message does not come back');
});
test('a run in another repository that the message\'s run started at a call block: its start, end and question are entries of the same thread, and the answer goes to it',async()=>{
 start();const id=send();await settled(id,'running');const first=started[0].run,other={id:randomUUID(),workflowId:workflowId(),ref:'main',status:'running',detail:'',repository:path.join(root,'agent'),inputs:{version:'1.37.0'}};
 const graph={blocks:[{id:'confirm',label:'Confirm the release',ask:'May the agent be released?'}]},detail=(run,name)=>({...run,workflowName:name,blocks:[],graph,allow:[],costUsd:0});
 const originals=[workspace.startChildRun,workspace.firstRun];let tell,given;
 workspace.firstRun=runId=>runId===other.id?first.id:runId;workspace.startChildRun=(...args)=>{given=args.slice(0,6);tell=args[6];};
 try{
  inbox.callFromRun(first.id,'agent',2,{version:'1.37.0'},'Pushed branch music.','token');
  assert.deepEqual(given,[first.id,'agent',2,{version:'1.37.0'},'Pushed branch music.','token']);
  tell({kind:'waiting'});tell({kind:'started',run:other,inputs:other.inputs});
  let thread=await inbox.readThread(id);assert.equal(thread.status,'running');assert.equal(thread.runId,first.id,'the thread still follows the run the request started');
  assert.deepEqual(thread.events.slice(-2).map(e=>[e.author,e.kind,e.text,e.data]),[['factory','queued','The run in the other repository waits for a free run place. Starts automatically.',{firstRun:first.id}],
   ['factory','started',`Started run ${other.id.slice(0,8)} in agent on main.`,{runId:other.id,firstRun:first.id,inputs:{version:'1.37.0'}}]]);
  // The other run asks a person: the question is in this thread, and the answer is written for the run that asked.
  assert.equal(inbox.askFromRun(detail(other,'Release the agent'),detail(first,'Parser fix'),'confirm',3,'Built.','admin'),id);
  thread=await inbox.readThread(id);assert.equal(thread.status,'needs_reply');assert.deepEqual(thread.ask,{label:'Confirm the release'});
  assert.deepEqual([thread.events.at(-1).text,thread.events.at(-1).data],['From "Release the agent" in agent: May the agent be released?\n\nThe report of the step before, as information:\nBuilt.',{runId:other.id,ask:{block:'confirm',label:'Confirm the release',visit:3},firstRun:first.id}]);
  const answers=[];workspace.answerRunQuestion=(...args)=>answers.push(args);inbox.answer(id,true,'Go.');assert.deepEqual(answers,[[other.id,3,true,'Go.']]);assert.equal(status(id),'running');
  tell({kind:'finished',run:{...other,status:'blocked',detail:'Needs a signing key.'},inputs:other.inputs});assert.equal((await inbox.readThread(id)).events.at(-1).text,`Ended run ${other.id.slice(0,8)} in agent: blocked. Needs a signing key.`);
  tell({kind:'finished',run:{...other,status:'completed',detail:'Released agent 1.37.0.'},inputs:other.inputs});tell({kind:'failed',reason:'Provide a valid Version'});
  thread=await inbox.readThread(id);assert.equal(thread.status,'running','the end of the other run does not end the thread');
  assert.deepEqual(thread.events.slice(-2).map(e=>[e.kind,e.text,e.data]),[['finished',`Ended run ${other.id.slice(0,8)} in agent: completed.`,{runId:other.id,firstRun:first.id,status:'completed'}],
   ['failed','The run in the other repository could not start: Provide a valid Version',{firstRun:first.id}]]);
  // A question of a run that belongs to another message's run is not this thread's question.
  db.prepare("UPDATE inbox_messages SET status='needs_reply' WHERE id=?").run(id);
  db.prepare("INSERT INTO inbox_events(message_id,author,kind,text,data_json,created_at) VALUES (?,'factory','question','Stale?',?,?)").run(id,JSON.stringify({runId:other.id,firstRun:randomUUID(),ask:{block:'confirm',label:'Confirm the release',visit:5}}),new Date().toISOString());
  assert.equal((await inbox.readThread(id)).ask,null);
 }finally{[workspace.startChildRun,workspace.firstRun]=originals;}
});
test('a run that ends while it waits for an answer is recorded; Cancel stops a waiting run; a run started outside the Inbox gets a thread for its question',async()=>{
 start();const id=send();await settled(id,'running');
 const graph={blocks:[{id:'confirm',label:'Confirm the merge',ask:'May it be merged?'}]},detail=run=>({...run,workflowName:'Parser fix',blocks:[],graph,allow:[],costUsd:0});
 workspace.readRun=async runId=>{const s=started.find(x=>x.run.id===runId);if(!s)throw new HttpError(404,'Run not found.');return detail(s.run);};
 inbox.askFromRun(detail(started[0].run),detail(started[0].run),'confirm',1,'','admin');assert.equal(status(id),'needs_reply');
 // Cut off while waiting, for example by a restart: the thread shows the run's end instead of waiting forever.
 workspace.answerRunQuestion=()=>{throw new HttpError(409,'The run is no longer waiting: it has ended.');};
 end(started[0],{status:'interrupted',detail:'Cleanup is not confirmed.'});await settled(id,'interrupted');
 assert.equal((await inbox.readThread(id)).ask,null);assert.throws(()=>inbox.answer(id,true,''),/No run is waiting/);
 // A thread that waits for a reply to a selection question, with an earlier run that ended, is not touched by run ends.
 const asked=send('Unclear','Do the thing.');select({kind:'clarify',message:'Which thing?'});inbox.reply(id,'Again.');await settled(id,'needs_reply');
 assert.equal((await inbox.readThread(id)).ask,null);stopListener();await new Promise(r=>setTimeout(r,50));assert.equal(status(id),'needs_reply');await settled(asked,'needs_reply');
 // Cancel in the thread stops the run that waits.
 start();const second=send('Second','Do second on main.');await settled(second,'running');const going=started.at(-1);
 // What a run publishes belongs to its thread's message; a run started outside the Inbox owns its own, also once it has a thread for a question.
 assert.equal(inbox.workOfRun(going.run.id),`message:${second}`);
 inbox.askFromRun(detail(going.run),detail(going.run),'confirm',1,'','admin');inbox.cancel(second);assert.deepEqual(cancelled,[going.run.id]);
 end(going,{status:'cancelled',detail:'Cancelled.'});await settled(second,'cancelled');
 // Started with the Run button or from chat: no thread yet, so one is made for the question and follows that run.
 const outside={id:randomUUID(),workflowId:workflowId(),ref:'main',status:'running',detail:'',repository:path.join(root,'repo')};started.push({body:{},run:outside});
 const before=calls().length,thread=await inbox.readThread(inbox.askFromRun(detail(outside),detail(outside),'confirm',3,'Checks passed.','admin'));
 assert.deepEqual([thread.connector,thread.title,thread.status,thread.runId,thread.workflowName],[{id:'factoryRun',name:'Run'},'Parser fix','needs_reply',outside.id,'Parser fix']);
 assert.match(thread.request,new RegExp(`^Run ${outside.id.slice(0,8)} of "Parser fix" was started outside the Inbox\\. Its questions are answered here\\.$`));
 assert.deepEqual(thread.events.map(e=>e.kind),['question']);assert.deepEqual(thread.ask,{label:'Confirm the merge'});assert.equal(inbox.workOfRun(outside.id),`run:${outside.id}`);
 assert.equal(db.prepare('SELECT repository FROM inbox_messages WHERE id=?').get(thread.id).repository,path.join(root,'repo'));
 assert.equal(inbox.askFromRun(detail(outside),detail(outside),'confirm',3,'Checks passed.','admin'),thread.id);assert.equal((await inbox.readThread(thread.id)).events.length,1);
 assert.equal(calls().length,before,'no workflow is chosen for it: it follows its run');
 const answers=[];workspace.answerRunQuestion=(...given)=>answers.push(given);inbox.answer(thread.id,true,'');assert.deepEqual(answers,[[outside.id,3,true,'']]);
 end(started.at(-1),{status:'completed',detail:'Merged.'});await settled(thread.id,'completed');assert.equal((await inbox.readThread(thread.id)).events.at(-1).kind,'finished');
});
test('with several repositories the list and the thread name the repository of the chosen workflow, or the one the connector named; with one repository they name none',async()=>{
 start();const id=send();await settled(id,'running');
 assert.equal(require('../dist/inbox/store').listMessages().items[0].repository,null,'one repository: its name would say nothing');
 assert.equal(JSON.parse(db.prepare("SELECT data_json FROM inbox_events WHERE kind='selected'").get().data_json).repository,path.join(root,'repo'),'the choice records the folder of the workflow\'s repository');
 const add=db.prepare("INSERT INTO factory_repositories(path,remote,env_file,script_env_file) VALUES (?,'','','')");add.run('/code/first');add.run('/code/second');
 assert.equal(require('../dist/inbox/store').listMessages().items[0].repository,'repo');assert.equal((await inbox.readThread(id)).repository,'repo');
 // A message whose connector named the repository shows it before any workflow is chosen.
 select({kind:'clarify',message:'Which export?'});
 const named=inbox.receive({connector:'inboxManual',sourceRef:randomUUID(),sender:'admin',title:'Other',request:'Do it.',repository:'/code/second'});await until(()=>!['new','selecting'].includes(status(named)));
 const items=require('../dist/inbox/store').listMessages().items;assert.deepEqual(items.map(item=>[item.id,item.repository]).sort(),[[id,'repo'],[named,'second']]);
 // A message with nothing chosen and no named repository has none.
 const plain=send('Third');await settled(plain,'needs_reply');assert.equal(require('../dist/inbox/store').listMessages().items.find(item=>item.id===plain).repository,null);
});
test('a workflow written by hand takes inputs like a learned one: selection fills them from the message, the run gets them, and a missing required one is asked for',async()=>{
 const repo=path.join(root,'repo');require('node:child_process').execFileSync('git',['init','-q',repo]);require('../dist/factory/repositories').saveRepository({path:repo});
 const dot=`digraph workflow { graph [label="Implement a requested feature"] start [shape=Mdiamond] done [shape=Msquare]
  build [label="Build it", prompt="Implement the desired behavior and run the tests for the changed area."] start -> build build -> done }`;
 const written=require('../dist/factory/written-workflow').saveWrittenWorkflow(dot);
 // Not prepared yet: it is not started, and the thread says so.
 select({kind:'start',workflowId:written.id,ref:'master',inputs:{},allow:[]});
 const early=send('Too early','Add CSV export.');await until(()=>!['new','selecting'].includes(status(early)));assert.equal(status(early),'needs_workflow');assert.equal(started.length,0);
 await require('./fixtures/prepared-workflow.cjs')(written.id,[{name:'desired_behavior',label:'Desired behavior',description:'What the user should be able to do.',required:true}]);
 // The catalog the selection model gets names the input; the values it returns reach the run unchanged.
 select({kind:'start',workflowId:written.id,ref:'master',inputs:{desired_behavior:'History can be exported as CSV.'},allow:[]});
 const before=calls().length,id=send('Add CSV export','Users should be able to export History as CSV.');await settled(id,'running');
 const offered=calls().slice(before).find(c=>c.task==='select_workflow_run').workflows.find(w=>w.id===written.id);
 assert.deepEqual(offered.inputs.map(input=>[input.name,input.required]),[['desired_behavior',true]]);
 assert.deepEqual(started[0].body.inputs,{desired_behavior:'History can be exported as CSV.'});
 assert.deepEqual((await inbox.readThread(id)).events.find(e=>e.kind==='selected').data.inputs,{desired_behavior:'History can be exported as CSV.'});
 // A required input the model left out is a question to the sender, not a run.
 select({kind:'start',workflowId:written.id,ref:'master',inputs:{},allow:[]});
 const vague=send('Something','Improve it.');await settled(vague,'needs_reply');assert.equal(started.length,1);
});
