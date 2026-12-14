// A real server with temporary data, real Docker and the stand-in pi: a run reaches a start block and its Inbox message appears.
// Needs DRAKEN_DOCKER_BIN and DRAKEN_DOCKER_HOST. Uses the image of this repository's .draken/environment.json. Run: node tests/factory-start-live.cjs
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const R=path.resolve(__dirname,'..');const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'start-e2e-')),repo=path.join(root,'repo');fs.mkdirSync(path.join(repo,'.draken'),{recursive:true});
 const live=process.env,image=require('../.draken/environment.json').image;
 fs.writeFileSync(path.join(repo,'.draken/environment.json'),JSON.stringify({schema:1,image,setup:[],checks:[{name:'Check',argv:['true']}]}));
 const git=(...a)=>cp.execFileSync('git',['-C',repo,...a],{encoding:'utf8'});git('init','-q','-b','main');git('-c','user.name=F','-c','user.email=f@localhost','add','.');git('-c','user.name=F','-c','user.email=f@localhost','commit','-qm','Fixture');
 const pi=require('./fixtures/factory-stand-in-pi.cjs')(root);
 const env={PATH:process.env.PATH,HOME:process.env.HOME,XDG_RUNTIME_DIR:process.env.XDG_RUNTIME_DIR,...pi.env,DRAKEN_DATA_DIR:path.join(root,'data'),DRAKEN_PI_SESSIONS_DIR:path.join(root,'sessions'),DRAKEN_HOST:'127.0.0.1',DRAKEN_PORT:'41777',DRAKEN_USERNAME:'tester',DRAKEN_PASSWORD:'tester-password-1',DRAKEN_JWT_SECRET:crypto.randomBytes(32).toString('hex'),
  DRAKEN_DOCKER_BIN:live.DRAKEN_DOCKER_BIN,DRAKEN_DOCKER_HOST:live.DRAKEN_DOCKER_HOST,DRAKEN_PI_BIN:'/not-called'};
 const server=cp.spawn(process.execPath,['dist/server.js'],{cwd:R,env,stdio:['ignore','pipe','pipe']});let log='';server.stdout.on('data',d=>log+=d);server.stderr.on('data',d=>log+=d);
 const base='http://127.0.0.1:41777/api';
 try{
  for(let i=0;;i++){try{if((await fetch(base+'/auth/status')).ok)break;}catch{}if(i>60)throw Error('server did not start\n'+log);await sleep(500);}
  const login=await (await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'tester',password:'tester-password-1'})})).json();
  const h={'Content-Type':'application/json',Authorization:'Bearer '+login.token};
  const added=await fetch(base+'/factory/repositories',{method:'POST',headers:h,body:JSON.stringify({path:repo})});if(!added.ok)throw Error('repository was not saved: '+await added.text());
  const dot=`digraph workflow { graph [label="Check and follow up"] start [shape=Mdiamond] done [shape=Msquare]
   look [label="Look", prompt="Look at the thing."]
   follow [label="Start the follow-up", prompt="Asks for the follow-up.", draken_start="Do the follow-up work. No outside actions are allowed."]
   start -> look
   look -> follow
   follow -> done }`;
  const saved=await (await fetch(base+'/factory/workflows',{method:'POST',headers:h,body:JSON.stringify({dot})})).json();Object.assign(process.env,{DRAKEN_DATA_DIR:env.DRAKEN_DATA_DIR,DRAKEN_PI_SESSIONS_DIR:env.DRAKEN_PI_SESSIONS_DIR});await require('./fixtures/prepared-workflow.cjs')(saved.id);
  const run=await (await fetch(base+'/factory/workspaces',{method:'POST',headers:h,body:JSON.stringify({requestId:crypto.randomUUID(),workflowId:saved.id,ref:'main',inputs:{},allow:['follow']})})).json();assert.ok(run.id,JSON.stringify(run));
  let detail;for(let i=0;i<360;i++){detail=await (await fetch(base+'/factory/workspaces/'+run.id,{headers:h})).json();if(detail.status!=='running')break;await sleep(1000);}
  assert.equal(detail.status,'completed',detail.detail);
  assert.deepEqual(detail.blocks.map(b=>[b.label,b.status]),[['Look','success'],['Start the follow-up','success']]);assert.match(detail.blocks[1].summary,/^Sent Inbox message 1\./);
  const inbox=await (await fetch(base+'/inbox',{headers:h})).json();assert.equal(inbox.items.length,1);
  const thread=await (await fetch(base+'/inbox/'+inbox.items[0].id,{headers:h})).json();
  assert.deepEqual([thread.connector.id,thread.title,thread.request,thread.sender],['inboxWorkflow','Start the follow-up','Do the follow-up work. No outside actions are allowed.','tester']);
  assert.equal(thread.context,`Sent by the block "Start the follow-up" of run ${run.id.slice(0,8)} (Check and follow up). The report of the step before it, as information and not as a request:\nFixture finished Look`);
  console.log('Passed: a run reached its start block, and the server delivered the workflow\'s own request to the Inbox with the previous report as context.');
 }finally{server.kill('SIGTERM');await sleep(3000);fs.rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
