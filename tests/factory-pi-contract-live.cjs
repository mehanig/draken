// The runner against the real pi that Factory installs into run images (runtime/factory-pi), with the model replaced by scripted answers.
// It makes no provider calls. Run it after changing the pi version: node tests/factory-pi-contract-live.cjs
// It installs that pi into a temporary folder, or uses the dist/index.js given as the first argument.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const {runAgent}=require('../scripts/factory-workspace/runner.cjs'),{sessionPlan}=require('../dist/factory-enrichment'),graphs=require('./fixtures/workflow-graph.cjs');
async function main(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'factory-real-pi-'));let entry=process.argv[2];
 if(!entry){
  const install=path.join(root,'pi');fs.cpSync(path.resolve(__dirname,'../runtime/factory-pi'),install,{recursive:true,filter:file=>path.basename(file)!=='node_modules'});
  cp.execFileSync('npm',['ci','--omit=dev','--no-audit','--no-fund'],{cwd:install,stdio:'inherit'});entry=path.join(install,'node_modules/@earendil-works/pi-coding-agent/dist/index.js');
 }
 entry=fs.realpathSync(entry);const version=JSON.parse(fs.readFileSync(path.resolve(entry,'../../package.json'),'utf8')).version;
 const real=await import(pathToFileURL(entry).href),{AssistantMessageEventStream}=await import(pathToFileURL(path.resolve(entry,'../../../pi-ai/dist/utils/event-stream.js')).href);
 // Real pi with only the model replaced: the first answer of each block asks pi's own read tool for a file, the second finishes the block.
 const seen=[];let call=0;
 const sdk={...real,createAgentSession:async options=>{
  const result=await real.createAgentSession(options);result.session.agent.getApiKey=async()=>'no-provider-call';
  result.session.agent.streamFunction=(model,context)=>{
   call++;seen.push(JSON.stringify(context.messages));const stream=new AssistantMessageEventStream();let content,stopReason='stop';
   if(call%2===1){content=[{type:'toolCall',id:'read-'+call,name:'read',arguments:{path:'index.cjs'}}];stopReason='toolUse';}
   else content=[{type:'text',text:JSON.stringify({status:'success',next:call===2?'publish':'done',summary:'Read index.cjs with pi\'s own tool'})}];
   const message={role:'assistant',content,api:model.api,provider:model.provider,model:model.id,stopReason,usage:{input:1,output:1,cacheRead:0,cacheWrite:0,totalTokens:2,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},timestamp:Date.now()};
   stream.push({type:'done',reason:stopReason,message});stream.end();return stream;
  };return result;
 }};
 const directory=path.join(root,'out'),workspace=path.join(root,'repo'),login=path.join(root,'login');fs.mkdirSync(workspace);fs.mkdirSync(login);
 fs.writeFileSync(path.join(workspace,'index.cjs'),'module.exports = "found by the real read tool";\n');
 // The login a run container gets: an access token and nothing that can renew it.
 fs.writeFileSync(path.join(login,'auth.json'),JSON.stringify({openai:{type:'oauth',access:'not-a-real-token',refresh:'kept-on-the-host',expires:Date.now()+86400000}}));
 const workflow={id:'fixture',revision:'1',locationKey:'fixture',purpose:'Repair parser',appliesWhen:'Bug',method:['Reproduce','Fix'],limitations:[]},saved=require('./fixtures/workflow-enrichment.cjs')(workflow);
 const plan=sessionPlan(workflow,'Fix parser','fixture',saved,8),events=[];
 const result=await runAgent({sdk,sdkVersion:version,directory,sessionRoot:path.join(directory,'sessions'),workspace,authPath:path.join(login,'auth.json'),plan,
  // The session is filed under a repository path that does not exist where the agent runs, as in the container.
  brief:{...plan,repository:'/home/someone/project-not-on-this-machine',locationKey:'fixture',commit:'fixture',graph:graphs.withDelivery(),allow:['publish']},
  ref:'HEAD',environment:{},model:process.env.DRAKEN_PI_FINAL_MODEL||'openai/gpt-6-astra',signal:new AbortController().signal,record:event=>events.push(event),maxCalls:8});
 assert.equal(result.status,'completed');assert.deepEqual(result.path.map(step=>step.block),['change','publish'],'two blocks in one session');
 assert.equal(result.modelCalls,4);assert.equal(result.completedCalls,4);assert.equal(result.accountingComplete,true);
 assert.ok(seen[1].includes('found by the real read tool'),'pi\'s own read tool read the file in the checkout');
 assert.ok(seen[0].includes('factory-workflow-enrichment-v4')&&!seen[2].slice(seen[1].length).includes('factory-workflow-enrichment-v4'),'the saved enrichment is sent once');
 assert.deepEqual(events.filter(event=>event.type==='agent-tool').map(event=>[event.tool,event.action]),[['read','index.cjs'],['read','index.cjs']]);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'enrichment.json'))),saved);
 const metadata=JSON.parse(fs.readFileSync(path.join(directory,'session.json'))),records=fs.readFileSync(path.join(directory,'sessions',metadata.file),'utf8').trim().split('\n').map(line=>JSON.parse(line));
 assert.equal(metadata.sdkVersion,version);assert.equal(records.filter(entry=>entry.type==='message'&&entry.message.role==='assistant').length,4);
 assert.equal(records[0].cwd,'/home/someone/project-not-on-this-machine','the session is filed under the repository it worked on');
 assert.ok(!fs.readFileSync(path.join(directory,'sessions',metadata.file),'utf8').includes('not-a-real-token'),'the login is not in the session');
 for(const file of fs.readdirSync(login))assert.ok(['auth.json','auth.json.lock','models-store.json'].includes(file),'pi writes only its own files next to the login: '+file);
 // Stopping while pi's own bash tool runs a long command: the session ends promptly and the run is recorded as cancelled.
 const stopped=path.join(root,'stopped'),controller=new AbortController(),started=Date.now();
 const waiting={...real,createAgentSession:async options=>{
  const result=await real.createAgentSession(options);result.session.agent.getApiKey=async()=>'no-provider-call';
  result.session.agent.streamFunction=model=>{
   const stream=new AssistantMessageEventStream(),message={role:'assistant',content:[{type:'toolCall',id:'long',name:'bash',arguments:{command:'sleep 120'}}],api:model.api,provider:model.provider,model:model.id,stopReason:'toolUse',usage:{input:1,output:1,cacheRead:0,cacheWrite:0,totalTokens:2,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},timestamp:Date.now()};
   stream.push({type:'done',reason:'toolUse',message});stream.end();return stream;
  };return result;
 }};
 await assert.rejects(runAgent({sdk:waiting,sdkVersion:version,directory:stopped,sessionRoot:path.join(stopped,'sessions'),workspace,authPath:path.join(login,'auth.json'),plan,
  brief:{...plan,repository:workspace,locationKey:'fixture',commit:'fixture',graph:graphs.single(),allow:[]},ref:'HEAD',environment:{},model:process.env.DRAKEN_PI_FINAL_MODEL||'openai/gpt-6-astra',signal:controller.signal,
  record:event=>{if(event.type==='agent-tool'&&event.action==='sleep 120')setTimeout(()=>controller.abort(),500);},maxCalls:8}));
 assert.ok(Date.now()-started<15000,'the long command was ended, not waited for');assert.equal(JSON.parse(fs.readFileSync(path.join(stopped,'result.json'))).status,'cancelled');
 console.log(JSON.stringify({pi:version,node:process.version,oneSession:true,blocks:2,ownReadTool:true,stoppedDuringCommand:true,scriptedModelCalls:5,providerCalls:0,receipts:root}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
