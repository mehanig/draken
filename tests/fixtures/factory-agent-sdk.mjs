// A stand-in for the pi SDK. The runner uses it the way it uses pi in the run image; on the host it serves the login and skill lookups.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
export const SettingsManager={inMemory:value=>value};
// On the host: getAuth is where pi would refresh an expired login. In the container: authPath is the login file the run was given.
export const ModelRuntime={create:async({authPath})=>({authPath,getModel:()=>({id:'fixture',provider:'fixture'}),settleCredentialWrites:async()=>{},
 // Like pi: an expired login is replaced in the file (new access token, new refresh token) before it is used.
 getAuth:async provider=>{
  let all;try{all=JSON.parse(fs.readFileSync(authPath,'utf8'));}catch{return;}
  const login=all[provider];if(login?.type!=='oauth'||login.expires>Date.now())return;
  const next=value=>value.replace(/\d+$/,n=>String(Number(n)+1));
  all[provider]={...login,access:next(login.access),refresh:next(login.refresh),expires:Date.now()+3600000};fs.writeFileSync(authPath,JSON.stringify(all));
 }})};
export const createExtensionRuntime=()=>({});
export class DefaultResourceLoader{async reload(){}getSkills(){return {skills:[]};}}
export const SessionManager={create:(_cwd,dir)=>{fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'fixture.jsonl');fs.writeFileSync(file,'{"type":"session"}\n');return {getSessionId:()=> 'fixture-session',getSessionFile:()=>file};}};
export async function createAgentSession(options){
 if(options.settingsManager.compaction.enabled||options.settingsManager.retry.provider.maxRetries!==0||options.settingsManager.cacheWarming!=='off')throw Error('Automatic model work enabled');
 if(options.resourceLoader.getExtensions().extensions.length||options.resourceLoader.getAgentsFiles().agentsFiles.length)throw Error('Resource discovery enabled');
 if(options.customTools)throw Error('The agent must use pi\'s own tools, not replacements');
 // The run's login holds an access token and nothing that can renew it.
 const login=JSON.parse(fs.readFileSync(options.modelRuntime.authPath,'utf8'));
 if(Object.values(login).some(credential=>credential.type!=='oauth'||!credential.access||credential.refresh!=='kept-on-the-host'))throw Error('The run was given more than an access token');
 // What the run asked pi for, for tests to read.
 fs.writeFileSync(path.join(options.cwd,'fixture-session.json'),JSON.stringify({thinkingLevel:options.thinkingLevel,system:options.resourceLoader.getSystemPrompt()}));
 const listeners=[],controller=new AbortController();const active=options.tools;let answer,prompts=0,turns=0,blocked=false;
 // Pi's own tools act directly on the files and shell where the session runs.
 const write=(file,content)=>{const target=path.join(options.cwd,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,content);};
 const bash=command=>execFileSync('bash',['-c',command],{cwd:options.cwd,stdio:'pipe'});
 const session={messages:[],providerCalls:0,agent:{streamFunction:async(_model,_context,sent)=>{if(sent&&'maxTokens' in sent)throw Error('The run must not cut replies short');fs.appendFileSync(path.join(options.cwd,'fixture-provider-calls'),'call\n');}},getActiveToolNames:()=>[...active],subscribe:f=>listeners.push(f),clearQueue:()=>{},abort:async()=>{controller.abort();},dispose:()=>{},getLastAssistantText:()=>'I looked at everything first. Then: {"status":"success","next":"done","summary":"This reply is not the result."}',
 prompt:async text=>{
  // At a call block that runs in another repository the runner asks for that workflow's inputs, not for work on a block.
  const asked=text.includes('\nIts inputs:\n')?JSON.parse(text.slice(text.indexOf('\nIts inputs:\n')+13)):null;
  // Asked once more for a result file that was missing or wrong: no block, no work, only the file.
  const again=text.startsWith('The result file ');if(!again)turns++;
  const first=++prompts===1,current=asked||again?null:JSON.parse(text.slice(text.indexOf('Current block:\n')+15));
  // Where the run reads the result of a turn: the file its instructions name. A reply is never read.
  const resultFile=options.resourceLoader.getSystemPrompt().match(/to the file (\S+answer\.json) with your write tool/)[1];
  if(process.env.FIXTURE_PROMPT_LOG)fs.appendFileSync(process.env.FIXTURE_PROMPT_LOG,JSON.stringify(text)+'\n');
  if(!options.resourceLoader.getSystemPrompt().includes('normal Docker bridge network access'))throw Error('Agent was not told normal networking is available');
  if(active.join(',')!=='read,write,edit,bash'||first!==text.includes('factory-workflow-enrichment-v4'))throw Error('Only the first block carries the saved enrichment');
  if(first&&text.includes('"task":"fixture-blocked"'))blocked=true;
  for(let i=0;i<2;i++){
   // FIXTURE_REFUSALS: for a numbered provider call, how the provider fails it. Like pi: a failed call ends with an error message that is
   // left out of the conversation, pi announces the retry, waits, and sends the request again, at most retry.maxRetries times.
   const failures=JSON.parse(process.env.FIXTURE_REFUSALS||'{}');let attempt=0;
   for(;;){
    await session.agent.streamFunction({},{},{});const failure=failures[++session.providerCalls];
    if(!failure)break;
    const failed={role:'assistant',stopReason:'error',errorMessage:failure.error,content:failure.partial?[{type:'text',text:'partial'}]:[],usage:{input:0,output:0,cacheRead:0,cacheWrite:0,cost:{total:0}}};
    for(const listener of listeners)listener({type:'message_end',message:failed});
    const retryable=/overloaded|connection/i.test(failure.error);
    if(!options.settingsManager.retry.enabled||!retryable||++attempt>options.settingsManager.retry.maxRetries){session.messages.push(failed);for(const listener of listeners)listener({type:'agent_settled'});return;}
    let cancelled=false;session.abortRetry=()=>{cancelled=true;};
    for(const listener of listeners)listener({type:'auto_retry_start',attempt,maxAttempts:options.settingsManager.retry.maxRetries,delayMs:options.settingsManager.retry.baseDelayMs*2**(attempt-1)});
    await new Promise(resolve=>setTimeout(resolve,5));
    if(cancelled){session.messages.push(failed);for(const listener of listeners)listener({type:'agent_settled'});return;}
   }
   if(first&&i===0&&text.includes('"task":"fixture-edit-files"')){
    for(const file of ['verify.cjs','package.json','tests/existing.cjs','scripts/existing.cjs','.github/workflows/existing.yml'])write(file,'changed by workflow\n');
    bash('test "$WORKFLOW_TEST_TOKEN" = configured-for-worker && test "$(git rev-list --count HEAD)" = 2 && test "$(git remote get-url origin)" = https://github.com/mehanig/draken.git && git add . && git commit -qm "Workflow edits"');
   }
   if(first&&i===0&&text.includes('fixture-chat-execution')){write('chat-launched.txt','workflow started from conversation\n');bash('test -f chat-launched.txt');}
   if(text.includes('"task":"fixture-cancel"')){
    write('cancelled.txt','retained before cancellation\n');
    for(const listener of listeners)listener({type:'tool_execution_start',toolName:'bash',toolCallId:'long-command',args:{command:'sleep 240'}});
    // A long command that ends when the session is aborted.
    await new Promise((_resolve,reject)=>{const timer=setTimeout(()=>reject(Error('The long command was never cancelled')),240000);controller.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(Error('Aborted'));},{once:true});});
   }
   // Answers like a model following the main way on, without a reason.
   const next=asked||again?'':(current.next.find(o=>o.kind==='main')||current.next[0]).block;
   answer=again?undefined:asked?JSON.stringify({inputs:Object.fromEntries(asked.map(input=>[input.name,`fixture ${input.name}`]))}):JSON.stringify(blocked?{status:'fail',next,summary:'Missing workflow credential'}:{status:'success',next,summary:`Fixture finished ${current.block.label}`});
   // FIXTURE_BLOCK_ANSWERS: what the model writes into the result file in its first, second, ... turn: an object, raw text, or null for
   // nothing at all. FIXTURE_RESULT_AGAIN: the same for the turn in which it is asked once more; without it the file is not written then.
   const scripted=JSON.parse(process.env[again?'FIXTURE_RESULT_AGAIN':'FIXTURE_BLOCK_ANSWERS']||'{}')[turns-1];if(scripted!==undefined)answer=scripted===null?undefined:typeof scripted==='string'?scripted:JSON.stringify(scripted);
   if(i===1&&answer!==undefined)fs.writeFileSync(resultFile,answer);
  const message={role:'assistant',stopReason:'stop',usage:{input:10,output:2,cacheRead:0,cacheWrite:0,cost:{total:0.001}}};session.messages.push(message);
  for(const listener of listeners)listener({type:'message_end',message});
  }
  for(const listener of listeners)listener({type:'agent_settled'});
 }};return {session};
}
