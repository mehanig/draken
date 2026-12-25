const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{pathToFileURL}=require('node:url');
const {sessionPlan}=require('../dist/factory-enrichment'),fixtureEnrichment=require('./fixtures/workflow-enrichment.cjs'),graphs=require('./fixtures/workflow-graph.cjs');
const {runAgent}=require('../scripts/factory-workspace/runner.cjs');
const {resolveSkills,containerLogin,sdkConfiguration}=require('../scripts/factory-workspace/host-pi.cjs');
const workflow={id:'workflow',revision:'1',locationKey:'repo',purpose:'Fix a bug',appliesWhen:'Reproducible bug',method:['Reproduce','Edit','Test and repair'],limitations:[]};
test('whole-workflow plan retains every step without fabricating a one-step discovery',()=>{
 const plan=sessionPlan(workflow,'Fix the issue','repo',fixtureEnrichment(workflow),8);assert.deepEqual(plan.workflow.method,workflow.method);assert.equal(Object.hasOwn(plan.policy,'publication'),false);
 plan.workflow.method[0]='changed';assert.equal(workflow.method[0],'Reproduce');
 assert.throws(()=>sessionPlan(workflow,'Fix','other'),/scope/);assert.throws(()=>sessionPlan(workflow,'Fix','repo',fixtureEnrichment(workflow),0),/allowance/);
});

// The runner as it works in the run container, here with the stand-in pi and a temporary folder as its checkout.
async function inTemp(fn){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-run-'));try{await fn(dir);}finally{delete process.env.FIXTURE_BLOCK_ANSWERS;delete process.env.FIXTURE_RESULT_AGAIN;delete process.env.FIXTURE_PROMPT_LOG;delete process.env.FIXTURE_REFUSALS;fs.rmSync(dir,{recursive:true,force:true});}}
async function run(dir,name,{task='Fix',maxCalls=null,graph=graphs.single(),allow=[],record=()=>{},skills={},calls={},parent,preface,thinking}={}){
 const directory=path.join(dir,name),plan=sessionPlan(workflow,task,'repo',fixtureEnrichment(workflow),maxCalls);fs.mkdirSync(directory,{recursive:true});
 fs.writeFileSync(path.join(directory,'auth.json'),JSON.stringify({fixture:{type:'oauth',access:'access-token',refresh:'kept-on-the-host',expires:Date.now()+3600000}}));
 return runAgent({sdk:await import(pathToFileURL(path.resolve('tests/fixtures/factory-agent-sdk.mjs'))),sdkVersion:'fixture',directory,sessionRoot:path.join(directory,'sessions'),workspace:directory,authPath:path.join(directory,'auth.json'),
  plan,brief:{...plan,repository:'/home/someone/project',locationKey:'repo',commit:'base',graph,allow,calls,...(parent?{parent}:{}),...(preface?{preface}:{})},ref:'HEAD',environment:{},model:'fixture/test',signal:new AbortController().signal,record,maxCalls,skills,...(thinking?{thinking}:{})});
}
test('model calls are recorded before they are sent and stop at the call limit; the host can read every file the agent writes',async()=>inTemp(async dir=>{
 const output=path.join(dir,'run');await assert.rejects(run(dir,'run',{maxCalls:1}),/allowance/);
 assert.equal(fs.readFileSync(path.join(output,'fixture-provider-calls'),'utf8'),'call\n');const entries=fs.readFileSync(path.join(output,'accounting.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.deepEqual(entries.map(e=>e.type),['request','response']);assert.equal(entries[0].call,1);assert.equal(JSON.parse(fs.readFileSync(path.join(output,'result.json'))).modelCalls,1);
 // These files go to a folder shared with the host; a private mode would lock the host out of them.
 for(const file of ['accounting.jsonl','status.json','result.json','session.json','sessions/fixture.jsonl'])assert.equal(fs.statSync(path.join(output,file)).mode&0o044,0o044,file+' is not created private');
}));
test('one session accounts for all its model calls and reuses the saved enrichment',async()=>inTemp(async dir=>{
 const result=await run(dir,'success',{maxCalls:2});assert.equal(result.modelCalls,2);assert.equal(result.completedCalls,2);assert.equal(result.accountingComplete,true);assert.equal(result.sessionId,'fixture-session');
 const enriched=JSON.parse(fs.readFileSync(path.join(dir,'success/enrichment.json')));assert.deepEqual(enriched,fixtureEnrichment(workflow));assert.equal(enriched.guidance.steps.length,3);assert.ok(enriched.requirements.some(s=>s.includes('repair and retest')));
 const session=JSON.parse(fs.readFileSync(path.join(dir,'success/session.json')));assert.equal(session.id,'fixture-session');assert.equal(session.repository,'/home/someone/project');assert.equal(session.file,'fixture.jsonl');
}));
test('a run is told that it has no limit of time or steps and must finish each block; stop is for what it cannot control; its model thinks before it acts',async()=>inTemp(async dir=>{
 const asked=name=>JSON.parse(fs.readFileSync(path.join(dir,name,'fixture-session.json'),'utf8'));
 await run(dir,'free');const free=asked('free');
 assert.match(free.system,/Work only on the current block, and do ALL of it\. There is no time limit, and no limit on the number of steps or model calls; any mention of a run allowance means only that\./);
 assert.match(free.system,/Much work still to do is never a reason to end a block; go on until everything the block asks for is done and checked\./);
 assert.match(free.system,/Choose "stop" only when something outside your control prevents the work or forbids it: a missing credential or tool, a rule that does not allow it, a request that contradicts itself, or a check that still fails after real attempts to repair it\./);
 assert.match(free.system,/Never choose "stop" because work remains, because the block is large, or to hand unfinished work back\./);assert.match(free.system,/Use fail only when the block cannot be completed for such a reason/);
 assert.equal(free.thinkingLevel,'medium','medium unless the run was given another level');
 // A run with a call limit is told the number, and that it is the only limit.
 await run(dir,'limited',{maxCalls:40,thinking:'high'});const limited=asked('limited');
 assert.match(limited.system,/There is no time limit, and a limit of 40 model calls for the whole run and no other limit; any mention of a run allowance means only that\./);assert.equal(limited.thinkingLevel,'high');
 await run(dir,'quick',{thinking:'off'});assert.equal(asked('quick').thinkingLevel,'off');
}));
test('a block\'s result is the file the model writes, never its reply; a missing or wrong file is asked for once more, with what is wrong',async()=>inTemp(async dir=>{
 const log=path.join(dir,'prompts.jsonl'),prompts=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);process.env.FIXTURE_PROMPT_LOG=log;
 // The run names the file in its instructions; it is in the run's own folder, not in the repository.
 await run(dir,'plain');const file=path.join(dir,'plain','answer.json'),{system}=JSON.parse(fs.readFileSync(path.join(dir,'plain/fixture-session.json'),'utf8'));
 assert.ok(system.includes(`write the block's result to the file ${file} with your write tool, as JSON: {"status":"success" or "fail","next":"one of the offered next blocks"`));
 assert.match(system,/Draken reads the result from that file and from nowhere else: nothing in your reply is taken as the result/);assert.equal(system.includes('end your reply with ONLY JSON'),false);
 // The stand-in model's reply always holds another answer; the file's content is what counts.
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'plain/block-1-work.json'))),{block:'work',label:'Do the work',status:'success',next:'done',why:'',summary:'Fixture finished Do the work'});
 // Each block's prompt names the file again, with the block.
 assert.equal(JSON.parse(prompts()[0].slice(prompts()[0].indexOf('Current block:\n')+15)).writeResultTo,file);assert.equal(prompts().length,1);
 // Nothing written: asked once more, only for the file. Written then: the run goes on.
 const events=[];fs.rmSync(log);process.env.FIXTURE_BLOCK_ANSWERS=JSON.stringify({0:null});process.env.FIXTURE_RESULT_AGAIN=JSON.stringify({0:{status:'success',next:'done',summary:'Written when asked again.'}});
 const forgot=await run(dir,'forgot',{record:event=>events.push(event)});assert.equal(forgot.status,'completed');assert.equal(forgot.modelCalls,4,'the second request is a turn of its own');
 assert.equal(prompts()[1],`The result file ${path.join(dir,'forgot','answer.json')} was not written. Write it now with your write tool, as described before. Do no other work.`);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'forgot/block-1-work.json'))).summary,'Written when asked again.');assert.deepEqual(events.filter(e=>e.type==='result-file-asked-again'),[{type:'result-file-asked-again',problem:'was not written'}]);
 // Wrong content: told exactly what is wrong.
 for(const [name,wrote,problem] of [['status',{status:'done',next:'done',summary:'x'},'needs "status": "success" or "fail"'],['next',{status:'success',next:'elsewhere',summary:'x'},'needs "next": one of "done", "stop"'],
  ['summary',{status:'success',next:'done'},'needs "summary": text'],['number',{status:'success',next:'done',summary:7},'needs "summary": text'],
  ['why',{status:'fail',next:'stop',summary:'x',why:' '},'needs "why": the reason for not taking the main next block'],['list',[1],'must hold one JSON object'],['text','Done.','is not valid JSON']]){
  fs.rmSync(log);process.env.FIXTURE_BLOCK_ANSWERS=JSON.stringify({0:wrote});process.env.FIXTURE_RESULT_AGAIN=JSON.stringify({0:{status:'success',next:'done',summary:'Repaired.'}});
  assert.equal((await run(dir,name)).status,'completed',name);assert.equal(prompts()[1],`The result file ${path.join(dir,name,'answer.json')} ${problem}. Write it now with your write tool, as described before. Do no other work.`);
 }
 // A long summary is taken whole in the block's record: a long report does not fail finished work.
 fs.rmSync(log);process.env.FIXTURE_BLOCK_ANSWERS=JSON.stringify({0:{status:'success',next:'done',summary:'s'.repeat(30000)}});delete process.env.FIXTURE_RESULT_AGAIN;
 const long=await run(dir,'long');assert.equal(long.status,'completed');assert.equal(prompts().length,1);assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'long/block-1-work.json'))).summary.length,30000);
 // Still wrong after that: the run fails and says what was wrong. It is asked once more, not again and again.
 fs.rmSync(log);process.env.FIXTURE_BLOCK_ANSWERS=JSON.stringify({0:null});delete process.env.FIXTURE_RESULT_AGAIN;
 await assert.rejects(run(dir,'never'),e=>e.message==='Block "Do the work" gave no usable result: its result file was not written');assert.equal(prompts().length,2);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'never/result.json'))).status,'failed');
 // A result left by an earlier block is not taken for the next one: each turn starts without the file.
 fs.rmSync(log);process.env.FIXTURE_BLOCK_ANSWERS=JSON.stringify({1:null});
 await assert.rejects(run(dir,'stale',{graph:graphs.withDelivery(),allow:['publish']}),/Block "Publish" gave no usable result: its result file was not written/);
 assert.equal(fs.existsSync(path.join(dir,'stale/block-1-change.json')),true);assert.equal(fs.existsSync(path.join(dir,'stale/block-2-publish.json')),false);
 // The inputs for a call block are given the same way.
 const seen=[];fs.rmSync(log);process.env.FIXTURE_BLOCK_ANSWERS=JSON.stringify({1:{inputs:{version:7}}});process.env.FIXTURE_RESULT_AGAIN=JSON.stringify({1:{inputs:{version:'1.37.0'}}});
 await run(dir,'call',{graph:graphs.withCall(),calls:agentWorkflow,record:otherRun(path.join(dir,'call'),[{code:0,output:'Released.'}],seen)});assert.deepEqual(seen[0].inputs,{version:'1.37.0'});
 assert.match(prompts()[1],/Write them to the file \S+answer\.json as JSON: \{"inputs":\{"name":"value"\}\}, or \{"cannot":"why"\} when a required input cannot be given\./);
 assert.match(prompts()[2],/^The result file \S+answer\.json must hold \{"inputs":\{\.\.\.\}\} with a text value for each input, or \{"cannot":"why"\}\. Write it now/);
}));
test('a run with no call limit completes normally',async()=>inTemp(async dir=>{
 const result=await run(dir,'unlimited');assert.equal(result.modelCalls,2);assert.equal(result.accountingComplete,true);
}));
test('blocked endpoint remains blocked with confirmed usage',async()=>inTemp(async dir=>{
 const result=await run(dir,'blocked',{task:'fixture-blocked',maxCalls:2});assert.equal(result.status,'blocked');assert.equal(result.accountingComplete,true);assert.match(result.summary,/credential/);
}));
test('the host pi setting only has to point at a pi SDK; its version is not fixed',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'host-pi-')),prior={...process.env};fs.mkdirSync(path.join(dir,'dist'));fs.copyFileSync('tests/fixtures/factory-agent-sdk.mjs',path.join(dir,'dist/index.js'));
 Object.assign(process.env,{DRAKEN_FACTORY_PI_SDK:path.join(dir,'dist/index.js'),DRAKEN_PI_FINAL_MODEL:'fixture/test',DRAKEN_PI_BIN:'/not-called'});
 try{
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({type:'module',name:'@earendil-works/pi-coding-agent',version:'9.9.9'}));assert.equal(sdkConfiguration().model,'fixture/test');
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({name:'something-else',version:'1.0.0'}));assert.throws(()=>sdkConfiguration(),/does not point at the pi SDK/);
 }finally{for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);fs.rmSync(dir,{recursive:true,force:true});}
});
test('a run container gets the current access token and nothing that can renew it; pi on the host does the refreshing',async()=>{
 const agent=fs.mkdtempSync(path.join(os.tmpdir(),'host-login-')),file=path.join(agent,'auth.json'),asked=[];
 const expires=Date.now()+120000,stored={type:'oauth',access:'access-1',refresh:'refresh-secret',expires,clientId:'client',scopes:['a']};
 // Like pi: asking for the login replaces an expired token in the file before answering.
 const sdk={ModelRuntime:{create:async({authPath})=>({getAuth:async provider=>{asked.push([provider,authPath]);const all=JSON.parse(fs.readFileSync(authPath,'utf8'));if(all[provider]?.expires<Date.now()){all[provider]={...all[provider],access:'access-2',refresh:'refresh-secret-2',expires};fs.writeFileSync(authPath,JSON.stringify(all));}}})}};
 try{
  fs.writeFileSync(file,JSON.stringify({fixture:stored,other:{type:'oauth',access:'other-access',refresh:'other-refresh',expires}}));
  const first=await containerLogin(sdk,agent,'fixture'),login=JSON.parse(first.login);
  assert.deepEqual(asked,[['fixture',file]]);assert.equal(first.renewAt,expires,'the next refresh is due when pi says the token expires');
  assert.deepEqual(Object.keys(login),['fixture'],'only the provider the run uses');assert.equal(login.fixture.access,'access-1');assert.equal(login.fixture.clientId,'client');
  assert.equal(login.fixture.refresh,'kept-on-the-host');assert.ok(!first.login.includes('refresh-secret')&&!first.login.includes('other-'));
  assert.ok(login.fixture.expires>Date.now()+3600000,'pi in the container never tries to refresh');
  fs.writeFileSync(file,JSON.stringify({fixture:{...stored,expires:Date.now()-1000}}));
  assert.equal(JSON.parse((await containerLogin(sdk,agent,'fixture')).login).fixture.access,'access-2','an expired token is refreshed first');
  fs.writeFileSync(file,JSON.stringify({fixture:{type:'api_key',key:'sk-secret'}}));
  await assert.rejects(containerLogin(sdk,agent,'fixture'),error=>/need "fixture" signed in to pi with OAuth.*found a "api_key" login/.test(error.message)&&!error.message.includes('sk-secret'));
  fs.writeFileSync(file,'{}');await assert.rejects(containerLogin(sdk,agent,'fixture'),/found no login/);
 }finally{fs.rmSync(agent,{recursive:true,force:true});}
});
test('run places are shared between profiles; an interrupted run without confirmed cleanup holds one place, not all of them',()=>{
 const {claimFactoryExecution}=require('../dist/factory/execution-owner'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'factory-owner-')),prior=process.env.DRAKEN_DATA_DIR;process.env.DRAKEN_DATA_DIR=dir;
 try{
  const release=claimFactoryExecution('one',1);assert.throws(()=>claimFactoryExecution('two',1),/All run places are in use/);release();const next=claimFactoryExecution('two',1);next();
  for(const folder of ['factory-workspaces','factory-runs']){
   const run=path.join(dir,folder,'12345678-1234-4234-8234-123456789abc');fs.mkdirSync(path.join(run,'work'),{recursive:true});
   for(const file of ['request.json','exit.json','work/resources.json'])fs.writeFileSync(path.join(run,file),'{}');
   assert.throws(()=>claimFactoryExecution('three',1),/All run places are in use/,'with one place, the uncleaned run holds it');
   const beside=claimFactoryExecution('beside',2);beside();
   fs.writeFileSync(path.join(run,'work/cleanup.json'),'{"completed":true}');const release=claimFactoryExecution('cleaned',1);release();
   fs.writeFileSync(path.join(run,'work/result.json'),'{"status":"blocked"}');const afterBlocked=claimFactoryExecution('after-blocked',1);afterBlocked();
   fs.rmSync(run,{recursive:true});
  }
 }finally{if(prior===undefined)delete process.env.DRAKEN_DATA_DIR;else process.env.DRAKEN_DATA_DIR=prior;fs.rmSync(dir,{recursive:true,force:true});}
});

const walk=(dir,name,graph,allow,answers)=>{if(answers)process.env.FIXTURE_BLOCK_ANSWERS=JSON.stringify(answers);else delete process.env.FIXTURE_BLOCK_ANSWERS;const events=[];
 return run(dir,name,{graph,allow,record:e=>events.push(e)}).then(result=>({result,events,blocks:fs.readdirSync(path.join(dir,name)).filter(f=>f.startsWith('block-')).sort()}),error=>({error,events}));};
test('the runner walks the graph one block per prompt in one session and offers outside actions only when allowed',async()=>inTemp(async dir=>{
 const held=await walk(dir,'held',graphs.withDelivery(),[]);
 assert.equal(held.result.status,'completed');assert.deepEqual(held.result.path.map(s=>s.block),['change']);assert.match(held.result.summary,/Path: Change and check > Done/);
 assert.deepEqual(held.events.filter(e=>e.phase==='block').map(e=>[e.type,e.name]),[['stage-started','Change and check'],['stage-result','Change and check']]);
 const allowed=await walk(dir,'allowed',graphs.withDelivery(),['publish']);
 assert.deepEqual(allowed.result.path.map(s=>s.block),['change','publish']);assert.equal(allowed.result.sessionId,'fixture-session');assert.deepEqual(allowed.blocks,['block-1-change.json','block-2-publish.json']);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'allowed','block-1-change.json'),'utf8')).next,'publish');
}));
test('a block answer outside the graph, an optional arrow without a reason, or a fourth return stops the run',async()=>inTemp(async dir=>{
 const outside=await walk(dir,'outside',graphs.withDelivery(),[],[{status:'success',next:'publish',summary:'Published anyway'}]);
 assert.equal(outside.error.message,'Block "Change and check" gave no usable result: its result file needs "next": one of "change", "done", "stop"');assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'outside','result.json'),'utf8')).status,'failed');
 const reasonless=await walk(dir,'reasonless',graphs.withDelivery(),[],[{status:'fail',next:'change',summary:'Tests failed'}]);assert.equal(reasonless.error.message,'Block "Change and check" gave no usable result: its result file needs "why": the reason for not taking the main next block');
 const loop=await walk(dir,'loop',graphs.withDelivery(),[],Array.from({length:4},()=>({status:'fail',next:'change',why:'Tests still fail',summary:'Retrying'})));
 assert.equal(loop.result.status,'blocked');assert.match(loop.result.summary,/more than 3 times/);assert.equal(loop.result.path.length,4);
 const notJson=await walk(dir,'text',graphs.single(),[],['Done, all good.']);assert.equal(notJson.error.message,'Block "Do the work" gave no usable result: its result file is not valid JSON');
}));
test('an outside-effect start block runs only when the run allows it',async()=>inTemp(async dir=>{
 const graph=graphs.single();graph.blocks[0].external=true;
 const held=await walk(dir,'held-start',graph,[]);
 assert.equal(held.result.status,'blocked');assert.match(held.result.summary,/"Do the work" is an outside action this run does not allow/);assert.deepEqual(held.result.path,[]);
 assert.equal(fs.existsSync(path.join(dir,'held-start','fixture-provider-calls')),false,'no prompt was sent');
 const allowed=await walk(dir,'allowed-start',graph,['work']);assert.equal(allowed.result.status,'completed');assert.deepEqual(allowed.result.path.map(s=>s.block),['work']);
}));
test('any block can stop the run as blocked with a reason, without an arrow for it',async()=>inTemp(async dir=>{
 const stopped=await walk(dir,'stopped',graphs.withDelivery(),['publish'],[{status:'fail',next:'stop',why:'The registry is down',summary:'Could not check the registry'}]);
 assert.equal(stopped.result.status,'blocked');assert.match(stopped.result.summary,/Stopped at "Change and check": The registry is down/);assert.deepEqual(stopped.result.path.map(s=>s.next),['stop']);
 const silent=await walk(dir,'silent',graphs.withDelivery(),['publish'],[{status:'fail',next:'stop',summary:'Gave up'}]);assert.equal(silent.error.message,'Block "Change and check" gave no usable result: its result file needs "why": the reason for not taking the main next block','stopping needs a reason');
}));
test('project skills come from the commit being run, others from pi on this machine; a missing skill stops the run before it starts',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'skills-'));
 const sdk={DefaultResourceLoader:class{async reload(){}getSkills(){return {skills:[{name:'untangle',filePath:path.join(dir,'untangle','SKILL.md'),baseDir:path.join(dir,'untangle')},{name:'note',filePath:path.join(dir,'note.md'),baseDir:dir}]};}}};
 try{
  const none=new Set(),found=await resolveSkills(['untangle','note'],none,'/repo',sdk);
  assert.deepEqual(found.get('untangle'),{folder:'/workspace/skills/untangle',file:'SKILL.md',copy:path.join(dir,'untangle')+'/.'},'an installed skill folder is copied whole');
  assert.deepEqual(found.get('note'),{folder:'/workspace/skills/note',file:'note.md',copy:path.join(dir,'note.md')},'a single-file skill is copied alone, not its whole folder');
  await assert.rejects(resolveSkills(['untangle','gone'],none,'/repo',sdk),/Skill "gone" used by this workflow is not available: install it for pi on this machine or commit it to the repository's \.pi\/skills/);
  const committed=new Set(['.claude/skills/review/SKILL.md','.agents/skills/lint.md','src/index.js']);
  const project=await resolveSkills(['review','lint','untangle'],committed,'/repo',sdk);
  assert.deepEqual(project.get('review'),{folder:'/workspace/repo/.claude/skills/review',file:'SKILL.md'},'a committed Claude Code skill is read in the run\'s own checkout, not copied');
  assert.deepEqual(project.get('lint'),{folder:'/workspace/repo/.agents/skills',file:'lint.md'});assert.ok(project.get('untangle').copy,'other skills come from pi');
  assert.equal((await resolveSkills(['review'],committed,'/repo',{DefaultResourceLoader:class{constructor(){throw Error('pi loader not needed');}}})).size,1,'project skills need no pi lookup');
  assert.equal((await resolveSkills([],none,'/repo',sdk)).size,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('a block that uses a skill gets it in pi\'s format with its real location, once per session',async()=>inTemp(async dir=>{
 const folder=path.join(dir,'skill');fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'SKILL.md'),'---\nname: untangle\n---\nRefactor carefully.\n');
 const graph=graphs.withDelivery();graph.blocks[0].skills=['untangle'];graph.edges=graph.edges.filter(e=>e.kind==='main');
 const log=path.join(dir,'prompts.jsonl');process.env.FIXTURE_PROMPT_LOG=log;
 const result=await run(dir,'run',{graph,allow:['publish'],skills:{untangle:{folder,file:'SKILL.md'}}});
 assert.equal(result.status,'completed');const prompts=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
 assert.ok(prompts[0].includes(`<skill name="untangle" location="${folder}/SKILL.md">\nReferences are relative to ${folder}.\n\nRefactor carefully.\n</skill>`));
 assert.ok(!prompts[0].includes('name: untangle'),'frontmatter is left out');assert.ok(!prompts[1].includes('<skill'),'a block without the skill does not repeat it');
}));

// The host's part of a script block, as the runner sees it: after the request, the script's result appears as a file.
const scriptHost=(directory,results,seen=[])=>event=>{if(event.type!=='script-request')return;seen.push(event);fs.writeFileSync(path.join(directory,`script-${event.id}.json`),JSON.stringify(results.shift()));};
test('a script block is run by the host, not the model: it gets the previous block\'s report, and the next block is told what it printed',async()=>inTemp(async dir=>{
 const log=path.join(dir,'prompts.jsonl'),seen=[];process.env.FIXTURE_PROMPT_LOG=log;
 const result=await run(dir,'script',{graph:graphs.withScript(),allow:['act'],record:scriptHost(path.join(dir,'script'),[{code:0,output:'merged #7'}],seen)});
 assert.equal(result.status,'completed');assert.equal(result.modelCalls,4,'the stand-in model makes two calls for each of the two model blocks, none for the script block');
 assert.deepEqual(result.path.map(step=>[step.block,step.status]),[['look','success'],['act','success'],['report','success']]);
 assert.deepEqual(seen.map(event=>[event.id,event.block,event.input]),[[2,'act','Fixture finished Look']]);
 const prompts=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(prompts.length,2);
 assert.match(prompts[0],/"id":"act","label":"Act","runBy":"a script, not you"/);
 assert.match(prompts[1],/The block "Act" was run by a script, not by you\. What it printed:\nmerged #7\nCurrent block:/);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'script/block-2-act.json'))).summary,'merged #7');
}));
test('a script that fails stops the run with what it reported; a script block that is an outside action runs only when allowed',async()=>inTemp(async dir=>{
 const failed=await run(dir,'failed',{graph:graphs.withScript(),allow:['act'],record:scriptHost(path.join(dir,'failed'),[{code:1,output:'GH_TOKEN is not set'}])});
 assert.equal(failed.status,'blocked');assert.equal(failed.modelCalls,2);assert.match(failed.summary,/^The script of "Act" failed\. GH_TOKEN is not set/);
 const seen=[],skipped=await run(dir,'skipped',{graph:graphs.withScript(),record:scriptHost(path.join(dir,'skipped'),[],seen)});
 assert.equal(seen.length,0);assert.deepEqual(skipped.path.map(step=>step.block),['look']);assert.equal(skipped.status,'completed','the run ends before the outside action it does not allow');
}));
test('a start block is done by the host, not the model: it gets the previous report, and the next block is told which message was sent',async()=>inTemp(async dir=>{
 const log=path.join(dir,'prompts.jsonl'),seen=[];process.env.FIXTURE_PROMPT_LOG=log;
 const host=directory=>event=>{if(event.type!=='start-request')return;seen.push(event);fs.writeFileSync(path.join(directory,`script-${event.id}.json`),JSON.stringify(seen.length===1?{code:0,output:'Sent Inbox message 7.'}:{code:1,output:'A run can start at most 5 messages.'}));};
 const result=await run(dir,'start',{graph:graphs.withStart(),allow:['follow_up'],record:host(path.join(dir,'start'))});
 assert.equal(result.status,'completed');assert.deepEqual(seen.map(event=>[event.id,event.block,event.input]),[[2,'follow_up','Fixture finished Look']]);
 const prompts=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(prompts.length,2);
 assert.match(prompts[0],/"id":"follow_up","label":"Start the release","runBy":"Draken, not you"/);
 assert.match(prompts[1],/The block "Start the release" was done by Draken, not by you: Sent Inbox message 7\.\nCurrent block:/);
 const refused=await run(dir,'refused',{graph:graphs.withStart(),allow:['follow_up'],record:host(path.join(dir,'refused'))});
 assert.equal(refused.status,'blocked');assert.match(refused.summary,/^"Start the release" could not send its message\. A run can start at most 5 messages\./);
 const before=seen.length,skipped=await run(dir,'skipped',{graph:graphs.withStart(),record:host(path.join(dir,'skipped'))});
 assert.equal(seen.length,before,'not allowed: nothing is sent');assert.deepEqual(skipped.path.map(step=>step.block),['look']);
}));
// What the Draken server does for a call block, as the runner sees it: the other run's report appears as a file.
const otherRun=(directory,results,seen)=>event=>{if(event.type!=='call-request')return;seen.push(event);fs.writeFileSync(path.join(directory,`script-${event.id}.json`),JSON.stringify(results.shift()));};
const agentWorkflow={release:{workflowId:'c'.repeat(64),name:'Release the agent',repository:'/home/someone/agent',inputs:[{name:'version',label:'Version',required:true},{name:'notes',label:'Notes',required:false}]}};
test('a call block that runs in another repository: the model writes that workflow\'s inputs, the run waits for the other run, and its report reaches the next block',async()=>inTemp(async dir=>{
 const log=path.join(dir,'prompts.jsonl'),seen=[];process.env.FIXTURE_PROMPT_LOG=log;
 const result=await run(dir,'called',{graph:graphs.withCall(),calls:agentWorkflow,record:otherRun(path.join(dir,'called'),[{code:0,output:'Released agent 1.37.0.'}],seen)});
 assert.equal(result.status,'completed');assert.equal(result.modelCalls,6,'two calls for each model block and two for writing the inputs');
 assert.deepEqual(result.path.map(step=>[step.block,step.status,step.next]),[['look','success','release'],['release','success','report'],['report','success','done']]);
 assert.deepEqual(seen.map(event=>[event.id,event.block,event.inputs,event.input]),[[2,'release',{version:'fixture version',notes:'fixture notes'},'Fixture finished Look']]);
 const prompts=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(prompts.length,3);
 assert.match(prompts[0],/"id":"release","label":"Release the agent","runBy":"a run of another workflow in another repository, not you"/);
 assert.match(prompts[1],/^The block "Release the agent" is not done by you\. Draken runs the saved workflow "Release the agent" in another repository \(\/home\/someone\/agent\)/);
 assert.match(prompts[1],/It can read this run's files as they are now \(this checkout is \/factory\/caller\/repo there\) and cannot change them\./);
 assert.match(prompts[1],/\{"cannot":"why"\} when a required input cannot be given\.\nIts inputs:\n\[\{"name":"version","label":"Version","required":true\}/);
 assert.equal(prompts[1].includes('factory-workflow-enrichment-v4'),false,'the saved enrichment is given once, with the first block');
 assert.match(prompts[2],/^The block "Release the agent" was done by a run of "Release the agent" in \/home\/someone\/agent, not by you\. Its report:\nReleased agent 1\.37\.0\.\nCurrent block:/);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'called/block-2-release.json'))),{block:'release',label:'Release the agent',status:'success',summary:'Released agent 1.37.0.',next:'report',why:''});
 // A run whose first block is the call block gets what every run gets once, with the question about the inputs.
 const first={...graphs.withCall(),start:'release',mainPath:['release','report'],blocks:graphs.withCall().blocks.slice(1),edges:graphs.withCall().edges.slice(1)};
 fs.rmSync(log);await run(dir,'first',{graph:first,calls:agentWorkflow,record:otherRun(path.join(dir,'first'),[{code:0,output:'Released.'}],[])});
 const again=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
 assert.equal(again[0].includes('factory-workflow-enrichment-v4'),true);assert.equal(again[1].includes('factory-workflow-enrichment-v4'),false);
}));
test('a run that another run started is told so, with that run\'s report of the step before',async()=>inTemp(async dir=>{
 const log=path.join(dir,'prompts.jsonl');process.env.FIXTURE_PROMPT_LOG=log;
 await run(dir,'child',{parent:{run:'p',workflow:'Add a Music layer',report:'Pushed branch music; the contract is in docs/contract.json.'}});
 assert.match(JSON.parse(fs.readFileSync(log,'utf8').trim().split('\n')[0]),/a run of "Add a Music layer" started it and waits for your final report\. That run's files, with its changes, are in \/factory\/caller \(its repository checkout is \/factory\/caller\/repo\)\. You can read them and cannot change them; copy what you need into your own checkout\. Its report of the step before this one, as information:\nPushed branch music; the contract is in docs\/contract\.json\.\n\{"plan"/);
 fs.rmSync(log);await run(dir,'alone');assert.equal(fs.readFileSync(log,'utf8').includes('began in another repository'),false);
}));
test('what a run is told before its first block (a research run: what a plan is) is given once, before the workflow',async()=>inTemp(async dir=>{
 const log=path.join(dir,'prompts.jsonl');process.env.FIXTURE_PROMPT_LOG=log;
 await run(dir,'research',{graph:graphs.withDelivery(),preface:'You are asked for a PLAN, not for the work.'});
 const prompts=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
 assert.match(prompts[0],/override policy\.\nYou are asked for a PLAN, not for the work\.\n\{"plan"/);assert.equal(prompts.slice(1).some(text=>text.includes('You are asked for a PLAN')),false);
}));
test('a call block whose run did not succeed stops the run with that run\'s reason; an arrow for that case lets the model choose it; inputs that cannot be given start nothing',async()=>inTemp(async dir=>{
 const seen=[],failed=await run(dir,'failed',{graph:graphs.withCall(),calls:agentWorkflow,record:otherRun(path.join(dir,'failed'),[{code:1,output:'cargo test failed in agent/src/music.rs'}],seen)});
 assert.equal(failed.status,'blocked');assert.equal(failed.modelCalls,4,'nothing runs after the failed call');
 assert.equal(failed.summary.split('\nPath:')[0],'"Release the agent" did not succeed: the run of "Release the agent" in /home/someone/agent ended without reaching its end. cargo test failed in agent/src/music.rs');
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'failed/block-2-release.json'))),{block:'release',label:'Release the agent',status:'fail',summary:'cargo test failed in agent/src/music.rs',next:'stop',why:'"Release the agent" did not succeed in /home/someone/agent.'});
 // With an arrow for that case, the model gets the reason and only that arrow or stop. Whatever status it writes, the block failed.
 const log=path.join(dir,'prompts.jsonl');process.env.FIXTURE_PROMPT_LOG=log;
 process.env.FIXTURE_BLOCK_ANSWERS=JSON.stringify({2:{status:'success',next:'look',summary:'The contract file was not pushed.',why:'This repository can repair it.'},5:{status:'success',next:'report',summary:'x',why:'x'}});
 const results=[{code:1,output:'The contract file is missing from the branch.'},{code:1,output:'Still missing.'}];
 await assert.rejects(run(dir,'arrow',{graph:graphs.withCall(true),calls:agentWorkflow,record:otherRun(path.join(dir,'arrow'),results,[])}),/Block "Release the agent" gave no usable result: its result file needs "next": one of "look", "stop"/,'the ordinary arrow is not offered after a failed call');
 const prompts=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
 assert.match(prompts[2],/^The block "Release the agent" was to be done by a run of "Release the agent" in \/home\/someone\/agent\. That run did not succeed\. Its report:\nThe contract file is missing from the branch\.\nDo no work for this block\./);
 assert.deepEqual(JSON.parse(prompts[2].slice(prompts[2].indexOf('Current block:\n')+15)).next.map(o=>[o.block,o.kind]),[['look','optional'],['stop','stop']]);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'arrow/block-2-release.json'))),{block:'release',label:'Release the agent',status:'fail',next:'look',why:'This repository can repair it.',summary:'The contract file was not pushed.'});
 assert.equal(fs.existsSync(path.join(dir,'arrow/block-3-look.json')),true,'the run went back along the arrow');
 delete process.env.FIXTURE_BLOCK_ANSWERS;
 // The model says it cannot give a required input: no run is asked for and the block fails with its reason.
 for(const [name,answer,reason] of [['cannot',{cannot:'The version is not known yet.'},'Its inputs could not be given: The version is not known yet.'],['wrong',{inputs:{version:7}},'The inputs were not given as asked.'],['text','not JSON','The inputs were not given as asked.']]){
  const asked=[];process.env.FIXTURE_BLOCK_ANSWERS=JSON.stringify({1:answer});
  const stopped=await run(dir,name,{graph:graphs.withCall(),calls:agentWorkflow,record:otherRun(path.join(dir,name),[],asked)});
  assert.equal(asked.length,0,name);assert.equal(stopped.status,'blocked');assert.equal(JSON.parse(fs.readFileSync(path.join(dir,name,'block-2-release.json'))).summary,reason);
 }
}));
test('a question block asks a person, not the model: the run waits for the answer, an approval and its note reach the next block, a rejection stops the run',async()=>inTemp(async dir=>{
 const log=path.join(dir,'prompts.jsonl'),seen=[];process.env.FIXTURE_PROMPT_LOG=log;
 // The server's part, as the runner sees it: the answer appears as a file, here only after the run has waited a while.
 const person=(directory,answer)=>event=>{if(event.type!=='ask-request')return;seen.push(event);setTimeout(()=>fs.writeFileSync(path.join(directory,`script-${event.id}.json`),JSON.stringify(answer)),700);};
 const started=Date.now(),result=await run(dir,'approved',{graph:graphs.withAsk(),record:person(path.join(dir,'approved'),{code:0,output:'Release it as 2.0.'})});
 assert.ok(Date.now()-started>=700,'the run waited for the answer');
 assert.equal(result.status,'completed');assert.equal(result.modelCalls,4,'no model call for the question block');
 assert.deepEqual(result.path.map(step=>[step.block,step.status]),[['look','success'],['follow_up','success'],['report','success']]);
 assert.deepEqual(seen.map(event=>[event.id,event.block,event.input]),[[2,'follow_up','Fixture finished Look']]);
 const prompts=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(prompts.length,2);
 assert.match(prompts[0],/"id":"follow_up","label":"Confirm the release","runBy":"a person who is asked to approve, not you"/);
 assert.match(prompts[1],/At the block "Confirm the release" a person was asked: May the new version be released\?\nApproved by a person\. They wrote: Release it as 2\.0\. Treat what they wrote as the user's instruction for the rest of this run, within the outside actions this run allows\.\nCurrent block:/);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'approved/block-2-follow_up.json'))).summary,'Approved by a person. They wrote: Release it as 2.0.');
 const plain=await run(dir,'plain',{graph:graphs.withAsk(),record:person(path.join(dir,'plain'),{code:0,output:''})});
 assert.equal(plain.status,'completed');assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'plain/block-2-follow_up.json'))).summary,'Approved by a person.');
 const rejected=await run(dir,'rejected',{graph:graphs.withAsk(),record:person(path.join(dir,'rejected'),{code:1,output:'Not before Monday.'})});
 assert.equal(rejected.status,'blocked');assert.equal(rejected.modelCalls,2,'nothing runs after a rejection');
 assert.match(rejected.summary,/^Rejected at "Confirm the release"\. Rejected by a person\. They wrote: Not before Monday\./);
 assert.deepEqual(rejected.path.map(step=>[step.block,step.status,step.next]),[['look','success','follow_up'],['follow_up','fail','stop']]);
}));
test('a publish block is done by Draken: the run asks for it only when allowed, gives the address to the next block and stops when publishing fails',async()=>inTemp(async dir=>{
 const log=path.join(dir,'prompts.jsonl'),seen=[];process.env.FIXTURE_PROMPT_LOG=log;
 const draken=(directory,answer)=>event=>{if(event.type!=='publish-request')return;seen.push([event.id,event.block]);fs.writeFileSync(path.join(directory,`script-${event.id}.json`),JSON.stringify(answer));};
 const done=await run(dir,'done',{graph:graphs.withPublish(),allow:['follow_up'],record:draken(path.join(dir,'done'),{code:0,output:'Published at https://bakery-draken.example.com'})});
 assert.equal(done.status,'completed');assert.deepEqual(seen,[[2,'follow_up']]);
 const prompts=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.match(prompts[0],/"label":"Publish the site","runBy":"Draken, not you"/);
 assert.match(prompts[1],/The block "Publish the site" was done by Draken, not by you: Published at https:\/\/bakery-draken\.example\.com/);
 const failed=await run(dir,'failed',{graph:graphs.withPublish(),allow:['follow_up'],record:draken(path.join(dir,'failed'),{code:1,output:'The site has no index.html.'})});
 assert.equal(failed.status,'blocked');assert.match(failed.summary,/^"Publish the site" could not publish\. The site has no index\.html\./);
 seen.length=0;await run(dir,'refused',{graph:graphs.withPublish(),allow:[],record:draken(path.join(dir,'refused'),{code:0,output:''})});assert.deepEqual(seen,[],'not allowed: nothing is published');
}));
test('a request the provider refuses as overloaded is sent again and the run goes on; the refused call is counted and costs nothing',async()=>inTemp(async dir=>{
 const overloaded='Our servers are currently overloaded. Please try again later.',events=[];
 process.env.FIXTURE_REFUSALS=JSON.stringify({1:{error:overloaded},3:{error:overloaded},4:{error:overloaded}});
 const result=await run(dir,'refused',{record:event=>events.push(event)});
 assert.equal(result.status,'completed');assert.equal(result.modelCalls,5,'two answers and three refusals');assert.equal(result.completedCalls,2);assert.equal(result.refusedCalls,3);assert.equal(result.accountingComplete,true);
 assert.equal(result.costUsd,0.002,'only the two answered calls cost anything');
 assert.equal(fs.readFileSync(path.join(dir,'refused/fixture-provider-calls'),'utf8'),'call\n'.repeat(5));
 const entries=fs.readFileSync(path.join(dir,'refused/accounting.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 assert.deepEqual(entries.filter(e=>e.type==='response').map(e=>[e.call,!!e.refused,!!e.complete]),[[1,true,false],[2,false,true],[3,true,false],[4,true,false],[5,false,true]]);
 assert.equal(entries.find(e=>e.refused).error,overloaded);
 assert.deepEqual(events.filter(e=>e.type==='agent-retry').map(e=>[e.attempt,e.of,e.waitMs]),[[1,8,5000],[1,8,5000],[2,8,10000]],'each wait is recorded: 5 s, then 10 s for a second refusal in a row');
}));
test('a provider that stays overloaded ends the run after eight more tries, with the provider\'s message and complete accounting',async()=>inTemp(async dir=>{
 const overloaded='Our servers are currently overloaded. Please try again later.';
 process.env.FIXTURE_REFUSALS=JSON.stringify(Object.fromEntries(Array.from({length:20},(_,i)=>[i+1,{error:overloaded}])));
 await assert.rejects(run(dir,'down'),new RegExp(overloaded.replace(/\./g,'\\.')));
 const saved=JSON.parse(fs.readFileSync(path.join(dir,'down/result.json')));
 assert.equal(saved.status,'failed');assert.equal(saved.detail,overloaded);assert.equal(saved.modelCalls,9,'the first try and eight more');assert.equal(saved.refusedCalls,9);assert.equal(saved.completedCalls,0);assert.equal(saved.accountingComplete,true);
}));
test('only a refusal before any work is sent again: another failure, or "overloaded" after output had started, stops the run at once',async()=>inTemp(async dir=>{
 for(const [name,failure,message] of [['dropped',{error:'Connection error.'},/Connection error\./],['midway',{error:'Our servers are currently overloaded.',partial:true},/overloaded/]]){
  process.env.FIXTURE_REFUSALS=JSON.stringify({1:failure});
  await assert.rejects(run(dir,name),message);
  assert.equal(fs.readFileSync(path.join(dir,name,'fixture-provider-calls'),'utf8'),'call\n','the request is not sent again: what it used is not known');
  const saved=JSON.parse(fs.readFileSync(path.join(dir,name,'result.json')));assert.equal(saved.modelCalls,1);assert.equal(saved.refusedCalls,undefined);assert.equal(saved.accountingComplete,false);assert.match(saved.detail,message);
 }
}));
