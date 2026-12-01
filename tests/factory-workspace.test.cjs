const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {snapshot}=require('../scripts/factory-workspace.cjs');
const {validate}=require('../scripts/factory-workspace/environment.cjs');
const image='node@sha256:'+'a'.repeat(64);
function fixture(){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'factory-workspace-'));const git=(...args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:['pipe','pipe','pipe']});git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@localhost');const commit=()=>{git('add','-A');git('commit','-qm','Fixture');return git('rev-parse','HEAD').trim();};return {dir,git,commit,clean:()=>fs.rmSync(dir,{recursive:true,force:true})};}
test('environment cannot grant itself an image, host mount, network permission or escaping cwd',()=>{
 const env={schema:1,image,setup:[],checks:[{name:'Test',argv:['node','--version']}]};assert.deepEqual(validate(env,[image]),env);
 assert.throws(()=>validate({...env,image:'node:latest'},[image]),/not approved/);
 assert.throws(()=>validate(env,[]),/not approved/);
 for(const field of ['network','mounts','privileged','secrets'])assert.throws(()=>validate({...env,[field]:true},[image]),/Unsupported/);
 assert.throws(()=>validate({...env,checks:[{name:'Bad',argv:['node'],cwd:'./../outside'}]},[image]),/inside/);
 assert.deepEqual(validate({schema:1,image},[image]),{schema:1,image,setup:[],checks:[]});
});
test('snapshot includes all committed files, retains reachable history but excludes dirty/untracked changes and host Git configuration',async()=>{
 const f=fixture();try{
  fs.writeFileSync(path.join(f.dir,'old-secret'),'old historical data');const old=f.commit();f.git('rm','-q','old-secret');
  fs.writeFileSync(path.join(f.dir,'tracked'),'committed');fs.writeFileSync(path.join(f.dir,'hidden-by-archive'),'still part of checkout');fs.writeFileSync(path.join(f.dir,'.gitattributes'),'hidden-by-archive export-ignore\n');fs.writeFileSync(path.join(f.dir,'.env.example'),'not a credential');const commit=f.commit();
  fs.writeFileSync(path.join(f.dir,'tracked'),'dirty');fs.writeFileSync(path.join(f.dir,'untracked'),'private');f.git('config','remote.origin.url','https://user:credential@example.invalid/private');
  const result=await snapshot(f.dir,'HEAD',new AbortController().signal);assert.equal(result.commit,commit);assert.equal(result.fileCount,4);
  const unpack=fs.mkdtempSync(path.join(os.tmpdir(),'factory-unpack-'));try{
   execFileSync('git',['init','--bare','-q',unpack]);execFileSync('git',['-C',unpack,'index-pack','--stdin'],{input:result.pack});
   const show=p=>execFileSync('git',['-C',unpack,'show',commit+':'+p],{encoding:'utf8',stdio:['pipe','pipe','pipe']});
   assert.equal(show('tracked'),'committed');assert.equal(show('hidden-by-archive'),'still part of checkout');assert.throws(()=>show('untracked'));
   execFileSync('git',['-C',unpack,'cat-file','-e',old],{stdio:'pipe'});assert.equal(fs.readFileSync(path.join(unpack,'config'),'utf8').includes('credential'),false);
  }finally{fs.rmSync(unpack,{recursive:true,force:true});}
 }finally{f.clean();}
});
test('workspace API reads historical results, preserves unknown usage and requires a workflow for new runs',async()=>{
 const {readWorkspaces,startWorkspace,cancelWorkspace,workspaceLog}=require('../dist/factory/workspace');const f=fixture(),prior={...process.env};
 try{
  Object.assign(process.env,{DRAKEN_DATA_DIR:path.join(f.dir,'data'),DRAKEN_WORKSPACE_REPO:f.dir,DRAKEN_WORKSPACE_ALLOWED_IMAGES:JSON.stringify([image]),DRAKEN_DOCKER_BIN:'/not-executed',DRAKEN_DOCKER_HOST:'unix:///not-executed'});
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
  process.env.DRAKEN_WORKSPACE_REPO=path.join(f.dir,'another');execFileSync('git',['init','-q',process.env.DRAKEN_WORKSPACE_REPO]);assert.deepEqual((await readWorkspaces()).runs,[]);await assert.rejects(workspaceLog(id),/unavailable/);
  delete process.env.DRAKEN_WORKSPACE_REPO;assert.equal((await readWorkspaces()).available,false);assert.deepEqual((await readWorkspaces()).runs,[]);
 }finally{for(const key of Object.keys(process.env))if(!(key in prior))delete process.env[key];Object.assign(process.env,prior);f.clean();}
});
test('conversation cancellation and ownership changes during launch checks prevent a Factory process',async()=>{
 const {startWorkspace}=require('../dist/factory/workspace'),discovery=require('../dist/factory/discovery'),{workflowLocation}=require('../dist/factory/location');
 const f=fixture(),prior={...process.env},read=discovery.readProposal,convert=discovery.discoveryFromProposal;
 try{
  fs.writeFileSync(path.join(f.dir,'tracked'),'fixture');f.commit();Object.assign(process.env,{DRAKEN_DATA_DIR:path.join(f.dir,'data'),DRAKEN_WORKSPACE_REPO:f.dir,DRAKEN_WORKSPACE_ALLOWED_IMAGES:JSON.stringify([image]),DRAKEN_DOCKER_BIN:'/must-not-run',DRAKEN_DOCKER_HOST:'unix:///unused',DRAKEN_FACTORY_PI_SDK:__filename});
  const input={requestId:'22345678-1234-4234-8234-123456789abc',workflowId:'a'.repeat(64),ref:'HEAD',inputs:{}};
  let controller=new AbortController();const workflow={id:input.workflowId,revision:'1',locationKey:workflowLocation(f.dir).key},proposal={location:workflowLocation(f.dir)};
  discovery.discoveryFromProposal=()=>workflow;discovery.readProposal=async()=>{controller.abort();return proposal;};await assert.rejects(startWorkspace(input,'token',{signal:controller.signal}),/abort/i);
  let current=true;discovery.readProposal=async()=>{current=false;return proposal;};await assert.rejects(startWorkspace(input,'token',{checkCurrent:()=>{if(!current)throw Error('Superseded');}}),/Superseded/);
  assert.equal(fs.existsSync(path.join(process.env.DRAKEN_DATA_DIR,'factory-workspaces')),false);
 }finally{discovery.readProposal=read;discovery.discoveryFromProposal=convert;require('../dist/db/schema').closeDb();for(const key of Object.keys(process.env))if(!(key in prior))delete process.env[key];Object.assign(process.env,prior);f.clean();}
});
test('missing declaration stops before Docker or inference',()=>{
 const f=fixture();try{
  fs.writeFileSync(path.join(f.dir,'package.json'),JSON.stringify({scripts:{test:'node --test'}}));f.commit();
  const output=path.join(f.dir,'output');
  const result=require('node:child_process').spawnSync(process.execPath,[path.resolve('scripts/factory-workspace.cjs'),f.dir,'HEAD',output,'/unused-brief.json'],{encoding:'utf8',env:{...process.env,DRAKEN_DOCKER_BIN:'/must-not-run-docker',DRAKEN_DOCKER_HOST:'unix:///unused',DRAKEN_WORKSPACE_ALLOWED_IMAGES:JSON.stringify([image]),DRAKEN_PI_BIN:'/must-not-run-model'}});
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
  const result=await snapshot(f.dir,'HEAD',new AbortController().signal);assert.equal(result.commit,f.git('rev-parse','HEAD').trim());assert.ok(result.pack.length>0);
 }finally{f.clean();}}
});
