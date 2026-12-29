#!/usr/bin/env node
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{spawn}=require('node:child_process'),{pathToFileURL}=require('node:url');
const {validate,fingerprint}=require('./factory-workspace/environment.cjs');
const {assertDockerHost,dockerIsolation}=require('../dist/factory/docker');
const {workflowLocation}=require('../dist/factory/location');
const {sdkConfiguration,resolveSkills,containerLogin}=require('./factory-workspace/host-pi.cjs');
const {loadBrief}=require('./factory-workspace/authorization.cjs');
function processCall(binary,args,{input,signal,env=process.env,limit=128_000_000,timeout=120000,onLine,group=false}={}){
 return new Promise((resolve,reject)=>{
  signal?.throwIfAborted();const child=spawn(binary,args,{env,stdio:['pipe','pipe','pipe'],shell:false,detached:group});let chunks=[],bytes=0,stderr='',pending='',failure,killTimer,stopped=false;
  const stop=(reason='Operation cancelled')=>{if(stopped)return;stopped=true;failure=Error(reason);if(group){try{process.kill(-child.pid,'SIGTERM');}catch{}killTimer=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}},5000);}else child.kill('SIGKILL');};const timer=timeout?setTimeout(()=>stop(`${path.basename(binary)} timed out after ${Math.round(timeout/1000)} s`),timeout):undefined;
  const cancel=()=>stop();signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)stop();
  child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>limit){stop();failure=Error('Output exceeds the configured size limit');return;}if(onLine){pending+=chunk;let end;while((end=pending.indexOf('\n'))>=0){const line=pending.slice(0,end);pending=pending.slice(end+1);try{onLine(line);}catch(error){stop();failure=error;}}}else chunks.push(chunk);});
  child.stderr.on('data',chunk=>stderr=(stderr+chunk).slice(-8000));child.stdin.on('error',()=>{});child.stdin.end(input);
  const cleanup=()=>{clearTimeout(timer);clearTimeout(killTimer);signal?.removeEventListener('abort',cancel);};
  child.on('error',error=>{cleanup();reject(error);});child.on('close',code=>{cleanup();if(failure||code!==0)reject(failure||Object.assign(Error(`${path.basename(binary)} failed (${code}): ${stderr}`),{exitCode:code}));else resolve(Buffer.concat(chunks));});
 });
}
/** Run a command with its output going straight to a new file. Nothing is held in memory and no size is refused, so the
 * file can be as large as what is copied: a repository's pack, or the changes of a run. Returns the file's SHA-256 and size. */
function toFile(file,binary,args,{env=process.env,input,signal,timeout}={}){
 return new Promise((resolve,reject)=>{
  signal?.throwIfAborted();
  const out=fs.createWriteStream(file,{flags:'wx',mode:0o600}),hash=crypto.createHash('sha256');let bytes=0,stderr='',failure;
  const child=spawn(binary,args,{env,stdio:['pipe','pipe','pipe'],shell:false});
  const stop=reason=>{failure??=Error(reason);child.kill('SIGKILL');},cancel=()=>stop('Operation cancelled');signal?.addEventListener('abort',cancel,{once:true});
  const timer=timeout?setTimeout(()=>stop(`${path.basename(binary)} timed out after ${Math.round(timeout/1000)} s`),timeout):undefined;
  child.stdout.on('data',chunk=>{hash.update(chunk);bytes+=chunk.length;});child.stdout.pipe(out);
  child.stderr.on('data',chunk=>stderr=(stderr+chunk).slice(-8000));child.stdin.on('error',()=>{});child.stdin.end(input);
  out.on('error',error=>{failure??=error;child.kill('SIGKILL');});
  const closed=Promise.all([new Promise(done=>child.on('close',done)),new Promise(done=>out.on('close',done))]);
  child.on('error',error=>{failure??=error;out.destroy();});
  closed.then(([code])=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);
   if(failure||code!==0){fs.rmSync(file,{force:true});return reject(failure||Error(`${path.basename(binary)} failed (${code}): ${stderr}`));}
   resolve({sha256:hash.digest('hex'),bytes});});
 });
}
/** Write a commit with its history as one Git pack file. */
async function writePack(file,repo,commit,env,signal){
 const written=await toFile(file,'git',['--no-pager','--no-replace-objects','--no-optional-locks','-C',repo,'pack-objects','--stdout','--revs','--threads=1'],{env,input:commit+'\n',signal});
 // The container's user reads this file through a read-only mount, so it is readable by others; its folder is not.
 fs.chmodSync(file,0o644);return {packSHA256:written.sha256,packBytes:written.bytes};
}
async function snapshot(repo,ref,signal,packFile){
 if(typeof ref!=='string'||!ref||ref.startsWith('-')||ref.length>200)throw Error('Invalid commit reference');
 const location=workflowLocation(repo);if(location.kind!=='repository')throw Error('Repository location is unavailable');
 if(process.env.DRAKEN_WORKSPACE_LOCATION_KEY&&process.env.DRAKEN_WORKSPACE_LOCATION_KEY!==location.key)throw Error('Approved repository location changed');
 const env={PATH:process.env.PATH,HOME:process.env.HOME,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_SYSTEM:'/dev/null',GIT_NO_REPLACE_OBJECTS:'1',GIT_TERMINAL_PROMPT:'0',GIT_ATTR_NOSYSTEM:'1'};
 const git=(args,input)=>processCall('git',['--no-pager','--no-replace-objects','--no-optional-locks','-C',repo,...args],{env,input,signal});
 const commit=(await git(['rev-parse','--verify',ref+'^{commit}'])).toString().trim();if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))throw Error('Invalid resolved commit');
 const objectFormat=(await git(['rev-parse','--show-object-format'])).toString().trim();if(!['sha1','sha256'].includes(objectFormat))throw Error('Unsupported Git object format');
 const entries=(await git(['ls-tree','-rz','--full-tree',commit])).toString().split('\0').filter(Boolean).map(line=>{const tab=line.indexOf('\t');return {mode:line.slice(0,6),file:line.slice(tab+1)};});
 const files={};for(const entry of entries){
  if(entry.file==='.draken/environment.json'){
   if(entry.mode!=='100644'&&entry.mode!=='100755')throw Error('Environment inputs must be regular committed files');
   const content=(await git(['show',commit+':'+entry.file])).toString();if(content.length>80000)throw Error('Environment input exceeds 80 KB');files[entry.file]=content;
  }
 }
 if(JSON.stringify(files).length>200000)throw Error('Environment context exceeds 200 KB');
 const pack=await writePack(packFile,repo,commit,env,signal);
 const shallowFile=path.resolve(repo,(await git(['rev-parse','--git-path','shallow'])).toString().trim());
 const shallow=fs.existsSync(shallowFile)?fs.readFileSync(shallowFile,'utf8'):'';
 if(workflowLocation(repo).key!==location.key)throw Error('Repository changed while exporting its snapshot');
 return {commit,objectFormat,files,...pack,packFile,fileCount:entries.length,paths:new Set(entries.map(entry=>entry.file)),locationKey:location.key,shallow};
}
/** The pi installed into run images: a folder with package.json and package-lock.json. The packaged one is runtime/factory-pi. */
const piRuntime=()=>process.env.DRAKEN_FACTORY_PI_RUNTIME?path.resolve(process.env.DRAKEN_FACTORY_PI_RUNTIME):path.join(__dirname,'../runtime/factory-pi');
/** Under rootless Docker the container's user 65532 is another user on this machine: this user's range in /etc/subuid, counted from container user 1. */
function containerUserOnHost(ranges=fs.readFileSync('/etc/subuid','utf8'),{username}=os.userInfo(),uid=String(process.getuid())){
 const range=ranges.split('\n').map(line=>line.split(':')).find(([who])=>who===username||who===uid);
 if(!range)throw Error(`/etc/subuid has no range for ${username}; rootless Docker needs one`);
 return Number(range[1])+65532-1;
}
/** A folder on this machine the run's container writes into. It stays closed to other users; this user and the container's user
 * get access through file permission rules, which also apply to everything created inside. */
async function share(directory,user){
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 try{await processCall('setfacl',['-m',`u:${user}:rwx`,directory]);await processCall('setfacl',['-d','-m',`u:${user}:rwx,u:${process.getuid()}:rwx`,directory]);}
 catch(error){throw Error(error.code==='ENOENT'?'setfacl is not installed (package "acl"). Factory needs it to share the run folder with the container.':`The run folder could not be shared with the container: ${error.message}`);}
}
async function main(){
 process.umask(0o077);
 const [repoArg,ref,outputArg,briefFile]=process.argv.slice(2),repo=path.resolve(repoArg||'.'),output=path.resolve(outputArg||'.');
 const binary=process.env.DRAKEN_DOCKER_BIN,host=process.env.DRAKEN_DOCKER_HOST;
 if(!repoArg||!ref||!outputArg||!briefFile||!binary||!host)throw Error('Usage: factory-workspace.cjs REPOSITORY COMMIT NEW_OUTPUT_DIRECTORY BRIEF_FILE; configure DRAKEN_DOCKER_BIN and DRAKEN_DOCKER_HOST');
 fs.mkdirSync(output,{mode:0o700});const controller=new AbortController();const abort=()=>controller.abort();
 // Kept registered (not once) until the end: signal-exit, loaded by the pi SDK, kills the process on SIGTERM when no other listener is left.
 process.on('SIGTERM',abort);process.on('SIGINT',abort);
 const save=(name,value)=>{const temporary=path.join(output,'.'+crypto.randomUUID());const fd=fs.openSync(temporary,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}try{fs.linkSync(temporary,path.join(output,name));const directory=fs.openSync(output,'r');try{fs.fsyncSync(directory);}finally{fs.closeSync(directory);}}finally{fs.unlinkSync(temporary);}};
 const record=entry=>{const value={...entry,at:new Date().toISOString()};const fd=fs.openSync(path.join(output,'events.jsonl'),'a',0o600);try{fs.writeFileSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}const {stdout,stderr,...progress}=value;const status=fs.openSync(path.join(output,'progress.jsonl'),'a',0o600);try{fs.writeFileSync(status,JSON.stringify(progress)+'\n');fs.fsyncSync(status);}finally{fs.closeSync(status);}if(value.type==='stage-started'||value.type==='stage-result')console.log(value.type,value.name,value.code??'');};
 const docker=(args,options={})=>processCall(binary,['--host',host,...args],{...options,env:{PATH:process.env.PATH,HOME:process.env.HOME,XDG_RUNTIME_DIR:process.env.XDG_RUNTIME_DIR}});
 const prefix='draken-workspace-'+crypto.randomUUID(),container=prefix+'-worker',volume=prefix+'-files';
 save('resources.json',{prefix,container,volume,exporter:prefix+'-export'});
 const resources=[];let outcome,modelCalls=0,source,image,environment,authorization,skills=new Map(),checkoutComplete=false,retainVolume=false,workerError,denied,renewal,ended=false,requestStop=()=>{};
 const agentDirectory=path.join(output,'agent');
 const accounting=()=>{const file=path.join(output,'agent/status.json');if(!fs.existsSync(file))return {};try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return {modelCalls:null,accountingComplete:false};}};
 // A script block: its script runs in a new container made from the run's image, where nothing the agent wrote exists. Only this
 // container gets the script credentials file. The request comes from inside the agent's container, so only the block is taken
 // from it, and the script is the one this run's workflow names for that block.
 // A script may run for an hour: one that waits for something outside, such as a pull request's checks, needs longer than a command.
 const scriptsDirectory=path.join(path.dirname(path.resolve(briefFile||'.')),'scripts'),scriptRuns={};
 const runScript=async event=>{
  const block=authorization.brief.graph.blocks.find(b=>b.id===event.block&&b.script),file=path.join(agentDirectory,`script-${event.id}.json`);
  if(!block||!Number.isInteger(event.id)||event.id<1||event.id>100||fs.existsSync(file)||(block.external&&!authorization.brief.allow.includes(block.id))||(scriptRuns[block.id]=(scriptRuns[block.id]||0)+1)>4)return;
  let code=0,output;const name=`${prefix}-script-${event.id}`,credentials=process.env.DRAKEN_WORKSPACE_SCRIPT_ENV_FILE?['--env-file',path.resolve(process.env.DRAKEN_WORKSPACE_SCRIPT_ENV_FILE)]:[];
  resources.push(['container',name]);
  try{output=(await docker(['run','--rm','-i',...dockerIsolation(name,'bridge',prefix),...credentials,image,'node','/factory/scripts/'+block.script],{signal:controller.signal,timeout:3600000,limit:2_000_000,input:JSON.stringify({previous:String(event.input||'').slice(0,8000)})})).toString();}
  catch(error){if(controller.signal.aborted)return;code=error.exitCode||1;output=error.message;}
  record({type:'script-result',block:block.id,script:block.script,code,stdout:output.slice(0,200000)});
  fs.writeFileSync(file+'.tmp',JSON.stringify({code,output:output.slice(0,8000)}));fs.renameSync(file+'.tmp',file);
 };
 // A start block: the Draken server sends the Inbox message. It takes the request text from this run's saved workflow and applies its
 // own limits; from here it gets only which block was reached and the previous block's report.
 const startWork=async event=>{
  const file=path.join(agentDirectory,`script-${event.id}.json`);if(!Number.isInteger(event.id)||event.id<1||event.id>100||typeof event.block!=='string'||fs.existsSync(file))return;
  let code=0,text;
  try{
   if(!authorization.origin)throw Error('Starting further work needs a run started by the Draken server.');
   const response=await fetch(new URL('/api/connectors/inbox-workflow/messages',authorization.origin),{method:'POST',signal:controller.signal,redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.DRAKEN_FACTORY_TOKEN},
    body:JSON.stringify({runId:path.basename(path.dirname(output)),block:event.block,visit:event.id,report:String(event.input||'').slice(0,8000)})});
   const body=await response.json().catch(()=>({}));if(!response.ok)throw Error(body.error||`The server answered ${response.status}.`);
   text=`Sent Inbox message ${body.id}. Factory picks it up as its own piece of work.`;
  }catch(error){if(controller.signal.aborted)return;code=1;text=error.message;}
  record({type:'start-result',block:event.block,code,detail:text});
  fs.writeFileSync(file+'.tmp',JSON.stringify({code,output:text}));fs.renameSync(file+'.tmp',file);
 };
 // A publish block: the folder its workflow names is copied out of the container as it is, links staying links, and the Draken server
 // keeps the website in it until the user publishes it. Nothing in the container can change the copy.
 const publish=async event=>{
  const block=authorization.brief.graph.blocks.find(b=>b.id===event.block&&b.publish),file=path.join(agentDirectory,`script-${event.id}.json`);
  if(!block||!Number.isInteger(event.id)||event.id<1||event.id>100||fs.existsSync(file))return;
  let code=0,text;
  try{
   if(!authorization.origin)throw Error('Publishing needs a run started by the Draken server.');
   const copy=path.join(output,`publish-${event.id}`);fs.mkdirSync(copy,{mode:0o700});
   await docker(['cp',`${container}:/workspace/repo/${block.publish}/.`,copy],{signal:controller.signal,timeout:300000});
   const response=await fetch(new URL(`/api/factory/workspaces/${path.basename(path.dirname(output))}/publications`,authorization.origin),{method:'POST',signal:controller.signal,redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.DRAKEN_FACTORY_TOKEN},
    body:JSON.stringify({block:event.block,visit:event.id})});
   const body=await response.json().catch(()=>({}));if(!response.ok)throw Error(body.error||`The server answered ${response.status}.`);
   text=`Draken has the site. It is not public yet: the user looks at it on the Sites page and publishes it there. Its address will be ${body.url}`;
  }catch(error){if(controller.signal.aborted)return;code=1;text=error.message;}
  record({type:'publish-result',block:event.block,code,detail:text});
  fs.writeFileSync(file+'.tmp',JSON.stringify({code,output:text}));fs.renameSync(file+'.tmp',file);
 };
 // A question block: the Draken server puts the question in the run's Inbox thread and, when a person answers, writes the answer where
 // the runner waits for it. It takes the question from this run's saved workflow; from here it gets only which block was reached
 // and the previous block's report.
 const ask=async event=>{
  if(!Number.isInteger(event.id)||event.id<1||event.id>100||typeof event.block!=='string'||fs.existsSync(path.join(agentDirectory,`script-${event.id}.json`)))return;
  if(!authorization.origin)throw Error('Asking a person needs a run started by the Draken server.');
  const response=await fetch(new URL('/api/inbox/questions',authorization.origin),{method:'POST',signal:controller.signal,redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.DRAKEN_FACTORY_TOKEN},
   body:JSON.stringify({runId:path.basename(path.dirname(output)),block:event.block,visit:event.id,report:String(event.input||'').slice(0,8000)})});
  if(!response.ok){const body=await response.json().catch(()=>({}));throw Error(body.error||`The server answered ${response.status}.`);}
 };
 // A call block whose workflow belongs to another repository: the Draken server runs that workflow there and, when that run ends,
 // writes its report where the runner waits for it. From here it gets which block was reached, the values this run's model
 // wrote for that workflow's inputs and the previous block's report. A call the server refuses is the block's failure.
 const call=async event=>{
  const file=path.join(agentDirectory,`script-${event.id}.json`);if(!Number.isInteger(event.id)||event.id<1||event.id>100||typeof event.block!=='string'||fs.existsSync(file))return;
  try{
   if(!authorization.origin)throw Error('Running a workflow in another repository needs a run started by the Draken server.');
   const response=await fetch(new URL(`/api/factory/workspaces/${path.basename(path.dirname(output))}/calls`,authorization.origin),{method:'POST',signal:controller.signal,redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.DRAKEN_FACTORY_TOKEN},
    body:JSON.stringify({block:event.block,visit:event.id,inputs:event.inputs,report:String(event.input||'').slice(0,8000)})});
   if(!response.ok){const body=await response.json().catch(()=>({}));throw Error(body.error||`The server answered ${response.status}.`);}
  }catch(error){
   if(controller.signal.aborted)return;
   record({type:'call-result',block:event.block,code:1,detail:error.message});
   fs.writeFileSync(file+'.tmp',JSON.stringify({code:1,output:error.message}));fs.renameSync(file+'.tmp',file);
  }
 };
 const receive=event=>{
  if(event.type==='call-request'){record({type:'call-request',id:event.id,block:event.block,inputs:event.inputs});void call(event);return;}
  if(event.type==='ask-request'){record({type:'ask-request',id:event.id,block:event.block});void ask(event).catch(error=>{if(controller.signal.aborted)return;denied=`A question could not be asked: ${error.message}`;requestStop();});return;}
  if(event.type==='start-request'){record({type:'start-request',id:event.id,block:event.block});void startWork(event).catch(error=>{denied=`A start block could not be run: ${error.message}`;requestStop();});return;}
  if(event.type==='publish-request'){record({type:'publish-request',id:event.id,block:event.block});void publish(event).catch(error=>{denied=`A publish block could not be run: ${error.message}`;requestStop();});return;}
  if(event.type==='script-request'){record({type:'script-request',id:event.id,block:event.block});void runScript(event).catch(error=>{denied=`A script block could not be run: ${error.message}`;requestStop();});return;}
  record(event);if(event.type==='error')workerError=event.message;if(event.type==='stage-result'&&event.name==='Check out repository'&&event.commit===source.commit&&event.code===0)checkoutComplete=true;
  // The run must still be allowed each time the agent starts a block; if it is not, the run is stopped.
  if(event.type==='stage-started'&&event.phase==='block')void authorization.authorize(controller.signal).catch(error=>{if(!controller.signal.aborted&&!denied){denied=error.message;requestStop();}});
 };
 try{
  source=await snapshot(repo,ref,controller.signal,path.join(output,'source.pack'));save('source.json',{repo,ref,locationKey:source.locationKey,commit:source.commit,objectFormat:source.objectFormat,fileCount:source.fileCount,packSHA256:source.packSHA256,packBytes:source.packBytes,uncommittedIncluded:false,historyIncluded:true});
  if(!Object.hasOwn(source.files,'.draken/environment.json'))throw Error('Missing required file: .draken/environment.json. Add and commit it to the selected branch or commit before running repository checks.');
  environment=validate(JSON.parse(source.files['.draken/environment.json']));
  authorization=loadBrief(path.resolve(briefFile),repo,source.commit);const config=sdkConfiguration(),sdk=await import(pathToFileURL(config.entry).href);await authorization.authorize(controller.signal);save('workflow.json',authorization.brief);
  skills=await resolveSkills([...new Set(authorization.brief.graph.blocks.flatMap(block=>block.skills||[]))],source.paths,repo,sdk);save('skills.json',Object.fromEntries([...skills].map(([name,skill])=>[name,skill.copy||skill.folder])));
  // The image on this machine is used as it is. It is downloaded only when it is not here yet.
  const inspect=()=>docker(['image','inspect',environment.image],{signal:controller.signal});
  const found=await inspect().catch(async()=>{
   controller.signal.throwIfAborted();record({type:'stage-started',name:'Download the image'});
   try{await docker(['pull','--quiet',environment.image],{signal:controller.signal,timeout:1800000});}
   catch(error){controller.signal.throwIfAborted();throw Error(`The image ${environment.image} is not on this machine and could not be downloaded. ${error.message}`);}
   record({type:'stage-result',name:'Download the image',code:0});return inspect();
  });
  const info=JSON.parse(found.toString())[0];assertDockerHost(JSON.parse((await docker(['info','--format','{{json .}}'],{signal:controller.signal})).toString()),host,info.Id);
  save('environment.json',environment);
  // Image 1, built once per base image and pi version: the environment's image plus pi. This is the only build that downloads anything.
  const runtime=piRuntime(),runtimeFiles=fs.readdirSync(runtime,{recursive:true,withFileTypes:true}).filter(entry=>entry.isFile()&&!path.join(entry.parentPath,entry.name).includes('node_modules')).map(entry=>path.join(entry.parentPath,entry.name)).sort();
  if(!runtimeFiles.some(file=>path.basename(file)==='package-lock.json'))throw Error(`The pi runtime folder ${runtime} needs package.json and package-lock.json`);
  const piTag='draken-pi:'+fingerprint({base:info.Id,files:runtimeFiles.map(file=>[path.relative(runtime,file),crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]),recipe:2});
  if(!await docker(['image','inspect','--format','{{.Id}}',piTag],{signal:controller.signal}).then(()=>true,()=>false)){
   record({type:'stage-started',name:'Install pi into the run image'});
   const context=path.join(output,'pi-image');fs.mkdirSync(context,{mode:0o700});fs.cpSync(runtime,path.join(context,'pi'),{recursive:true,filter:file=>path.basename(file)!=='node_modules'});
   fs.writeFileSync(path.join(context,'Dockerfile'),`FROM ${info.Id}\nUSER root\nCOPY pi/ /factory/pi/\nRUN cd /factory/pi && npm ci --omit=dev --no-audit --no-fund && npm cache clean --force && chmod -R a+rX /factory/pi\n`);
   try{await docker(['build','--quiet','-t',piTag,context],{signal:controller.signal,timeout:900000});}
   catch(error){controller.signal.throwIfAborted();throw Error(`Pi could not be installed into the run image. This needs access to the npm registry and Node 22.19 or newer with npm in ${environment.image}. ${error.message}`);}
   finally{fs.rmSync(context,{recursive:true,force:true});}
   record({type:'stage-result',name:'Install pi into the run image',code:0});
  }
  // Image 2, built for every run without network access: image 1 plus the two scripts that run in the container.
  const worker=fs.readFileSync(path.join(__dirname,'factory-workspace/worker.cjs')),runner=fs.readFileSync(path.join(__dirname,'factory-workspace/runner.cjs'));
  // The scripts of the workflow's script blocks go into the image too: the agent can read them, and nothing in a container can change them.
  const scripts=[...new Set(authorization.brief.graph.blocks.flatMap(block=>block.script?[block.script]:[]))].sort().map(name=>{
   if(!/^[a-f0-9]{8}\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name))throw Error('Invalid script name in the workflow');return [name,fs.readFileSync(path.join(scriptsDirectory,name),'utf8')];});
  const key=fingerprint({environment,commit:source.commit,pi:piTag,runner:crypto.createHash('sha256').update(runner).digest('hex'),worker:crypto.createHash('sha256').update(worker).digest('hex'),scripts,platform:process.arch,wrapper:6});
  const context=path.join(output,'image');fs.mkdirSync(context,{mode:0o700});fs.writeFileSync(path.join(context,'runner.cjs'),runner);fs.writeFileSync(path.join(context,'worker.cjs'),worker);
  fs.mkdirSync(path.join(context,'scripts'));for(const [name,text] of scripts){fs.mkdirSync(path.dirname(path.join(context,'scripts',name)),{recursive:true});fs.writeFileSync(path.join(context,'scripts',name),text);}
  fs.writeFileSync(path.join(context,'Dockerfile'),`FROM ${piTag}\nUSER root\nRUN mkdir -p /factory/out /factory/sessions /workspace && chown 65532:65532 /workspace\nCOPY worker.cjs runner.cjs /factory/\nCOPY scripts/ /factory/scripts/\nRUN chmod 644 /factory/worker.cjs /factory/runner.cjs && chmod -R a+rX /factory/scripts\nLABEL draken.environment=${key}\nUSER 65532:65532\nWORKDIR /workspace\nCMD ["node", "/factory/worker.cjs"]\n`);
  image=(await docker(['build','--network=none','--quiet','-t','draken-workspace:'+key,context],{signal:controller.signal,timeout:180000})).toString().trim().split('\n').at(-1);
  if(!/^sha256:[a-f0-9]{64}$/.test(image))throw Error('Build did not return a pinned image ID');
  save('image.json',{id:image,base:environment.image,baseId:info.Id,pi:piTag,recipe:key});
  // The agent's records and its session are written straight into folders on this machine, so they are here whatever happens to the container.
  const user=containerUserOnHost(),run=path.basename(output)==='work'?path.basename(path.dirname(output)):path.basename(output);
  const sessions=authorization.sessionDirectory?path.join(authorization.sessionDirectory,run):undefined;
  await share(agentDirectory,user);if(sessions)await share(sessions,user);
  resources.push(['volume',volume]);await docker(['volume','create','--label','draken.factory.run='+prefix,volume]);
  const taskEnv=process.env.DRAKEN_WORKSPACE_ENV_FILE?['--env-file',path.resolve(process.env.DRAKEN_WORKSPACE_ENV_FILE)]:[];
  // A continued run gets the previous run's changes as a file, read like the pack through a read-only mount.
  const continued=authorization.brief.continued?path.join(path.dirname(path.resolve(briefFile)),'continue.patch'):undefined;if(continued)fs.chmodSync(continued,0o644);
  // A run that another run started at a call block reads that run's files: its volume, mounted so that nothing in it can be changed.
  const caller=process.env.DRAKEN_WORKSPACE_CALLER_VOLUME;if(caller&&!/^draken-workspace-[a-f0-9-]{36}-files$/.test(caller))throw Error('Invalid volume of the calling run');
  // Files the run was given to read (a research run gets its history, the saved workflows and the plan check): a folder beside its brief.
  const given=path.join(path.dirname(path.resolve(briefFile)),'given');
  resources.push(['container',container]);await docker(['create','-i',...dockerIsolation(container,'bridge',prefix),...taskEnv,'--mount',`type=volume,src=${volume},dst=/workspace`,...(fs.existsSync(given)?['--mount',`type=bind,src=${given},dst=/factory/given,readonly`]:[]),...(caller?['--mount',`type=volume,src=${caller},dst=/factory/caller,readonly`]:[]),'--mount',`type=bind,src=${agentDirectory},dst=/factory/out`,'--mount',`type=bind,src=${source.packFile},dst=/factory/source.pack,readonly`,...(continued?['--mount',`type=bind,src=${continued},dst=/factory/continue.patch,readonly`]:[]),
   ...(sessions?['--mount',`type=bind,src=${sessions},dst=/factory/sessions`]:[]),image,'node','-e','setInterval(()=>{},1000)']);
  const inspection=JSON.parse((await docker(['inspect',container])).toString())[0];delete inspection.Config.Env;save('container.json',inspection);
   await docker(['start',container]);
   await docker(['exec',container,'sh','-c','touch /factory/out/.probe && rm /factory/out/.probe'],{signal:controller.signal}).catch(()=>{controller.signal.throwIfAborted();throw Error(`The container cannot write to the run folder. Rootless Docker is expected to run it as host user ${user} (from /etc/subuid).`);});
   const copied=[...skills].filter(([,skill])=>skill.copy);
   if(copied.length){
    record({type:'stage-started',name:'Copy skills'});
    await docker(['exec',container,'mkdir','-p',...copied.map(([name])=>'/workspace/skills/'+name)],{signal:controller.signal});
    for(const [name,skill] of copied)await docker(['cp',skill.copy,`${container}:/workspace/skills/${name}${skill.copy.endsWith('/.')?'':'/'+skill.file}`],{signal:controller.signal,timeout:120000});
    record({type:'stage-result',name:'Copy skills',code:0});
   }
   // The checkout's pack is not in this message: the container reads it from its mounted file.
   const input={commit:source.commit,objectFormat:source.objectFormat,shallow:source.shallow,remote:process.env.DRAKEN_WORKSPACE_REMOTE||'',environment,...(authorization.brief.continued?{changes:true}:{})};
   await docker(['exec','-i',container,'node','/factory/worker.cjs'],{signal:controller.signal,timeout:900000,limit:64_000_000,input:JSON.stringify(input),onLine:line=>receive(JSON.parse(line))});
   // The container gets the model login as a file in its temporary storage: the current access token only, sent on stdin.
   // It is replaced each time pi on this machine is due to refresh it, and the running session reads the new one.
   const provider=config.model.slice(0,config.model.indexOf('/'));
   const writeLogin=async()=>{
    const {login,renewAt}=await containerLogin(sdk,config.agent,provider);
    await docker(['exec','-i',container,'sh','-c','umask 077; mkdir -p /tmp/pi-auth && cat > /tmp/pi-auth/.new && mv /tmp/pi-auth/.new /tmp/pi-auth/auth.json'],{input:login,timeout:30000});
    return renewAt;
   };
   const keepLogin=at=>{renewal=setTimeout(async()=>{
    let next;try{next=await writeLogin();}catch(error){if(ended)return;record({type:'login-renewal-failed',message:error.message});}
    // Try again in 20 seconds if the token could not be renewed; pi refreshes a few minutes before the old one stops working.
    if(!ended)keepLogin(next>Date.now()?next:Date.now()+19000);
   },Math.max(1000,at-Date.now()+1000));};
   keepLogin(await writeLogin());
   record({type:'stage-started',name:'Run workflow',phase:'agent'});
   // Stopping: the agent is asked first, so it records what it has; the command is ended if that takes more than 15 seconds.
   const stop=new AbortController();let stopTimer;
   requestStop=()=>{if(stopTimer)return;try{fs.writeFileSync(path.join(agentDirectory,'cancel'),'');}catch{}stopTimer=setTimeout(()=>stop.abort(),15000);};
   controller.signal.addEventListener('abort',requestStop,{once:true});if(controller.signal.aborted)requestStop();
   const brief=authorization.brief,request={brief,plan:authorization.plan,ref,environment,model:config.model,maxCalls:brief.policy.maxCalls,thinking:['off','low','medium','high'].includes(process.env.DRAKEN_FACTORY_THINKING)?process.env.DRAKEN_FACTORY_THINKING:'medium',sessionRoot:sessions?'/factory/sessions':'/factory/out/sessions',
    skills:Object.fromEntries([...skills].map(([name,{folder,file}])=>[name,{folder,file}]))};
   try{await docker(['exec','-i',container,'node','/factory/runner.cjs'],{signal:stop.signal,timeout:0,input:JSON.stringify(request),onLine:line=>{let event;try{event=JSON.parse(line);}catch{return;}receive(event);}});}
   finally{clearTimeout(stopTimer);controller.signal.removeEventListener('abort',requestStop);}
   controller.signal.throwIfAborted();if(denied)throw Error(denied);
   let agent;try{agent=JSON.parse(fs.readFileSync(path.join(agentDirectory,'result.json'),'utf8'));}catch{throw Error('The agent ended without recording a result');}
   if(!['completed','blocked'].includes(agent.status))throw Error(agent.detail||'The agent did not finish');
   modelCalls=agent.modelCalls;record({type:'stage-result',name:'Run workflow',phase:'agent',status:agent.status,code:agent.status==='completed'?0:1});
   outcome={status:agent.status,detail:agent.summary,commit:source.commit,image,modelCalls,sessionId:agent.sessionId,summary:agent.summary,output};
 }catch(error){outcome={status:controller.signal.aborted?'cancelled':'failed',detail:workerError||error.message,modelCalls,output,...accounting()};save('failure.json',outcome);}
 finally{
  ended=true;clearTimeout(renewal);
  if(checkoutComplete){
   const exporter=prefix+'-export';resources.push(['container',exporter]);
   try{
    await docker(['rm','--force',container]);
    await docker(['create','-i',...dockerIsolation(exporter,'none',prefix),'--mount',`type=volume,src=${volume},dst=/workspace,readonly`,'--mount',`type=bind,src=${source.packFile},dst=/factory/source.pack,readonly`,image]);
    save('export-container.json',JSON.parse((await docker(['inspect',exporter])).toString())[0]);
    // The container prints the changes and nothing else; they go straight to the file, whatever their size. The file gets
    // its name only when all of it is there, so a patch that exists is always a whole one.
    const patch=path.join(output,'changes.patch'),part=patch+'.part';
    const written=await toFile(part,binary,['--host',host,'start','--attach','--interactive',exporter],{env:{PATH:process.env.PATH,HOME:process.env.HOME,XDG_RUNTIME_DIR:process.env.XDG_RUNTIME_DIR},timeout:900000,
     input:JSON.stringify({commit:source.commit,objectFormat:source.objectFormat,shallow:source.shallow,exportOnly:true})});
    const state=JSON.parse((await docker(['inspect','--format','{{json .State}}',exporter])).toString());if(state.ExitCode!==0){fs.rmSync(part,{force:true});throw Error('Patch collection failed');}
    fs.renameSync(part,patch);record({type:'patch-saved',base:source.commit,bytes:written.bytes});
   }catch(error){retainVolume=true;outcome={...outcome,status:'interrupted',detail:'Patch collection failed; workspace retained for inspection',retainedVolume:volume,patchError:error.message};}
  }
  outcome={...outcome,...accounting()};
  if(outcome.status==='completed'&&outcome.accountingComplete===false)outcome={...outcome,status:'failed',detail:'Agent usage is unconfirmed'};
  const errors=[];for(const [kind,name] of resources.reverse())try{if(kind==='volume'&&retainVolume)continue;await docker(kind==='container'?['rm','--force',name]:[kind,'rm',name]);}catch(error){if(!/No such|not found/.test(error.message))errors.push(error.message);}
  if(errors.length){outcome={...outcome,status:'interrupted',detail:'Workspace cleanup needs attention',cleanupErrors:errors};}
  save('result.json',outcome);process.removeListener('SIGTERM',abort);process.removeListener('SIGINT',abort);
 }
 console.log(JSON.stringify(outcome,null,2));if(outcome.status!=='completed')process.exitCode=1;
}
module.exports={snapshot,containerUserOnHost,share};
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
