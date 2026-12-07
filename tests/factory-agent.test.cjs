const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{pathToFileURL}=require('node:url');
const {sessionPlan}=require('../dist/factory-enrichment'),fixtureEnrichment=require('./fixtures/workflow-enrichment.cjs'),graphs=require('./fixtures/workflow-graph.cjs');
const {createTools,runAgent,resolveSkills}=require('../scripts/factory-workspace/agent.cjs');
const {target}=require('../scripts/factory-workspace/tool.cjs');
const workflow={id:'workflow',revision:'1',locationKey:'repo',purpose:'Fix a bug',appliesWhen:'Reproducible bug',method:['Reproduce','Edit','Test and repair'],limitations:[]};
test('whole-workflow plan retains every step without fabricating a one-step discovery',()=>{
 const plan=sessionPlan(workflow,'Fix the issue','repo',fixtureEnrichment(workflow),8);assert.deepEqual(plan.workflow.method,workflow.method);assert.equal(Object.hasOwn(plan.policy,'publication'),false);
 plan.workflow.method[0]='changed';assert.equal(workflow.method[0],'Reproduce');
 assert.throws(()=>sessionPlan(workflow,'Fix','other'),/scope/);assert.throws(()=>sessionPlan(workflow,'Fix','repo',fixtureEnrichment(workflow),0),/allowance/);
});
test('container file paths reject traversal, outside symlinks and dangling symlinks',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-path-')),root=path.join(dir,'repo');fs.mkdirSync(root);fs.writeFileSync(path.join(root,'a'),'source');
 try{assert.equal(target('a',false,root),path.join(root,'a'));assert.throws(()=>target('../secret',true,root),/stay/);fs.symlinkSync(dir,path.join(root,'outside'));assert.throws(()=>target('outside/private',true,root),/leaves/);
 fs.symlinkSync(path.join(dir,'missing'),path.join(root,'dangling'));assert.throws(()=>target('dangling',true,root));assert.equal(fs.existsSync(path.join(dir,'missing')),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('all four tools delegate operations, serialize mutations, and refuse revoked or cancelled work',async()=>{
 const sdk=await import(pathToFileURL(path.resolve('tests/fixtures/factory-agent-sdk.mjs'))),calls=[],controller=new AbortController();let allowed=true,active=0,maximum=0;
 const tools=createTools(sdk,async r=>{maximum=Math.max(maximum,++active);calls.push(r);await new Promise(r=>setTimeout(r,5));active--;return r.op==='read'?{base64:Buffer.from('old').toString('base64')}:{output:'guest output',code:1};},async()=>{if(!allowed)throw Error('Revoked');},controller.signal);
 await Promise.all(tools.filter(t=>t.name!=='bash').map(t=>t.execute('1',{path:'/workspace/repo/a',content:'new'},controller.signal)));
 assert.equal(maximum,1);assert.ok(calls.some(c=>c.op==='write'));const bash=tools.find(t=>t.name==='bash');const result=await bash.execute('2',{command:'pwd'},controller.signal);assert.equal(result.isError,true);assert.equal(calls.at(-1).command,'pwd');
 const count=calls.length;allowed=false;await assert.rejects(bash.execute('3',{command:'touch HOST'},controller.signal),/Revoked/);assert.equal(calls.length,count);controller.abort();await assert.rejects(bash.execute('4',{command:'pwd'},controller.signal));assert.equal(calls.length,count);
});
test('read passes screenshots to the model as images with one container read, and still refuses other binary files',async()=>{
 const sdk=await import(pathToFileURL(path.resolve('tests/fixtures/factory-agent-sdk.mjs'))),signal=new AbortController().signal,reads=[];
 const png=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13]),files={'shot.png':png,'notes.md':Buffer.from('text'),'data.bin':Buffer.from([1,0,2])};
 const read=createTools(sdk,async r=>{reads.push(r.path);return {base64:files[r.path].toString('base64')};},async()=>{},signal).find(t=>t.name==='read');
 assert.match(read.description,/images/);
 assert.deepEqual(await read.execute('1',{path:'shot.png'},signal),{image:'image/png',bytes:png});assert.deepEqual(reads,['shot.png']);
 assert.equal((await read.execute('2',{path:'notes.md'},signal)).toString(),'text');
 await assert.rejects(read.execute('3',{path:'data.bin'},signal),/Text files or images only/);
});
async function sdkFixture(fn){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-sdk-')),prior={...process.env};fs.mkdirSync(path.join(dir,'dist'));fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({type:'module',name:'@earendil-works/pi-coding-agent',version:'1.4.0'}));fs.copyFileSync('tests/fixtures/factory-agent-sdk.mjs',path.join(dir,'dist/index.js'));
 Object.assign(process.env,{DRAKEN_FACTORY_PI_SDK:path.join(dir,'dist/index.js'),DRAKEN_PI_FINAL_MODEL:'fixture/test',DRAKEN_FACTORY_AGENT_MODEL:'obsolete/ignored',DRAKEN_PI_BIN:'/not-called'});
 try{assert.equal(require('../scripts/factory-workspace/agent.cjs').sdkConfiguration().model,'fixture/test');await fn(dir);}finally{for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);fs.rmSync(dir,{recursive:true,force:true});}
}
test('provider requests are durably reserved before dispatch and stop at the invocation allowance',async()=>sdkFixture(async dir=>{
 const output=path.join(dir,'run'),controller=new AbortController();
 await assert.rejects(runAgent({directory:output,brief:{...sessionPlan(workflow,'Fix','repo',fixtureEnrichment(workflow),1),repository:dir,locationKey:'repo',commit:'base',graph:graphs.single(),allow:[]},invoke:async()=>{throw Error('Unexpected tool');},authorize:async()=>{},signal:controller.signal,record:()=>{},maxCalls:1}),/allowance/);
 assert.equal(fs.readFileSync(path.join(output,'fixture-provider-calls'),'utf8'),'call\n');const entries=fs.readFileSync(path.join(output,'accounting.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.deepEqual(entries.map(e=>e.type),['request','response']);assert.equal(entries[0].call,1);assert.equal(JSON.parse(fs.readFileSync(path.join(output,'result.json'))).modelCalls,1);
}));
test('one session accounts for all requests and source failure prevents subsequent provider work',async()=>sdkFixture(async dir=>{
 const common={brief:{...sessionPlan(workflow,'Fix','repo',fixtureEnrichment(workflow),2),repository:dir,locationKey:'repo',commit:'base',graph:graphs.single(),allow:[]},invoke:async()=>{},signal:new AbortController().signal,record:()=>{},maxCalls:2};
 const result=await runAgent({...common,directory:path.join(dir,'success'),authorize:async()=>{}});assert.equal(result.modelCalls,2);assert.equal(result.completedCalls,2);assert.equal(result.accountingComplete,true);assert.equal(result.sessionId,'fixture-session');const enriched=JSON.parse(fs.readFileSync(path.join(dir,'success/enrichment.json')));assert.deepEqual(enriched,common.brief.enrichment);assert.equal(enriched.guidance.steps.length,3);assert.ok(enriched.requirements.some(s=>s.includes('repair and retest')));
 const failed=path.join(dir,'revoked');await assert.rejects(runAgent({...common,directory:failed,authorize:async()=>{if(fs.existsSync(path.join(failed,'fixture-provider-calls')))throw Error('Source revoked');}}),/revoked/);assert.equal(fs.readFileSync(path.join(failed,'fixture-provider-calls'),'utf8'),'call\n');
}));
test('a run with no call limit completes normally',async()=>sdkFixture(async dir=>{
 const brief={...sessionPlan(workflow,'Fix','repo',fixtureEnrichment(workflow)),repository:dir,locationKey:'repo',commit:'base',graph:graphs.single(),allow:[]};assert.equal(brief.policy.maxCalls,null);
 const result=await runAgent({directory:path.join(dir,'unlimited'),brief,invoke:async()=>{},authorize:async()=>{},signal:new AbortController().signal,record:()=>{},maxCalls:null});
 assert.equal(result.modelCalls,2);assert.equal(result.accountingComplete,true);
}));
test('blocked endpoint remains blocked with confirmed usage',async()=>sdkFixture(async dir=>{
 const result=await runAgent({directory:path.join(dir,'blocked'),brief:{...sessionPlan(workflow,'fixture-blocked','repo',fixtureEnrichment(workflow),2),repository:dir,locationKey:'repo',commit:'base',graph:graphs.single(),allow:[]},invoke:async()=>{},authorize:async()=>{},signal:new AbortController().signal,record:()=>{},maxCalls:2});assert.equal(result.status,'blocked');assert.equal(result.accountingComplete,true);assert.match(result.summary,/credential/);
}));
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
 return runAgent({directory:path.join(dir,name),brief:{...sessionPlan(workflow,'Fix','repo',fixtureEnrichment(workflow)),repository:dir,locationKey:'repo',commit:'base',graph,allow},invoke:async()=>{},authorize:async()=>{},signal:new AbortController().signal,record:e=>events.push(e),maxCalls:null})
  .then(result=>({result,events,blocks:fs.readdirSync(path.join(dir,name)).filter(f=>f.startsWith('block-')).sort()}),error=>({error,events}));};
test('the host walks the graph one block per prompt in one session and offers outside actions only when allowed',async()=>sdkFixture(async dir=>{
 const held=await walk(dir,'held',graphs.withDelivery(),[]);
 assert.equal(held.result.status,'completed');assert.deepEqual(held.result.path.map(s=>s.block),['change']);assert.match(held.result.summary,/Path: Change and check > Done/);
 assert.deepEqual(held.events.filter(e=>e.phase==='block').map(e=>[e.type,e.name]),[['stage-started','Change and check'],['stage-result','Change and check']]);
 const allowed=await walk(dir,'allowed',graphs.withDelivery(),['publish']);
 assert.deepEqual(allowed.result.path.map(s=>s.block),['change','publish']);assert.equal(allowed.result.sessionId,'fixture-session');assert.deepEqual(allowed.blocks,['block-1-change.json','block-2-publish.json']);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'allowed','block-1-change.json'),'utf8')).next,'publish');
}));
test('a block answer outside the graph, an optional arrow without a reason, or a fourth return stops the run',async()=>sdkFixture(async dir=>{
 const outside=await walk(dir,'outside',graphs.withDelivery(),[],[{status:'success',next:'publish',summary:'Published anyway'}]);
 assert.match(outside.error.message,/did not end with a valid status/);assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'outside','result.json'),'utf8')).status,'failed');
 const reasonless=await walk(dir,'reasonless',graphs.withDelivery(),[],[{status:'fail',next:'change',summary:'Tests failed'}]);assert.match(reasonless.error.message,/valid status/);
 const loop=await walk(dir,'loop',graphs.withDelivery(),[],Array.from({length:4},()=>({status:'fail',next:'change',why:'Tests still fail',summary:'Retrying'})));
 assert.equal(loop.result.status,'blocked');assert.match(loop.result.summary,/more than 3 times/);assert.equal(loop.result.path.length,4);
 const notJson=await walk(dir,'text',graphs.single(),[],['Done, all good.']);assert.match(notJson.error.message,/valid status/);
 delete process.env.FIXTURE_BLOCK_ANSWERS;
}));
test('an outside-effect start block runs only when the run allows it',async()=>sdkFixture(async dir=>{
 const graph=graphs.single();graph.blocks[0].external=true;
 const held=await walk(dir,'held-start',graph,[]);
 assert.equal(held.result.status,'blocked');assert.match(held.result.summary,/"Do the work" is an outside action this run does not allow/);assert.deepEqual(held.result.path,[]);
 assert.equal(fs.existsSync(path.join(dir,'held-start','fixture-provider-calls')),false,'no prompt was sent');
 const allowed=await walk(dir,'allowed-start',graph,['work']);assert.equal(allowed.result.status,'completed');assert.deepEqual(allowed.result.path.map(s=>s.block),['work']);
}));
test('any block can stop the run as blocked with a reason, without an arrow for it',async()=>sdkFixture(async dir=>{
 const stopped=await walk(dir,'stopped',graphs.withDelivery(),['publish'],[{status:'fail',next:'stop',why:'The registry is down',summary:'Could not check the registry'}]);
 assert.equal(stopped.result.status,'blocked');assert.match(stopped.result.summary,/Stopped at "Change and check": The registry is down/);assert.deepEqual(stopped.result.path.map(s=>s.next),['stop']);
 const silent=await walk(dir,'silent',graphs.withDelivery(),['publish'],[{status:'fail',next:'stop',summary:'Gave up'}]);assert.match(silent.error.message,/valid status/,'stopping needs a reason');
 delete process.env.FIXTURE_BLOCK_ANSWERS;
}));
test('project skills are found in the repository first, others the way pi finds them; a missing skill stops the run before it starts',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'skills-'));fs.mkdirSync(path.join(dir,'untangle'));fs.writeFileSync(path.join(dir,'untangle','SKILL.md'),'---\nname: untangle\n---\nRefactor carefully.');fs.writeFileSync(path.join(dir,'note.md'),'One file.');
 const sdk={DefaultResourceLoader:class{constructor(o){this.o=o;}async reload(){}getSkills(){return {skills:[{name:'untangle',filePath:path.join(dir,'untangle','SKILL.md'),baseDir:path.join(dir,'untangle')},{name:'note',filePath:path.join(dir,'note.md'),baseDir:dir}]};}}};
 try{
  const found=await resolveSkills(['untangle','note'],'/repo',sdk);
  assert.deepEqual(found.get('untangle'),{filePath:path.join(dir,'untangle','SKILL.md'),source:path.join(dir,'untangle'),file:'SKILL.md'});
  assert.deepEqual(found.get('note'),{filePath:path.join(dir,'note.md'),source:path.join(dir,'note.md'),file:'note.md'},'a single-file skill is copied alone, not its whole folder');
  await assert.rejects(resolveSkills(['untangle','gone'],'/repo',sdk),/Skill "gone" used by this workflow is not available: install it for pi on this machine or add it to the repository's \.pi\/skills/);
  const repo=path.join(dir,'repo');fs.mkdirSync(path.join(repo,'.claude/skills/review'),{recursive:true});fs.writeFileSync(path.join(repo,'.claude/skills/review/SKILL.md'),'Review.');fs.mkdirSync(path.join(repo,'.agents/skills'),{recursive:true});fs.writeFileSync(path.join(repo,'.agents/skills/lint.md'),'Lint.');
  const project=await resolveSkills(['review','lint','untangle'],repo,sdk);
  assert.deepEqual(project.get('review'),{filePath:path.join(repo,'.claude/skills/review/SKILL.md'),source:path.join(repo,'.claude/skills/review'),file:'SKILL.md'},'a Claude Code project skill is found in the repository');
  assert.equal(project.get('lint').file,'lint.md');assert.equal(project.get('untangle').source,path.join(dir,'untangle'),'other skills come from pi');
  assert.equal((await resolveSkills(['review'],repo,{DefaultResourceLoader:class{constructor(){throw Error('pi loader not needed');}}})).size,1,'project skills need no pi lookup');
  assert.equal((await resolveSkills([],'/repo',sdk)).size,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('a block that uses a skill gets it in pi\'s format with container paths, once per session',async()=>sdkFixture(async dir=>{
 fs.mkdirSync(path.join(dir,'skill'));fs.writeFileSync(path.join(dir,'skill','SKILL.md'),'---\nname: untangle\n---\nRefactor carefully.\n');
 const graph=graphs.withDelivery();graph.blocks[0].skills=['untangle'];graph.edges=graph.edges.filter(e=>e.kind==='main');
 const log=path.join(dir,'prompts.jsonl');process.env.FIXTURE_PROMPT_LOG=log;delete process.env.FIXTURE_BLOCK_ANSWERS;
 try{
  const result=await runAgent({directory:path.join(dir,'run'),brief:{...sessionPlan(workflow,'Fix','repo',fixtureEnrichment(workflow)),repository:dir,locationKey:'repo',commit:'base',graph,allow:['publish']},invoke:async()=>{},authorize:async()=>{},signal:new AbortController().signal,record:()=>{},
   skills:new Map([['untangle',{filePath:path.join(dir,'skill','SKILL.md'),source:path.join(dir,'skill'),file:'SKILL.md'}]])});
  assert.equal(result.status,'completed');const prompts=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(prompts[0].includes('<skill name="untangle" location="/workspace/skills/untangle/SKILL.md">\nReferences are relative to /workspace/skills/untangle.\n\nRefactor carefully.\n</skill>'));
  assert.ok(!prompts[0].includes('name: untangle'),'frontmatter is left out');assert.ok(!prompts[1].includes('<skill'),'a block without the skill does not repeat it');
 }finally{delete process.env.FIXTURE_PROMPT_LOG;}
}));
