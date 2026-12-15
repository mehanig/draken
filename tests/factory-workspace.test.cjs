const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {snapshot,containerUserOnHost,share}=require('../scripts/factory-workspace.cjs');
const {validate}=require('../scripts/factory-workspace/environment.cjs');
const image='node@sha256:'+'a'.repeat(64);
function fixture(){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'factory-workspace-'));const git=(...args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:['pipe','pipe','pipe']});git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@localhost');const commit=()=>{git('add','-A');git('commit','-qm','Fixture');return git('rev-parse','HEAD').trim();};return {dir,git,commit,clean:()=>fs.rmSync(dir,{recursive:true,force:true})};}
test('environment names any image, and cannot grant itself a host mount, network permission or escaping cwd',()=>{
 const env={schema:1,image,setup:[],checks:[{name:'Test',argv:['node','--version']}]};assert.deepEqual(validate(env),env);
 for(const name of ['node:22','mcr.microsoft.com/playwright:v1.61.0-noble','localhost:5000/team/tools_image'])assert.equal(validate({...env,image:name}).image,name,'any image name is accepted, with a tag or a digest');
 for(const bad of [undefined,'',7,'node:22 --privileged','node:22\nRUN true','--help','node:22;x','a'.repeat(301)])assert.throws(()=>validate({...env,image:bad}),/name of a Docker image/);
 for(const field of ['network','mounts','privileged','secrets'])assert.throws(()=>validate({...env,[field]:true}),/Unsupported/);
 assert.throws(()=>validate({...env,checks:[{name:'Bad',argv:['node'],cwd:'./../outside'}]}),/inside/);
 assert.deepEqual(validate({schema:1,image}),{schema:1,image,setup:[],checks:[]});
});
test('snapshot includes all committed files, retains reachable history but excludes dirty/untracked changes and host Git configuration',async()=>{
 const f=fixture();try{
  fs.writeFileSync(path.join(f.dir,'old-secret'),'old historical data');const old=f.commit();f.git('rm','-q','old-secret');
  fs.writeFileSync(path.join(f.dir,'tracked'),'committed');fs.writeFileSync(path.join(f.dir,'hidden-by-archive'),'still part of checkout');fs.writeFileSync(path.join(f.dir,'.gitattributes'),'hidden-by-archive export-ignore\n');fs.writeFileSync(path.join(f.dir,'.env.example'),'not a credential');const commit=f.commit();
  fs.writeFileSync(path.join(f.dir,'tracked'),'dirty');fs.writeFileSync(path.join(f.dir,'untracked'),'private');f.git('config','remote.origin.url','https://user:credential@example.invalid/private');
  const packs=fs.mkdtempSync(path.join(os.tmpdir(),'factory-pack-')),packFile=path.join(packs,'source.pack');
  const result=await snapshot(f.dir,'HEAD',new AbortController().signal,packFile);assert.equal(result.commit,commit);assert.equal(result.fileCount,4);
  // The pack is a file, written as Git produces it; its size and hash are recorded, and no size is refused.
  const pack=fs.readFileSync(packFile);assert.equal(result.packFile,packFile);assert.equal(result.packBytes,pack.length);assert.equal(result.packSHA256,require('node:crypto').createHash('sha256').update(pack).digest('hex'));
  await assert.rejects(snapshot(f.dir,'HEAD',new AbortController().signal,packFile),/EEXIST/,'a pack is never written over another');
  const unpack=fs.mkdtempSync(path.join(os.tmpdir(),'factory-unpack-'));try{
   execFileSync('git',['init','--bare','-q',unpack]);execFileSync('git',['-C',unpack,'index-pack','--stdin'],{input:pack});
   const show=p=>execFileSync('git',['-C',unpack,'show',commit+':'+p],{encoding:'utf8',stdio:['pipe','pipe','pipe']});
   assert.equal(show('tracked'),'committed');assert.equal(show('hidden-by-archive'),'still part of checkout');assert.throws(()=>show('untracked'));
   execFileSync('git',['-C',unpack,'cat-file','-e',old],{stdio:'pipe'});assert.equal(fs.readFileSync(path.join(unpack,'config'),'utf8').includes('credential'),false);
  }finally{fs.rmSync(unpack,{recursive:true,force:true});fs.rmSync(packs,{recursive:true,force:true});}
 }finally{f.clean();}
});
test('workspace API reads historical results, preserves unknown usage and requires a workflow for new runs',async()=>{
 const {readWorkspaces,startWorkspace,cancelWorkspace,workspaceLog}=require('../dist/factory/workspace');const f=fixture(),prior={...process.env};
 try{
  Object.assign(process.env,{DRAKEN_DATA_DIR:path.join(f.dir,'data'),DRAKEN_DOCKER_BIN:'/not-executed',DRAKEN_DOCKER_HOST:'unix:///not-executed'});const repositories=require('../dist/factory/repositories'),{removeRepository}=require('../dist/factory/workspace');repositories.saveRepository({path:f.dir});
  assert.deepEqual((await readWorkspaces()).runs,[]);const id='12345678-1234-4234-8234-123456789abc',dir=path.join(f.dir,'data/factory-workspaces',id);fs.mkdirSync(path.join(dir,'work'),{recursive:true});
  fs.writeFileSync(path.join(dir,'request.json'),JSON.stringify({id,ref:'HEAD',propose:false,location:'pre-reboot-filesystem-key',createdAt:new Date().toISOString()}));
  fs.writeFileSync(path.join(dir,'work/source.json'),JSON.stringify({repo:f.dir}));const receipt=fs.readFileSync(path.join(dir,'request.json'),'utf8');
  fs.writeFileSync(path.join(dir,'work/result.json'),JSON.stringify({status:'completed',modelCalls:0}));
  assert.equal((await readWorkspaces()).runs[0].status,'completed');await assert.rejects(startWorkspace({requestId:id,ref:'HEAD'}),/workflow/);
  fs.writeFileSync(path.join(dir,'work/result.json'),JSON.stringify({status:'failed',modelCalls:null}));assert.equal((await readWorkspaces()).runs[0].modelCalls,null);
  await assert.rejects(startWorkspace({requestId:'../../escape',ref:'HEAD',propose:false}),/request ID/);assert.throws(()=>cancelWorkspace('../../escape'),/Invalid/);
  fs.writeFileSync(path.join(dir,'work/result.json'),JSON.stringify({status:'blocked',detail:'Missing workflow credential',modelCalls:2}));fs.writeFileSync(path.join(dir,'work/progress.jsonl'),JSON.stringify({type:'stage-started',name:'Run workflow'})+'\n'+JSON.stringify({type:'stage-result',name:'Run workflow',status:'blocked',code:1})+'\n');const blocked=(await readWorkspaces()).runs[0];assert.equal(blocked.status,'blocked');assert.equal(blocked.stages[0].status,'blocked');assert.equal(blocked.detail,'Missing workflow credential');
  delete process.env.DRAKEN_DOCKER_HOST;assert.equal((await readWorkspaces()).available,false);assert.equal((await readWorkspaces()).runs.length,1);assert.match((await workspaceLog(id)).text,/Missing workflow credential/);
  assert.equal(fs.readFileSync(path.join(dir,'request.json'),'utf8'),receipt);
  // A second repository shows its own runs next to the first one's; a removed repository's runs are no longer shown.
  const another=path.join(f.dir,'another');execFileSync('git',['init','-q',another]);repositories.saveRepository({path:another});assert.deepEqual((await readWorkspaces()).repositories,[f.dir,another].map(folder=>fs.realpathSync(folder)));assert.equal((await readWorkspaces()).runs.length,1);
  removeRepository(fs.realpathSync(f.dir));assert.deepEqual((await readWorkspaces()).runs,[]);await assert.rejects(workspaceLog(id),/unavailable/);assert.throws(()=>removeRepository(fs.realpathSync(f.dir)),/does not run in that repository/);
  removeRepository(fs.realpathSync(another));process.env.DRAKEN_DOCKER_HOST='unix:///not-executed';assert.equal((await readWorkspaces()).available,false);assert.deepEqual((await readWorkspaces()).runs,[]);
 }finally{require('../dist/db/schema').closeDb();for(const key of Object.keys(process.env))if(!(key in prior))delete process.env[key];Object.assign(process.env,prior);f.clean();}
});
test('conversation cancellation and ownership changes during launch checks prevent a Factory process',async()=>{
 const {startWorkspace}=require('../dist/factory/workspace'),discovery=require('../dist/factory/discovery'),{workflowLocation}=require('../dist/factory/location');
 const f=fixture(),prior={...process.env},read=discovery.readProposal,convert=discovery.discoveryFromProposal;
 try{
  fs.writeFileSync(path.join(f.dir,'tracked'),'fixture');f.commit();Object.assign(process.env,{DRAKEN_DATA_DIR:path.join(f.dir,'data'),DRAKEN_DOCKER_BIN:'/must-not-run',DRAKEN_DOCKER_HOST:'unix:///unused',DRAKEN_FACTORY_PI_SDK:__filename});require('../dist/factory/repositories').saveRepository({path:f.dir});
  const input={requestId:'22345678-1234-4234-8234-123456789abc',workflowId:'a'.repeat(64),ref:'HEAD',inputs:{}};
  let controller=new AbortController();const workflow={id:input.workflowId,revision:'1',locationKey:workflowLocation(f.dir).key},proposal={location:workflowLocation(f.dir)};
  discovery.discoveryFromProposal=()=>workflow;discovery.readProposal=async()=>{controller.abort();return proposal;};await assert.rejects(startWorkspace(input,'token',{signal:controller.signal}),/abort/i);
  let current=true;discovery.readProposal=async()=>{current=false;return proposal;};await assert.rejects(startWorkspace(input,'token',{checkCurrent:()=>{if(!current)throw Error('Superseded');}}),/Superseded/);
  assert.equal(fs.existsSync(path.join(process.env.DRAKEN_DATA_DIR,'factory-workspaces')),false);
 }finally{discovery.readProposal=read;discovery.discoveryFromProposal=convert;require('../dist/db/schema').closeDb();for(const key of Object.keys(process.env))if(!(key in prior))delete process.env[key];Object.assign(process.env,prior);f.clean();}
});
test('a repository larger than any fixed size is packed to its file: 150 MB of files that do not compress',async()=>{
 const f=fixture(),packs=fs.mkdtempSync(path.join(os.tmpdir(),'factory-pack-'));try{
  for(let i=0;i<3;i++)fs.writeFileSync(path.join(f.dir,`model-${i}.bin`),require('node:crypto').randomBytes(50*1024*1024));const commit=f.commit();
  const result=await snapshot(f.dir,'HEAD',new AbortController().signal,path.join(packs,'source.pack'));
  assert.equal(result.commit,commit);assert.ok(result.packBytes>150*1024*1024,'larger than the 128 MB that used to be refused');
  assert.equal(fs.statSync(result.packFile).size,result.packBytes);
 }finally{f.clean();fs.rmSync(packs,{recursive:true,force:true});}
});
test('missing declaration stops before Docker or inference',()=>{
 const f=fixture();try{
  fs.writeFileSync(path.join(f.dir,'package.json'),JSON.stringify({scripts:{test:'node --test'}}));f.commit();
  const output=path.join(f.dir,'output');
  const result=require('node:child_process').spawnSync(process.execPath,[path.resolve('scripts/factory-workspace.cjs'),f.dir,'HEAD',output,'/unused-brief.json'],{encoding:'utf8',env:{...process.env,DRAKEN_DOCKER_BIN:'/must-not-run-docker',DRAKEN_DOCKER_HOST:'unix:///unused',DRAKEN_PI_BIN:'/must-not-run-model'}});
  assert.equal(result.status,1);const saved=JSON.parse(fs.readFileSync(path.join(output,'result.json'),'utf8'));
  assert.match(saved.detail,/Missing required file: \.draken\/environment\.json/);assert.equal(saved.modelCalls,0);
  assert.equal(fs.existsSync(path.join(output,'model-request.json')),false);assert.equal(fs.existsSync(path.join(output,'image')),false);
 }finally{f.clean();}
});
test('snapshot does not ban committed filenames, submodules or LFS declarations',async()=>{
 for(const kind of ['secret','submodule','lfs']){const f=fixture();try{
  fs.writeFileSync(path.join(f.dir,'tracked'),'data');const commit=f.commit();
  if(kind==='secret')fs.writeFileSync(path.join(f.dir,'.env'),'TOKEN=private');
  if(kind==='lfs')fs.writeFileSync(path.join(f.dir,'.gitattributes'),'*.bin filter=lfs\n');
  if(kind==='submodule')f.git('update-index','--add','--cacheinfo','160000,'+commit+',dependency');
  if(kind==='submodule')f.git('commit','-qm','submodule');else f.commit();
  const result=await snapshot(f.dir,'HEAD',new AbortController().signal,path.join(f.dir,'.git/test-source.pack'));assert.equal(result.commit,f.git('rev-parse','HEAD').trim());assert.ok(result.packBytes>0);
 }finally{f.clean();}}
});
// Starts a run of a one-block workflow with a stand-in docker program; every docker call is appended to the returned log.
function startRun(f,root,dockerBody){
  const log=path.join(root,'docker.log'),docker=path.join(root,'docker');
  fs.writeFileSync(docker,`#!${process.execPath}\nconst fs=require('fs'),args=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(log)},args.join(' ')+'\\n');${dockerBody}`,{mode:0o700});
  const sdk=path.join(root,'sdk');fs.mkdirSync(path.join(sdk,'dist'),{recursive:true});fs.writeFileSync(path.join(sdk,'package.json'),JSON.stringify({name:'@earendil-works/pi-coding-agent',version:'1.4.0',type:'module'}));
  fs.copyFileSync('tests/fixtures/factory-agent-sdk.mjs',path.join(sdk,'dist/index.js'));
  const {workflowLocation}=require('../dist/factory/location'),{sessionPlan}=require('../dist/factory-enrichment'),location=workflowLocation(f.dir).key;
  const workflow={id:'fixture',revision:'1',locationKey:location,purpose:'Fixture',appliesWhen:'Testing cancel',method:['Work'],limitations:['Synthetic']};
  const graph={start:'work',tasks:1,mainPath:['work'],blocks:[{id:'work',label:'Work',instruction:'Do the work.',external:false}],edges:[{from:'work',to:'done',kind:'main',when:'',support:1}]};
  const brief=path.join(root,'brief.json'),output=path.join(root,'out');
  fs.writeFileSync(brief,JSON.stringify({plan:sessionPlan(workflow,'fixture-cancel',location,require('./fixtures/workflow-enrichment.cjs')(workflow),2),graph,allow:[],authorization:{kind:'operator'}}));
  const child=require('node:child_process').spawn(process.execPath,[path.resolve('scripts/factory-workspace.cjs'),f.dir,'HEAD',output,brief],{stdio:'ignore',env:{...process.env,
   DRAKEN_DOCKER_BIN:docker,DRAKEN_DOCKER_HOST:'unix:///fixture',DRAKEN_FACTORY_PI_SDK:path.join(sdk,'dist/index.js'),DRAKEN_PI_FINAL_MODEL:'fixture/test',
   NODE_OPTIONS:`--require ${path.resolve('tests/fixtures/fake-pi-signal-exit.cjs')}`}});
  const closed=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
  const reached=async text=>{for(let i=0;!(fs.existsSync(log)&&fs.readFileSync(log,'utf8').includes(text));i++){assert.ok(i<300,'the run reached Docker: '+text);await new Promise(r=>setTimeout(r,50));}};
  return {child,closed,reached,output,calls:()=>fs.readFileSync(log,'utf8').trim().split('\n').map(line=>line.replace(/^--host \S+ /,''))};
}
test('cancelling a run ends it as cancelled and cleans up, even with signal-exit loaded as the pi SDK loads it',async()=>{
 const f=fixture(),root=fs.mkdtempSync(path.join(os.tmpdir(),'factory-cancel-'));try{
  fs.mkdirSync(path.join(f.dir,'.draken'));fs.writeFileSync(path.join(f.dir,'.draken/environment.json'),JSON.stringify({schema:1,image,setup:[],checks:[]}));f.commit();
  // A Docker that hangs on the first image check, so the run is cancelled mid-way.
  const {child,closed,reached,output}=startRun(f,root,"if(args.includes('inspect'))setTimeout(()=>{},60000);");await reached('inspect');
  child.kill('SIGTERM');const {code,signal}=await closed;
  assert.equal(signal,null,'the process is not killed by the signal');assert.equal(code,1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(output,'result.json'),'utf8')).status,'cancelled','the run records it was cancelled');
 }finally{f.clean();fs.rmSync(root,{recursive:true,force:true});}
});
test('an image that is not on the machine is downloaded once; a failed download names the image',async()=>{
 const f=fixture(),root=fs.mkdtempSync(path.join(os.tmpdir(),'factory-pull-'));try{
  fs.mkdirSync(path.join(f.dir,'.draken'));fs.writeFileSync(path.join(f.dir,'.draken/environment.json'),JSON.stringify({schema:1,image:'node:22',setup:[],checks:[]}));f.commit();
  // The image appears only after "pull"; the check after it hangs, and the run is cancelled there.
  const here=path.join(root,'pulled'),first=path.join(root,'first');fs.mkdirSync(first);
  const run=startRun(f,first,`if(args.includes('pull')){fs.writeFileSync(${JSON.stringify(here)},'');process.exit(0);}if(args.includes('inspect')){if(!fs.existsSync(${JSON.stringify(here)})){console.error('No such image');process.exit(1);}setTimeout(()=>{},60000);}`);
  await run.reached('pull');for(let i=0;run.calls().length<3;i++){assert.ok(i<300);await new Promise(r=>setTimeout(r,50));}
  run.child.kill('SIGTERM');await run.closed;
  assert.deepEqual(run.calls().slice(0,3),['image inspect node:22','pull --quiet node:22','image inspect node:22']);
  const stages=fs.readFileSync(path.join(run.output,'progress.jsonl'),'utf8').trim().split('\n').map(JSON.parse).filter(e=>e.name==='Download the image').map(e=>e.type);
  assert.deepEqual(stages,['stage-started','stage-result']);
  // The download fails: the run ends and says which image is missing.
  const second=path.join(root,'second');fs.mkdirSync(second);
  const failed=startRun(f,second,"if(args.includes('pull')){console.error('manifest unknown');process.exit(1);}if(args.includes('inspect')){console.error('No such image');process.exit(1);}");
  assert.equal((await failed.closed).code,1);
  const saved=JSON.parse(fs.readFileSync(path.join(failed.output,'result.json'),'utf8'));
  assert.match(saved.detail,/The image node:22 is not on this machine and could not be downloaded\./);assert.match(saved.detail,/manifest unknown/);
  assert.deepEqual(failed.calls().slice(0,2),['image inspect node:22','pull --quiet node:22']);assert.ok(!failed.calls().slice(2).some(call=>/^(build|create|run) /.test(call)),'nothing is built or started');
 }finally{f.clean();fs.rmSync(root,{recursive:true,force:true});}
});
test('the run folder is shared with the container\'s user and nobody else; a missing setfacl is named',async()=>{
 // Rootless Docker runs container user 65532 as this user's /etc/subuid range start plus 65531.
 assert.equal(containerUserOnHost('alice:100000:65536\nmehanig:524288:65536\n',{username:'mehanig'},'1000'),589819);
 assert.equal(containerUserOnHost('1000:200000:65536\n',{username:'someone'},'1000'),265531,'a range given by user number');
 assert.throws(()=>containerUserOnHost('alice:100000:65536\n',{username:'bob'},'1001'),/\/etc\/subuid has no range for bob/);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'factory-share-')),folder=path.join(dir,'run/agent'),path_=process.env.PATH;try{
  await share(folder,54321);
  assert.equal(fs.statSync(folder).mode&0o007,0,'other users get nothing');
  const rules=execFileSync('getfacl',['-pcn',folder],{encoding:'utf8'});
  assert.match(rules,/^user:54321:rwx$/m,'the container\'s user can write');assert.match(rules,/^default:user:54321:rwx$/m,'and can use what is created inside');
  assert.match(rules,new RegExp(`^default:user:${process.getuid()}:rwx$`,'m'),'this user keeps access to what the container creates');
  fs.mkdirSync(path.join(folder,'made-later'));assert.match(execFileSync('getfacl',['-pcn',path.join(folder,'made-later')],{encoding:'utf8'}),/^user:54321:rwx$/m);
  process.env.PATH=dir;await assert.rejects(share(path.join(dir,'other'),54321),/setfacl is not installed \(package "acl"\)/);
 }finally{process.env.PATH=path_;fs.rmSync(dir,{recursive:true,force:true});}
});
