// Real Docker, stand-in pi: the whole path of a Factory run with the agent inside the container, without a model.
// Needs DRAKEN_DOCKER_BIN and DRAKEN_DOCKER_HOST. Uses the image of this repository's .draken/environment.json, or DRAKEN_LIVE_IMAGE. Run: node tests/factory-agent-live.cjs
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {workflowLocation}=require('../dist/factory/location'),{sessionPlan}=require('../dist/factory-enrichment'),graphs=require('./fixtures/workflow-graph.cjs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 process.umask(0o077);const root=fs.mkdtempSync(path.join(os.tmpdir(),'factory-agent-live-')),repo=path.join(root,'repo');console.log('Receipts:',root);
 const pi=require('./fixtures/factory-stand-in-pi.cjs')(root),agent=pi.agent;
 fs.mkdirSync(repo);fs.mkdirSync(path.join(repo,'.draken'));
 const image=process.env.DRAKEN_LIVE_IMAGE||require('../.draken/environment.json').image;fs.writeFileSync(path.join(repo,'.draken/environment.json'),JSON.stringify({schema:1,image,setup:[],checks:[{name:'Check',argv:['node','verify.cjs']}]}));fs.writeFileSync(path.join(repo,'verify.cjs'),'throw Error("Host must not automatically run suggested checks");');
 for(const file of ['package.json','tests/existing.cjs','scripts/existing.cjs','.github/workflows/existing.yml']){fs.mkdirSync(path.dirname(path.join(repo,file)),{recursive:true});fs.writeFileSync(path.join(repo,file),file==='package.json'?'{"name":"fixture","version":"1.0.0"}':'original');}
 // A project skill exists only in the commit, not in the working folder: the run must read it from its own checkout.
 fs.mkdirSync(path.join(repo,'.pi/skills/careful'),{recursive:true});fs.writeFileSync(path.join(repo,'.pi/skills/careful/SKILL.md'),'---\nname: careful\n---\nWork carefully.\n');
 const git=(...a)=>cp.execFileSync('git',['-C',repo,...a],{encoding:'utf8'});git('init','-q');git('-c','user.name=Fixture','-c','user.email=fixture@localhost','add','.');git('-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','-qm','Fixture');
 fs.writeFileSync(path.join(repo,'second'),'second commit');git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','-qm','Second');
 fs.rmSync(path.join(repo,'.pi'),{recursive:true});
 const environmentFile=path.join(root,'task.env');fs.writeFileSync(environmentFile,'WORKFLOW_TEST_TOKEN=configured-for-worker\n',{mode:0o600});
 const scriptEnvironmentFile=path.join(root,'script.env');fs.writeFileSync(scriptEnvironmentFile,'SCRIPT_TOKEN=only-for-scripts\n',{mode:0o600});
 // The script of the fixture graph's script block, kept beside the brief the way a run keeps it.
 fs.mkdirSync(path.join(root,'scripts/12345678'),{recursive:true});fs.writeFileSync(path.join(root,'scripts/12345678/act.mjs'),`import fs from 'node:fs';
let input='';for await(const part of process.stdin)input+=part;
const refused=file=>{try{fs.writeFileSync(file,'x');return false;}catch{return true;}};
console.log(JSON.stringify({token:process.env.SCRIPT_TOKEN,agentToken:process.env.WORKFLOW_TEST_TOKEN??null,previous:JSON.parse(input).previous,checkout:fs.existsSync('/workspace/repo'),user:process.getuid(),readOnly:refused(new URL(import.meta.url).pathname)&&refused('/factory/scripts/new.mjs')}));
`);
 const location=workflowLocation(repo).key,workflow={id:'fixture',revision:'1',locationKey:location,purpose:'Fixture lifecycle',appliesWhen:'Testing host control',method:['Inspect','Edit','Test'],limitations:['Stand-in pi, not a paid model proof']};
 const env={...process.env,...pi.env,DRAKEN_PI_BIN:'/not-called',DRAKEN_FACTORY_TOKEN:'host-only-not-forwarded',DRAKEN_WORKSPACE_ENV_FILE:environmentFile,DRAKEN_WORKSPACE_SCRIPT_ENV_FILE:scriptEnvironmentFile,DRAKEN_WORKSPACE_REMOTE:'https://github.com/mehanig/draken.git'};delete env.DRAKEN_WORKSPACE_LOCATION_KEY;
 const docker=(args,input)=>cp.execFileSync(env.DRAKEN_DOCKER_BIN,args,{env:{...env,DOCKER_HOST:env.DRAKEN_DOCKER_HOST},input,encoding:'utf8',timeout:120000});
 const skilled=()=>{const value=graphs.single();value.blocks[0].skills=['careful'];return value;};
 function start(name,task,maxCalls,graph=skilled,allow=[],extra={}){const brief=path.join(root,name+'.json'),out=path.join(root,name);fs.writeFileSync(brief,JSON.stringify({plan:sessionPlan(workflow,task,location,require('./fixtures/workflow-enrichment.cjs')(workflow),maxCalls),graph:graph(),allow,...extra,authorization:{kind:'operator'}}));const child=cp.spawn(process.execPath,['scripts/factory-workspace.cjs',repo,'HEAD',out,brief],{env,stdio:['ignore','pipe','pipe']});let log='';child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);return {out,child,log:()=>log,done:new Promise(resolve=>child.once('close',resolve))};}
 const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
 const everyFile=dir=>fs.readdirSync(dir,{withFileTypes:true,recursive:true}).filter(entry=>entry.isFile()).map(entry=>path.join(entry.parentPath,entry.name));

 const limited=start('allowance','fixture-budget',1);assert.equal(await limited.done,1,limited.log());const budget=json(path.join(limited.out,'result.json'));assert.equal(budget.modelCalls,1);assert.match(budget.detail,/allowance/);assert.equal(budget.accountingComplete,true);
 const piTag=json(path.join(limited.out,'image.json')).pi;assert.match(piTag,/^draken-pi:[a-f0-9]{64}$/,'pi is installed into its own image');
 assert.ok(fs.readFileSync(path.join(limited.out,'events.jsonl'),'utf8').includes('Install pi into the run image'),'the first run installs pi');

 const edited=start('edits','fixture-edit-files',2);assert.equal(await edited.done,0,edited.log());assert.equal(json(path.join(edited.out,'result.json')).status,'completed');
 assert.ok(!fs.readFileSync(path.join(edited.out,'events.jsonl'),'utf8').includes('Install pi into the run image'),'later runs reuse the image with pi');
 const patch=fs.readFileSync(path.join(edited.out,'changes.patch'),'utf8');for(const file of ['package.json','verify.cjs','tests/existing.cjs','scripts/existing.cjs','.github/workflows/existing.yml'])assert.ok(patch.includes(file));assert.ok(!fs.readFileSync(path.join(edited.out,'container.json'),'utf8').includes('configured-for-worker'));
 // A run that continues another gets that run's changes as a file, and its own changes are collected as a file: neither has a
 // size limit. Here the earlier changes include a 12 MB file that does not compress, more than was ever allowed before.
 {const clone=path.join(root,'continue-source');cp.execFileSync('git',['clone','-q',repo,clone]);const inClone=(...a)=>cp.execFileSync('git',['-C',clone,...a],{maxBuffer:64*1024*1024});
  inClone('apply','--binary',path.join(edited.out,'changes.patch'));fs.writeFileSync(path.join(clone,'large.bin'),crypto.randomBytes(12*1024*1024));inClone('add','--all');
  fs.writeFileSync(path.join(root,'continue.patch'),inClone('diff','--cached','--binary','HEAD'),{mode:0o600});assert.ok(fs.statSync(path.join(root,'continue.patch')).size>12*1024*1024);
  const expected=crypto.createHash('sha256').update(fs.readFileSync(path.join(clone,'large.bin'))).digest('hex');
  const next=start('continued','fixture-edit-files',2,skilled,[],{continued:{run:'edits',summary:'Edited files.'}});assert.equal(await next.done,0,next.log());
  const events=fs.readFileSync(path.join(next.out,'events.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(events.find(e=>e.type==='stage-result'&&e.name==="Apply the previous run's changes").code,0);
  const saved=events.find(e=>e.type==='patch-saved');assert.equal(saved.bytes,fs.statSync(path.join(next.out,'changes.patch')).size);assert.ok(saved.bytes>12*1024*1024,'the collected changes are as large as they are');
  assert.equal(fs.existsSync(path.join(next.out,'changes.patch.part')),false);
  // The collected patch holds the large file byte for byte.
  const check=path.join(root,'continue-check');cp.execFileSync('git',['clone','-q',repo,check]);cp.execFileSync('git',['-C',check,'apply','--binary',path.join(next.out,'changes.patch')]);
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(check,'large.bin'))).digest('hex'),expected);
 }
 // What the agent wrote is on the host and readable, with no login in it.
 assert.equal(json(path.join(edited.out,'agent/result.json')).sessionId,'fixture-session');assert.equal(fs.readFileSync(path.join(edited.out,'agent/sessions/fixture.jsonl'),'utf8'),'{"type":"session"}\n');
 assert.deepEqual(fs.readdirSync(path.join(edited.out,'agent')).filter(file=>file.startsWith('block-')),['block-1-work.json']);
 for(const file of everyFile(edited.out))assert.ok(!/fixture-access|fixture-refresh/.test(fs.readFileSync(file,'latin1')),'no login in '+file);

 const blocked=start('blocked','fixture-blocked',2);assert.equal(await blocked.done,1,blocked.log());assert.equal(json(path.join(blocked.out,'result.json')).status,'blocked');

 // A script block: the host runs the workflow's script in a container of its own, with the script credentials and nothing of the agent's.
 const scripted=start('script','fixture-script',4,graphs.withScript,['act']);assert.equal(await scripted.done,0,scripted.log());
 const blocks=fs.readdirSync(path.join(scripted.out,'agent')).filter(file=>file.startsWith('block-')).sort();assert.deepEqual(blocks,['block-1-look.json','block-2-act.json','block-3-report.json']);
 assert.deepEqual(JSON.parse(json(path.join(scripted.out,'agent/block-2-act.json')).summary),{token:'only-for-scripts',agentToken:null,previous:'Fixture finished Look',checkout:false,user:65532,readOnly:true});
 assert.equal(json(path.join(scripted.out,'result.json')).modelCalls,4,'two model blocks, two calls each from the stand-in');
 const scriptEvents=fs.readFileSync(path.join(scripted.out,'events.jsonl'),'utf8').trim().split('\n').map(JSON.parse).filter(event=>event.type==='script-result');
 assert.deepEqual(scriptEvents.map(event=>[event.block,event.script,event.code]),[['act','12345678/act.mjs',0]]);
 assert.ok(!fs.readFileSync(path.join(scripted.out,'progress.jsonl'),'utf8').includes('only-for-scripts'),'what a script printed is not in the progress file');
 // Not allowed as an outside action: the run ends before it, and the script is not run.
 const unallowed=start('unallowed','fixture-script',4,graphs.withScript);assert.equal(await unallowed.done,0,unallowed.log());
 assert.ok(!fs.readFileSync(path.join(unallowed.out,'events.jsonl'),'utf8').includes('script-re'));

 // The host's token is now due for renewal in a moment; the next run must get the refreshed one while it is going.
 const stored=json(path.join(agent,'auth.json'));stored.fixture.expires=Date.now()+6000;fs.writeFileSync(path.join(agent,'auth.json'),JSON.stringify(stored));
 const cancelled=start('cancel','fixture-cancel',3);try{
  for(let i=0;;i++){if(i>240)throw Error('Agent did not reach long command\n'+cancelled.log());const progress=path.join(cancelled.out,'events.jsonl');if(fs.existsSync(progress)&&fs.readFileSync(progress,'utf8').includes('long-command'))break;await sleep(500);}
  const resources=json(path.join(cancelled.out,'resources.json')),container=resources.container;
  const inside=script=>docker(['exec','-i',container,'node','-'],script);
  assert.equal(JSON.parse(docker(['inspect',container]))[0].HostConfig.NetworkMode,'bridge');
  assert.equal(inside("const fs=require('fs'),a=require('node:assert/strict');a.equal(process.getuid(),65532);a.equal(fs.existsSync('/var/run/docker.sock'),false);a.equal(fs.existsSync('/factory/tool.cjs'),false);"
   +"a.throws(()=>fs.writeFileSync('/factory/runner.cjs','x'));a.throws(()=>fs.writeFileSync('/etc/changed','x'));a.equal(fs.existsSync('/home/"+os.userInfo().username+"'),false);"
   +"a.ok(fs.existsSync('/factory/pi/node_modules/@earendil-works/pi-coding-agent/dist/index.js'));a.match(fs.readFileSync('/workspace/repo/.pi/skills/careful/SKILL.md','utf8'),/Work carefully/);console.log('isolated')"),'isolated\n');
  const environment=docker(['exec',container,'env']);assert.match(environment,/WORKFLOW_TEST_TOKEN=configured-for-worker/);assert.doesNotMatch(environment,/SCRIPT_TOKEN|only-for-scripts|host-only-not-forwarded|DRAKEN_FACTORY_TOKEN|PI_SESSION|API_KEY|AUTH_TOKEN|fixture-access|fixture-refresh/);
  assert.match(inside("fetch('https://registry.npmjs.org/draken/0.10.0').then(r=>r.json()).then(p=>console.log(p.version))"),/0\.10\.0/,'ordinary network access');
  // The login: only in the container's temporary storage, an access token without the refresh token, replaced when the host refreshes.
  const login=()=>JSON.parse(docker(['exec',container,'cat','/tmp/pi-auth/auth.json'])).fixture;
  for(let i=0;login().access!=='fixture-access-2';i++){if(i>60)throw Error('The container never got the refreshed token: '+JSON.stringify(login()));await sleep(500);}
  assert.equal(login().refresh,'kept-on-the-host');assert.equal(json(path.join(agent,'auth.json')).fixture.refresh,'fixture-refresh-secret-2','the host refreshed and kept the refresh token');
  assert.ok(!JSON.stringify(JSON.parse(docker(['inspect',container]))).includes('fixture-access'),'the login is not in the container\'s description');
  cancelled.child.kill('SIGTERM');assert.equal(await cancelled.done,1,cancelled.log());
  const result=json(path.join(cancelled.out,'result.json'));assert.equal(result.status,'cancelled');assert.equal(result.modelCalls,1);assert.match(fs.readFileSync(path.join(cancelled.out,'changes.patch'),'utf8'),/retained before cancellation/);
  assert.equal(json(path.join(cancelled.out,'agent/result.json')).status,'cancelled','the agent recorded that it was stopped');
  assert.equal(json(path.join(cancelled.out,'export-container.json')).Mounts.find(mount=>mount.Destination==='/workspace').RW,false);
  assert.equal(docker(['ps','-aq','--filter','label=draken.factory.run='+resources.prefix]).trim(),'');
  assert.equal(fs.existsSync(path.join(repo,'cancelled.txt')),false);assert.equal(git('status','--porcelain'),' D .pi/skills/careful/SKILL.md\n','the host checkout is as it was');
  for(const file of everyFile(cancelled.out))assert.ok(!/fixture-access|fixture-refresh/.test(fs.readFileSync(file,'latin1')),'no login in '+file);
  // Everything the container wrote can be removed by this user.
  fs.rmSync(cancelled.out,{recursive:true});fs.rmSync(edited.out,{recursive:true});fs.rmSync(scripted.out,{recursive:true});
  console.log('Passed: pi in the run image, call limit, edits with pi\'s own tools, access-token-only login renewed during the run, a script block run apart from the agent with its own credentials, cancellation, read-only patch collection, a continued run with 12 MB of changes, unchanged host checkout.');
 }finally{if(cancelled.child.exitCode===null)cancelled.child.kill('SIGTERM');try{docker(['rmi',piTag]);}catch{}}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
