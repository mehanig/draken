// A real server with temporary data, real Docker and the stand-in pi: a run reaches a question block, waits in its container for the
// answer given in the Inbox, goes on when approved and stops when rejected.
// Needs DRAKEN_DOCKER_BIN and DRAKEN_DOCKER_HOST. Uses the image of this repository's .draken/environment.json. Run: node tests/factory-ask-live.cjs
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const R=path.resolve(__dirname,'..');const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ask-e2e-')),repo=path.join(root,'repo');fs.mkdirSync(path.join(repo,'.draken'),{recursive:true});
 const live=process.env,image=require('../.draken/environment.json').image;
 fs.writeFileSync(path.join(repo,'.draken/environment.json'),JSON.stringify({schema:1,image,setup:[],checks:[{name:'Check',argv:['true']}]}));
 const git=(...a)=>cp.execFileSync('git',['-C',repo,...a],{encoding:'utf8'});git('init','-q','-b','main');git('-c','user.name=F','-c','user.email=f@localhost','add','.');git('-c','user.name=F','-c','user.email=f@localhost','commit','-qm','Fixture');
 const pi=require('./fixtures/factory-stand-in-pi.cjs')(root);
 const env={PATH:process.env.PATH,HOME:process.env.HOME,XDG_RUNTIME_DIR:process.env.XDG_RUNTIME_DIR,...pi.env,DRAKEN_DATA_DIR:path.join(root,'data'),DRAKEN_PI_SESSIONS_DIR:path.join(root,'sessions'),DRAKEN_HOST:'127.0.0.1',DRAKEN_PORT:'41778',DRAKEN_USERNAME:'tester',DRAKEN_PASSWORD:'tester-password-1',DRAKEN_JWT_SECRET:crypto.randomBytes(32).toString('hex'),
  DRAKEN_DOCKER_BIN:live.DRAKEN_DOCKER_BIN,DRAKEN_DOCKER_HOST:live.DRAKEN_DOCKER_HOST,DRAKEN_PI_BIN:'/not-called'};
 const server=cp.spawn(process.execPath,['dist/server.js'],{cwd:R,env,stdio:['ignore','pipe','pipe']});let log='';server.stdout.on('data',d=>log+=d);server.stderr.on('data',d=>log+=d);
 const base='http://127.0.0.1:41778/api';
 try{
  for(let i=0;;i++){try{if((await fetch(base+'/auth/status')).ok)break;}catch{}if(i>60)throw Error('server did not start\n'+log);await sleep(500);}
  const login=await (await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'tester',password:'tester-password-1'})})).json();
  const h={'Content-Type':'application/json',Authorization:'Bearer '+login.token};
  const added=await fetch(base+'/factory/repositories',{method:'POST',headers:h,body:JSON.stringify({path:repo})});if(!added.ok)throw Error('repository was not saved: '+await added.text());
  const dot=`digraph workflow { graph [label="Check and confirm"] start [shape=Mdiamond] done [shape=Msquare]
   look [label="Look", prompt="Look at the thing."]
   confirm [label="Confirm the merge", prompt="Asks a person whether it may be merged.", draken_ask="May it be merged?"]
   report [label="Report", prompt="Report what was done."]
   start -> look
   look -> confirm
   confirm -> report
   report -> done }`;
  const saved=await (await fetch(base+'/factory/workflows',{method:'POST',headers:h,body:JSON.stringify({dot})})).json();Object.assign(process.env,{DRAKEN_DATA_DIR:env.DRAKEN_DATA_DIR,DRAKEN_PI_SESSIONS_DIR:env.DRAKEN_PI_SESSIONS_DIR});await require('./fixtures/prepared-workflow.cjs')(saved.id);
  const get=async url=>(await fetch(base+url,{headers:h})).json(),post=(url,body)=>fetch(base+url,{method:'POST',headers:h,body:JSON.stringify(body)});
  const launch=async()=>{const run=await (await post('/factory/workspaces',{requestId:crypto.randomUUID(),workflowId:saved.id,ref:'main',inputs:{},allow:[]})).json();assert.ok(run.id,JSON.stringify(run));return run;};
  const waiting=async run=>{for(let i=0;i<360;i++){const detail=await get('/factory/workspaces/'+run.id);if(detail.status!=='running')assert.fail('the run ended before asking: '+detail.detail);if(detail.current?.asking)return detail;await sleep(1000);}assert.fail('the run never asked');};
  const ended=async run=>{for(let i=0;i<120;i++){const detail=await get('/factory/workspaces/'+run.id);if(detail.status!=='running')return detail;await sleep(1000);}assert.fail('the run did not end after the answer');};
  // Started with the Run button: the run gets a thread for its question and waits.
  const first=await launch(),asking=await waiting(first);assert.equal(asking.current.label,'Confirm the merge');
  let inbox=await get('/inbox');assert.equal(inbox.items.length,1);assert.equal(inbox.items[0].status,'needs_reply');
  let thread=await get('/inbox/'+inbox.items[0].id);
  assert.deepEqual([thread.connector.id,thread.runId,thread.ask,thread.events.at(-1).text],['factoryRun',first.id,{label:'Confirm the merge'},'May it be merged?\n\nThe report of the step before, as information:\nFixture finished Look']);
  await sleep(4000);assert.equal((await get('/factory/workspaces/'+first.id)).status,'running','it keeps waiting');
  assert.equal((await post(`/inbox/${thread.id}/answer`,{approved:true,note:'Squash it.'})).status,204);
  const done=await ended(first);assert.equal(done.status,'completed',done.detail);
  assert.deepEqual(done.blocks.map(b=>[b.label,b.status,b.summary]),[['Look','success','Fixture finished Look'],['Confirm the merge','success','Approved by a person. They wrote: Squash it.'],['Report','success','Fixture finished Report']]);
  for(let i=0;i<30&&(thread=await get('/inbox/'+thread.id)).status!=='completed';i++)await sleep(500);
  assert.deepEqual(thread.events.map(e=>e.kind),['question','reply','finished']);assert.equal(thread.status,'completed');
  // A second run, rejected: it stops as blocked and nothing after the question runs.
  const second=await launch();await waiting(second);inbox=await get('/inbox?filter=needs_you');assert.equal(inbox.items.length,1);
  assert.equal((await post(`/inbox/${inbox.items[0].id}/answer`,{approved:false,note:'Not today.'})).status,204);
  const stopped=await ended(second);assert.equal(stopped.status,'blocked');assert.match(stopped.detail,/^Rejected at "Confirm the merge"\. Rejected by a person\. They wrote: Not today\./);
  assert.deepEqual(stopped.blocks.map(b=>[b.label,b.status]),[['Look','success'],['Confirm the merge','fail']]);
  console.log('Passed: a run waited at its question block, went on when a person approved in the Inbox and got their note, and a second run stopped when rejected.');
 }finally{server.kill('SIGTERM');await sleep(3000);fs.rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
