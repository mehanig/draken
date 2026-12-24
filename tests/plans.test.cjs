require('./fixtures/fake-memory.cjs');
const {test,beforeEach,afterEach}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),childProcess=require('node:child_process');
const {getDb,closeDb}=require('../dist/db/schema'),{HttpError}=require('../dist/errors');
const {saveRepository}=require('../dist/factory/repositories'),{saveWrittenWorkflow}=require('../dist/factory/written-workflow'),prepared=require('./fixtures/prepared-workflow.cjs');
const workspace=require('../dist/factory/workspace'),original={...workspace},service=require('../dist/memory/service'),search=service.searchPreparedHistory;
const inbox=require('../dist/inbox'),plans=require('../dist/plans'),store=require('../dist/plans/store');

const implement=`digraph workflow {
  graph [label="Implement a change"]
  start [shape=Mdiamond]
  done [shape=Msquare]
  work [label="Work", prompt="Make the change."]
  open_pr [label="Open a pull request", prompt="Open it.", draken_external=true]
  start -> work
  work -> open_pr
  open_pr -> done
}`;
const merge=`digraph workflow {
  graph [label="Merge and verify"]
  start [shape=Mdiamond]
  done [shape=Msquare]
  merge [label="Merge", prompt="Merge it.", draken_external=true]
  start -> merge
  merge -> done
}`;
let root,db,prior,control,repo,other,W,started,researched,stopListener,cancelled,server;
const write=()=>fs.writeFileSync(process.env.DRAKEN_FAKE_CONTROL,JSON.stringify(control));
const calls=task=>(fs.existsSync(process.env.DRAKEN_TEST_CALL_LOG)?fs.readFileSync(process.env.DRAKEN_TEST_CALL_LOG,'utf8').split('\n').filter(Boolean).map(JSON.parse):[]).filter(call=>!task||call.task===task);
const git=(folder,...args)=>childProcess.execFileSync('git',['-C',folder,'-c','user.name=Fixture','-c','user.email=fixture@localhost',...args],{encoding:'utf8'}).trim();
const folder=(name,files={})=>{const made=path.join(root,name);fs.mkdirSync(made);childProcess.execFileSync('git',['init','-q','-b','main',made]);for(const [file,text] of Object.entries(files))fs.writeFileSync(path.join(made,file),text);
 git(made,'add','-A');git(made,'commit','-q','--allow-empty','-m','first');return fs.realpathSync(made);};
beforeEach(async()=>{
 closeDb();prior={...process.env};root=fs.mkdtempSync(path.join(os.tmpdir(),'draken-plans-'));
 const fake=path.join(root,'pi');fs.copyFileSync(path.join(__dirname,'fixtures/fake-pi.cjs'),fake);fs.chmodSync(fake,0o700);
 Object.assign(process.env,{DRAKEN_DATA_DIR:path.join(root,'data'),DRAKEN_PI_SESSIONS_DIR:path.join(root,'sessions'),DRAKEN_PI_BIN:fake,DRAKEN_PI_SUMMARY_MODEL:'fixture/summary',DRAKEN_PI_FINAL_MODEL:'fixture/final',
  DRAKEN_FAKE_CONTROL:path.join(root,'control.json'),DRAKEN_TEST_CALL_LOG:path.join(root,'calls.jsonl'),DRAKEN_NO_AUTH:'false',DRAKEN_HOST:'127.0.0.1',DRAKEN_USERNAME:'admin',DRAKEN_PASSWORD:'plans-test-password',DRAKEN_JWT_SECRET:'plans-test-secret-0123456789abcdef'});
 db=getDb();control={};write();
 repo=folder('app',{'AGENTS.md':'Merging to main deploys the site.\n'});other=folder('agent');saveRepository({path:repo});saveRepository({path:other});
 W={implement:await prepared(saveWrittenWorkflow(implement,{},repo).id,[{name:'behaviour',label:'Behaviour',description:'What to build.',required:true}]),merge:await prepared(saveWrittenWorkflow(merge,{},repo).id),
  agent:await prepared(saveWrittenWorkflow(implement.replace('Implement a change','Change the agent'),{},other).id)};
 started=[];researched=[];cancelled=[];
 service.searchPreparedHistory=async()=>{throw Error('History is not prepared');};
 workspace.startWorkspace=async(body,_token,options)=>{const before=started.find(x=>x.body.requestId===body.requestId);if(before)return before.run;const run={id:body.requestId,workflowId:body.workflowId,ref:body.ref,status:'running',detail:''};started.push({body,run,options});return run;};
 workspace.readRun=async id=>{const found=started.find(x=>x.run.id===id)||researched.find(x=>x.run.id===id);if(!found)throw new HttpError(404,'Run not found.');return {...found.run,workflowName:'x',blocks:[],graph:null,allow:[],costUsd:found.run.costUsd??0.5,children:[]};};
 workspace.cancelWorkspace=id=>cancelled.push(id);workspace.onRunStopped=listener=>{stopListener=listener;return()=>{};};
 workspace.researchFolder=id=>path.join(root,'research',id);
 workspace.startResearchRun=async(input,onFinished)=>{const run={id:input.id,status:'running',detail:'',costUsd:0.8};researched.push({input,onFinished,run});return run;};
 await inbox.startInbox();plans.startPlans();
});
afterEach(async()=>{plans.stopPlans();inbox.stopInbox();if(server){server.closeAllConnections();await new Promise(r=>server.close(r));server=null;}Object.assign(workspace,original);service.searchPreparedHistory=search;closeDb();
 for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);fs.rmSync(root,{recursive:true,force:true});});
async function until(check,ms=5000){const end=Date.now()+ms;for(;;){const value=await check();if(value)return value;if(Date.now()>end)assert.fail('timed out');await new Promise(r=>setTimeout(r,10));}}
const item=(key,extra={})=>({key,title:`Do ${key}`,what:`Does ${key} because it is needed.`,decisions:[{choice:'This way',instead:'That way',reason:'It is simpler.'}],workflow:'W2',missing:'',inputs:{behaviour:`Build ${key}.`},allow:['open_pr'],
 dependsOn:[],startsFrom:'',doneWhen:`${key} works.`,evidence:[{ref:'src/a.ts:1',note:'Where it goes.'}],...extra});
// What a research run leaves: the plan as files in its folder, then its end.
const wrote=(entry,items,head={})=>{const dir=workspace.researchFolder(entry.run.id);fs.mkdirSync(path.join(dir,'items'),{recursive:true});
 fs.writeFileSync(path.join(dir,'plan.json'),JSON.stringify({understood:'Understood.',notInPlan:['Nothing else.'],unknown:[],items:items.map(i=>i.key),...head}));for(const i of items)fs.writeFileSync(path.join(dir,'items',`${i.key}.json`),JSON.stringify(i));};
const ended=(entry,fields={status:'completed',detail:'The plan is written.'})=>{Object.assign(entry.run,fields);entry.onFinished(entry.run);};
// A plan with these items, as the research proposed it.
async function proposed(items,request='Add music layers.'){const {id}=await plans.requestPlan(request,repo,'admin');const entry=researched.at(-1);wrote(entry,items);ended(entry);return id;}
const states=async id=>(await plans.readPlan(id)).items.map(i=>[i.key,i.state]);
const message=id=>db.prepare('SELECT * FROM inbox_messages WHERE id=?').get(id);
// The smallest files that start as these picture kinds start.
const PNG=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.from('png body')]),JPEG=Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe0]),Buffer.from('jpeg body')]),WEBP=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WEBPVP8 ')]);
const pictures=(entry,files)=>{const dir=path.join(workspace.researchFolder(entry.run.id),'images');fs.mkdirSync(dir,{recursive:true});for(const [name,bytes] of Object.entries(files))fs.writeFileSync(path.join(dir,name),bytes);};
// The run of an item's message ends as in Draken: its record shows the result, then run-end listeners are called.
const finish=(entry,fields)=>{Object.assign(entry.run,fields);stopListener();};

test('asking for a plan starts research with Draken\'s instruction, the repository\'s AGENTS.md, the saved workflows and the plan check; what it writes becomes the plan',async()=>{
 const {id}=await plans.requestPlan('Add music layers.',repo,'admin');
 let plan=await plans.readPlan(id);assert.deepEqual([plan.state,plan.items.length,plan.repositoryName,plan.request],['researching',0,'app','Add music layers.']);
 assert.equal(researched.length,1);const {input}=researched[0];
 assert.deepEqual([input.plan,input.repository,input.ref],[id,repo,'main']);
 assert.match(input.preface,/^You are asked for a PLAN, not for the work\./);assert.match(input.preface,/a person can read one item in a minute or two/);
 assert.match(input.preface,/Starting from an earlier item's branch works with EVERY saved workflow/);assert.match(input.preface,/do not deliver an unfinished feature piece by piece/);assert.match(input.preface,/plan ONE delivery item at the end/);
 // The plan's words are for a person: who reads which field, and Draken's own rule for plain words.
 assert.match(input.preface,/A plan has TWO READERS, and each field is written for one of them\./);assert.match(input.preface,/The PERSON who approves reads: title, what, decisions, doneWhen, the captions of pictures, and the plan's understood, notInPlan and unknown\./);
 assert.match(input.preface,/The RUN that does the item reads: inputs\. Put there everything exact and technical/);assert.match(input.preface,/doneWhen: one or two sentences: what the person would see when it worked\./);
 assert.match(input.preface,/How to write: Use simple, direct English unless the user requests another language\. Avoid corporate buzzwords, sales language and vague technical jargon\./);assert.match(input.preface,/The repository's rules about writing apply to these texts too\./);
 assert.match(input.preface,/Make items SMALL, along the lines the code already has\./);assert.match(input.preface,/Do NOT split below what the code separates\./);
 assert.match(input.preface,/two pages that show the same component\), that is ONE item/);assert.match(input.preface,/Never plan a switch, a flag, a restriction or temporary code whose only purpose is to make an item smaller/);
 assert.match(input.preface,/do not make an item large because one run could do it all, and do not make it small by cutting one change in two\./);
 assert.match(input.preface,/The repository's rules \(AGENTS\.md\):\n<agents_md>\nMerging to main deploys the site\.\n<\/agents_md>/);assert.match(input.preface,/<request>\nAdd music layers\.\n<\/request>$/);
 assert.deepEqual(Object.keys(input.given).sort(),['check-plan.cjs','check.js','history-refs.json','history.json','kept-images.json','started.json','workflows.json']);
 assert.deepEqual(JSON.parse(input.given['workflows.json']).map(w=>[w.ref,w.repository,w.purpose,w.inputs.map(i=>i.name),w.outside.map(o=>o.id)]),
  [['W1','agent','Change the agent',[],['open_pr']],['W2','app','Implement a change',['behaviour'],['open_pr']],['W3','app','Merge and verify',[],['merge']]],'the workflows of every repository, by short names');
 assert.equal(input.given['workflows.json'].includes(W.implement),false,'the research does not see workflow IDs');
 // The history search failed here: the research goes on and is told so.
 assert.match(JSON.parse(input.given['history.json']).note,/^The history search failed \(History is not prepared\)/);assert.deepEqual(JSON.parse(input.given['history-refs.json']),[]);
 // The check the run uses inside its container is the check Draken uses.
 const given=path.join(root,'given');fs.mkdirSync(given);for(const [name,text] of Object.entries(input.given))fs.writeFileSync(path.join(given,name),text);
 assert.equal(input.given['check.js'],fs.readFileSync(path.join(__dirname,'../dist/plans/check.js'),'utf8'));assert.match(input.given['check-plan.cjs'],/require\('\.\/check\.js'\)/);
 // The run ends: its plan is checked and saved, with workflows named by their IDs.
 wrote(researched[0],[item('layer'),item('button',{dependsOn:['layer'],startsFrom:'layer'}),item('agent',{workflow:'W1',inputs:{},dependsOn:['layer']}),item('docs',{workflow:'',missing:'A workflow that publishes the documentation.',inputs:{},allow:[]})]);
 ended(researched[0]);plan=await plans.readPlan(id);
 assert.deepEqual([plan.state,plan.understood,plan.notInPlan,plan.agentsFile,plan.problem,plan.itemCount,plan.doneCount],['review','Understood.',['Nothing else.'],true,null,4,0]);
 assert.deepEqual(plan.items.map(i=>[i.key,i.state,i.workflow,i.workflowName,i.repositoryName]),[['layer','proposed',W.implement,'Implement a change','app'],['button','proposed',W.implement,'Implement a change','app'],
  ['agent','proposed',W.agent,'Change the agent','agent'],['docs','no_workflow','','','app']]);
 assert.deepEqual(plan.items[0].outside,[{id:'open_pr',label:'Open a pull request',allowed:true}]);assert.deepEqual(plan.items[0].inputFields,[{name:'behaviour',label:'Behaviour',required:true}]);
 assert.deepEqual(plan.work.map(w=>[w.kind,w.runId,w.note,w.costUsd]),[['search',null,'The history search failed: History is not prepared',0.0031],['research',researched[0].run.id,null,0.8]]);assert.equal(plan.totalUsd,0.8031);
 assert.equal(started.length,0,'nothing runs before approval');assert.equal(db.prepare('SELECT COUNT(*) n FROM inbox_messages').get().n,0);
 assert.deepEqual(plans.listPlans().map(p=>[p.id,p.state,p.itemCount]),[[id,'review',4]]);
});
test('research that ends without a usable plan says why; it can be started again; a restart is said; a repository must be chosen',async()=>{
 const {id}=await plans.requestPlan('Add music layers.',repo,'admin');
 wrote(researched[0],[item('layer',{workflow:'W9'}),item('button',{dependsOn:['zz']})]);ended(researched[0]);
 let plan=await plans.readPlan(id);assert.equal(plan.state,'failed');
 assert.equal(plan.problem,'The research run wrote a plan that cannot be used: item layer: workflow W9 is not one of the saved workflows that were given; item button: depends on zz, which is not an earlier item');
 await plans.resumePlan(id);assert.equal(researched.length,2);assert.equal((await plans.readPlan(id)).state,'researching');
 ended(researched[1],{status:'blocked',detail:'Could not read the code.'});plan=await plans.readPlan(id);
 assert.deepEqual([plan.state,plan.problem],['failed','The research run ended as blocked. Could not read the code.']);
 await plans.resumePlan(id);ended(researched[2]);assert.equal((await plans.readPlan(id)).problem,'The research run wrote a plan that cannot be used: plan.json is missing');
 // Cut off by a restart while researching.
 await plans.resumePlan(id);await assert.rejects(plans.resumePlan(id),/Research for this plan is going/);
 db.prepare("UPDATE plans SET status='researching' WHERE id=?").run(id);require('../dist/plans/research').researchCutOff(id);assert.equal((await plans.readPlan(id)).state,'researching','research that is going is not called cut off');
 await assert.rejects(plans.requestPlan('x',undefined,'admin'),e=>e.status===400&&e.message==='Choose the repository the plan is for.');
 await assert.rejects(plans.requestPlan('x',path.join(root,'elsewhere'),'admin'),/Choose the repository/);await assert.rejects(plans.readPlan(99),e=>e.status===404);
});
test('an approved item becomes an Inbox message with its workflow, inputs and allowed actions decided; items run one at a time, in order',async()=>{
 const id=await proposed([item('layer'),item('button'),item('merge',{workflow:'W3',inputs:{},allow:['merge']})]);
 assert.throws(()=>plans.approve(id,'nope'),e=>e.status===404);
 plans.approve(id,'button');await new Promise(r=>setTimeout(r,60));assert.equal(started.length,0,'the first item in order is not approved yet, so nothing starts');
 assert.deepEqual(await states(id),[['layer','proposed'],['button','approved'],['merge','proposed']]);
 plans.approve(id,'layer');await until(()=>started.length===1);assert.throws(()=>plans.approve(id,'layer'),e=>e.status===409&&/has started/.test(e.message));
 assert.deepEqual(started[0].body,{requestId:started[0].body.requestId,workflowId:W.implement,ref:'main',inputs:{behaviour:'Build layer.'},allow:['open_pr']});
 assert.equal(calls('select_workflow_run').length,0,'no workflow is chosen again');
 const plan=await plans.readPlan(id),first=message(plan.items[0].messageId);
 assert.deepEqual([first.connector,first.sender,first.title,first.request,first.repository,first.status,first.workflow_name],['plan','admin','Do layer','Does layer because it is needed.\n\nDone when: layer works.',repo,'running','Implement a change']);
 const thread=await inbox.readThread(first.id);assert.deepEqual(thread.plan,{id,key:'layer'});assert.deepEqual(thread.connector,{id:'plan',name:'Plan'});
 assert.deepEqual(thread.events.map(e=>[e.kind,e.text]),[['selected',`Approved in plan ${id}: "Implement a change" in app on main.`],['started',`Started run ${started[0].run.id.slice(0,8)}.`]]);
 assert.deepEqual(await states(id),[['layer','running'],['button','approved'],['merge','proposed']]);assert.equal(plan.state,'running');
 // The first item ends: the second starts. It depends on nothing, so no model is asked.
 finish(started[0],{status:'completed',detail:'Opened PR 7 on branch feat/layer.'});await until(()=>started.length===2);
 assert.equal(started[1].body.inputs.behaviour,'Build button.');assert.equal(calls('check_plan_item').length,0);
 assert.deepEqual(await states(id),[['layer','done'],['button','running'],['merge','proposed']]);
 // The third is not approved: the plan waits for the person, then goes on at once.
 finish(started[1],{status:'completed',detail:'Done.'});await until(async()=>(await states(id))[1][1]==='done');await new Promise(r=>setTimeout(r,60));
 assert.equal(started.length,2);assert.equal((await plans.readPlan(id)).state,'review');
 plans.approveAll(id);await until(()=>started.length===3);assert.deepEqual([started[2].body.workflowId,started[2].body.allow],[W.merge,['merge']]);
 finish(started[2],{status:'completed',detail:'Merged.'});await until(async()=>(await plans.readPlan(id)).state==='done');
 const done=await plans.readPlan(id);assert.deepEqual([done.doneCount,done.itemCount],[3,3]);assert.deepEqual(done.items.map(i=>i.costUsd),[0.5,0.5,0.5]);assert.equal(Math.round(done.totalUsd*10000),Math.round((0.0031+0.8+1.5)*10000),'the search, the research and every item\'s runs');
});
test('before an item that follows finished work starts, it is checked against that work: it holds, or it is proposed again changed, and waits',async()=>{
 const holds={holds:true,branch:'feat/layer'};
 const changed={holds:false,changed:'The layer was built without a settings panel, so the button also needs one.',item:{...item('button',{dependsOn:['layer'],startsFrom:'layer'}),workflow:W.implement,inputs:{behaviour:'Build button and its panel.'}}};
 // The stand-in model answers the first, second, ... check with these (its list starts at 1).
 control.taskOutputs={check_plan_item:[null,changed,holds,'not JSON',{holds:true,branch:''},{holds:false,changed:'x',item:{key:'other'}}]};write();
 git(repo,'branch','feat/layer');
 const id=await proposed([item('layer'),item('button',{dependsOn:['layer'],startsFrom:'layer'}),item('third',{dependsOn:['button']}),item('fourth',{dependsOn:['third']}),item('fifth',{dependsOn:['fourth']})]);
 plans.approveAll(id);await until(()=>started.length===1);
 finish(started[0],{status:'completed',detail:'Opened PR 7 on branch feat/layer. No settings panel yet.'});
 await until(async()=>(await plans.readPlan(id)).items[1].change);
 const asked=calls('check_plan_item');assert.equal(asked.length,1);assert.equal(started.length,1,'the changed item waits for approval');
 let plan=await plans.readPlan(id);
 assert.deepEqual([plan.items[1].state,plan.items[1].change,plan.items[1].inputs],['proposed','The layer was built without a settings panel, so the button also needs one.',{behaviour:'Build button and its panel.'}]);
 assert.deepEqual(plan.work.at(-1).kind,'check');assert.equal(plan.work.at(-1).itemKey,'button');assert.equal(plan.state,'review');
 // Approved again: checked again (the work it follows is the same), holds, and starts from the branch the first item pushed.
 plans.approve(id,'button');await until(()=>started.length===2);
 assert.deepEqual([started[1].body.ref,started[1].body.inputs],['feat/layer',{behaviour:'Build button and its panel.'}]);assert.equal((await plans.readPlan(id)).items[1].change,null);
 // An answer that cannot be used asks the person; the item is shown as it was.
 finish(started[1],{status:'completed',detail:'Done.'});await until(async()=>(await plans.readPlan(id)).items[2].change);
 plan=await plans.readPlan(id);assert.match(plan.items[2].change,/^Draken could not check this item against the finished work/);assert.equal(plan.items[2].state,'proposed');assert.deepEqual(plan.items[2].inputs,{behaviour:'Build third.'});
 plans.approve(id,'third');await until(()=>started.length===3);assert.equal(started[2].body.ref,'main','an item that starts from the default branch needs no branch');
 // A changed item that cannot be used (another key) is not taken; the reason is still shown.
 finish(started[2],{status:'completed',detail:'Done.'});await until(async()=>(await plans.readPlan(id)).items[3].change);
 plan=await plans.readPlan(id);assert.match(plan.items[3].change,/^x \(Draken could not use the changed item it wrote, so the item is shown as it was\./);assert.equal(plan.items[3].key,'fourth');assert.deepEqual(plan.items[3].inputs,{behaviour:'Build fourth.'});
 assert.equal(started.length,3);
});
test('the check that a starting item holds is given the item, its workflow and the reports of what it follows',async()=>{
 control.taskOutputs={check_plan_item:[null,{holds:true,branch:''}]};write();
 const id=await proposed([item('layer'),item('other'),item('button',{dependsOn:['layer']})]);plans.approveAll(id);await until(()=>started.length===1);
 finish(started[0],{status:'completed',detail:'Layer report.'});await until(()=>started.length===2);finish(started[1],{status:'completed',detail:'Other report.'});await until(()=>started.length===3);
 const [asked]=calls('check_plan_item');assert.equal(asked.model,'fixture/final');
 // Only the work the item depends on is given, not every finished item.
 assert.deepEqual(asked.finished,[{key:'layer',title:'Do layer',done_when:'layer works.',report:'Layer report.'}]);
 assert.deepEqual([asked.needs_branch,asked.starts_from,asked.item.key,asked.item.workflow,asked.workflow.purpose,asked.workflow.inputs.map(i=>i.name),asked.workflow.outside.map(o=>o.id)],[false,'','button',W.implement,'Implement a change',['behaviour'],['open_pr']]);
});
test('a blocked item stops the plan there; it can be removed, or revised by a note, and the plan goes on',async()=>{
 const id=await proposed([item('layer'),item('button'),item('third')]);plans.approveAll(id);await until(()=>started.length===1);
 finish(started[0],{status:'blocked',detail:'Needs a decision.'});await until(async()=>(await states(id))[0][1]==='blocked');await new Promise(r=>setTimeout(r,60));
 assert.equal(started.length,1,'later items wait');assert.equal((await plans.readPlan(id)).state,'review','a blocked item is the person\'s turn, also with approved items after it');
 assert.throws(()=>plans.removeItem(id,'nope'),e=>e.status===404);
 // Revised by a note: a new research run from the saved plan; the blocked item is taken back, approved items stay approved.
 const earlier=(await plans.readPlan(id)).items[0].messageId;
 await plans.reviseItem(id,'layer','Split the layer from its storage.');assert.equal(researched.length,2);const revision=researched[1].input;
 assert.match(revision.preface,/This is a REVISION\. The plan so far is in \/factory\/given\/current-plan\.json\. The person wrote this note about the item "layer":\n<note>\nSplit the layer from its storage\.\n<\/note>/);
 assert.deepEqual(JSON.parse(revision.given['current-plan.json']).items.map(i=>[i.key,i.workflow,i.started]),[['layer','W2',false],['button','W2',false],['third','W2',false]]);
 assert.match(JSON.parse(revision.given['history.json']).note,/^This is a revision\. The history was searched for the first research/);assert.equal(calls('plan_evidence').length,1,'the history is not searched again for a revision');
 await assert.rejects(plans.reviseItem(id,'button','x'),e=>e.status===409&&/Research for this plan is going/.test(e.message));
 wrote(researched[1],[item('layer',{what:'Only the layer.'}),item('storage',{dependsOn:['layer']}),item('button')]);ended(researched[1]);
 const plan=await plans.readPlan(id);
 assert.deepEqual(plan.items.map(i=>[i.key,i.state]),[['layer','proposed'],['storage','proposed'],['button','approved'],['third','removed']],'changed and new items wait; an unchanged one keeps its approval; one that is gone is removed');
 assert.equal(plan.items[0].what,'Only the layer.');assert.equal(plan.items[0].messageId,null);assert.equal(message(earlier).status,'blocked','its earlier thread stays in the Inbox');
 assert.deepEqual(plan.work.map(w=>[w.kind,w.itemKey,w.note]).slice(-1),[['research','layer','Split the layer from its storage.']]);
 // An item at work or done cannot be revised or removed.
 plans.approveAll(id);await until(()=>started.length===2);
 await assert.rejects(plans.reviseItem(id,'layer','x'),e=>e.status===409&&/at work, done or removed/.test(e.message));assert.throws(()=>plans.removeItem(id,'layer'),e=>e.status===409&&/at work or done/.test(e.message));
 // Blocked again and removed: the plan goes on with the next item.
 finish(started[1],{status:'failed',detail:'Broke.'});await until(async()=>(await states(id))[0][1]==='blocked');
 plans.removeItem(id,'layer');await until(()=>started.length===3);assert.equal(started[2].body.inputs.behaviour,'Build storage.');
 assert.throws(()=>plans.removeItem(id,'layer'),e=>e.status===409&&/already removed/.test(e.message));
});
test('an item whose work ended without success can be started again as it was approved: a new message, the same decided workflow and inputs, no model asked',async()=>{
 const id=await proposed([item('layer'),item('button')]);plans.approveAll(id);await until(()=>started.length===1);
 assert.throws(()=>plans.startAgain(id,'layer'),e=>e.status===409&&e.message==='Only an item whose work ended without success can be started again.');assert.throws(()=>plans.startAgain(id,'button'),e=>e.status===409);assert.throws(()=>plans.startAgain(id,'nope'),e=>e.status===404);
 finish(started[0],{status:'failed',detail:'The run broke.'});await until(async()=>(await states(id))[0][1]==='blocked');
 const earlier=(await plans.readPlan(id)).items[0].messageId,before=calls().length;
 plans.startAgain(id,'layer');await until(()=>started.length===2);
 assert.deepEqual(started[1].body,{requestId:started[1].body.requestId,workflowId:W.implement,ref:'main',inputs:{behaviour:'Build layer.'},allow:['open_pr']},'as approved');assert.notEqual(started[1].body.requestId,started[0].body.requestId);
 assert.equal(calls().length,before,'no workflow is chosen again and nothing is checked: nothing it depends on has changed');
 const plan=await plans.readPlan(id);assert.deepEqual([plan.items[0].state,plan.items[1].state,plan.state],['running','approved','running']);assert.notEqual(plan.items[0].messageId,earlier);
 assert.equal(message(earlier).status,'failed','the earlier thread stays as it ended');assert.equal((await inbox.readThread(earlier)).plan,null);
 // It ends well this time: the plan goes on.
 finish(started[1],{status:'completed',detail:'Done.'});await until(()=>started.length===3);assert.equal(started[2].body.inputs.behaviour,'Build button.');
});
test('a revision is not refused because a workflow changed after an item ran: started items are not checked against today\'s workflows',async()=>{
 const id=await proposed([item('layer'),item('button')]);plans.approve(id,'layer');await until(()=>started.length===1);finish(started[0],{status:'completed',detail:'Done.'});await until(async()=>(await states(id))[0][1]==='done');
 // The workflow is prepared again and its input has another name now.
 db.prepare("UPDATE workflow_enrichments SET output_json=replace(output_json,'\"behaviour\"','\"wanted\"') WHERE workflow_id=?").run(W.implement);
 await plans.reviseItem(id,'button','Make it round.');const {input}=researched[1];assert.deepEqual(JSON.parse(input.given['started.json']),['layer']);
 assert.match(input.given['check-plan.cjs'],/given\('started\.json'\)/);
 wrote(researched[1],[item('layer'),item('button',{inputs:{wanted:'A round button.'}})]);ended(researched[1]);
 const plan=await plans.readPlan(id);assert.equal(plan.problem,null);assert.deepEqual(plan.items.map(i=>[i.key,i.state,i.inputs]),[['layer','done',{behaviour:'Build layer.'}],['button','proposed',{wanted:'A round button.'}]]);
});
test('a revision leaves an item whose work started as it is, even when the research changed it',async()=>{
 const id=await proposed([item('layer'),item('button')]);plans.approve(id,'layer');await until(()=>started.length===1);
 await plans.reviseItem(id,'button','Make it bigger.');assert.equal(JSON.parse(researched[1].input.given['current-plan.json']).items[0].started,true);
 wrote(researched[1],[item('button',{what:'A bigger button.'}),item('layer',{what:'Changed by the research.'})]);ended(researched[1]);
 const plan=await plans.readPlan(id);assert.deepEqual(plan.items.map(i=>[i.key,i.state,i.what]),[['button','proposed','A bigger button.'],['layer','running','Does layer because it is needed.']]);
});
test('the person changes an item themselves; a change that makes the plan wrong is refused with its reason',async()=>{
 const id=await proposed([item('layer'),item('button',{dependsOn:['layer']}),item('merge',{workflow:'W3',inputs:{},allow:['merge'],dependsOn:['button']})]);
 await plans.editItem(id,'button',{title:'The button',what:'Adds the button.',inputs:{behaviour:'A round button.'},allow:[],startsFrom:'layer',doneWhen:'It is round.'});
 let plan=await plans.readPlan(id);assert.deepEqual([plan.items[1].title,plan.items[1].what,plan.items[1].inputs,plan.items[1].allow,plan.items[1].startsFrom,plan.items[1].doneWhen,plan.items[1].state],
  ['The button','Adds the button.',{behaviour:'A round button.'},[],'layer','It is round.','proposed']);
 const refused=(body,text)=>assert.rejects(plans.editItem(id,'button',body),e=>e.status===400&&e.message===text,text);
 await refused({allow:['merge']},'Item button: workflow '+W.implement+' has no outside action merge.');
 await refused({inputs:{}},'Item button: workflow '+W.implement+' needs a value for its input behaviour.');
 await refused({startsFrom:'merge'},'Item button: starts from merge, so it must also depend on it.');
 await refused({title:''},'Item button: title must be 1 to 120 characters.');
 await refused({workflow:W.merge},'Send any of: title, what, doneWhen, inputs, allow, startsFrom.');await refused({},'Send any of: title, what, doneWhen, inputs, allow, startsFrom.');
 // Moving keeps the order that the items depend on.
 await assert.rejects(plans.moveItem(id,'button','layer'),e=>e.status===400&&e.message==='Item button: depends on layer, which is not an earlier item.');
 await assert.rejects(plans.moveItem(id,'button','nope'),e=>e.status===404);
 await plans.editItem(id,'merge',{title:'Merge it'});await plans.moveItem(id,'layer',undefined).then(()=>assert.fail('moved'),e=>assert.match(e.message,/depends on layer/));
 const id2=await proposed([item('a'),item('b'),item('c')]);await plans.moveItem(id2,'c','a');assert.deepEqual((await states(id2)).map(s=>s[0]),['c','a','b']);
 await plans.moveItem(id2,'c',undefined);assert.deepEqual((await states(id2)).map(s=>s[0]),['a','b','c']);
 // An approved item that the person changes stays approved; one whose work started cannot be changed.
 plans.approve(id,'layer');await until(()=>started.length===1);await assert.rejects(plans.editItem(id,'layer',{title:'x'}),e=>e.status===409);await assert.rejects(plans.moveItem(id,'layer','merge'),e=>e.status===409);
 plans.approve(id,'button');await plans.editItem(id,'button',{doneWhen:'It is very round.'});assert.equal((await plans.readPlan(id)).items[1].state,'approved');
 // An item with no workflow cannot be approved; approve-all passes it by.
 const id3=await proposed([item('docs',{workflow:'',missing:'A docs workflow.',inputs:{},allow:[]}),item('layer')]);
 assert.throws(()=>plans.approve(id3,'docs'),e=>e.status===409&&/No saved workflow can do this item yet/.test(e.message));plans.approveAll(id3);
 assert.deepEqual(await states(id3),[['docs','no_workflow'],['layer','approved']]);
});
test('a stopped plan starts no further item and can go on again; stopping during research cancels it',async()=>{
 const id=await proposed([item('layer'),item('button')]);plans.approveAll(id);await until(()=>started.length===1);
 plans.stopPlan(id);assert.equal((await plans.readPlan(id)).state,'stopped');
 finish(started[0],{status:'completed',detail:'Done.'});await until(async()=>(await states(id))[0][1]==='done');await new Promise(r=>setTimeout(r,60));assert.equal(started.length,1);
 await plans.resumePlan(id);await until(()=>started.length===2);assert.equal((await plans.readPlan(id)).state,'running');
 const {id:second}=await plans.requestPlan('Another.',repo,'admin');plans.stopPlan(second);assert.deepEqual(cancelled,[researched.at(-1).run.id]);
 ended(researched.at(-1),{status:'cancelled',detail:'Cancelled.'});assert.deepEqual([(await plans.readPlan(second)).state,(await plans.readPlan(second)).problem],['stopped',null],'what the cancelled research reported does not undo the stop');
});
test('an item whose workflow is no longer ready is proposed again with the reason; plans go on after a restart',async()=>{
 const id=await proposed([item('layer'),item('button')]);
 require('../dist/factory/workflow-state').disableWorkflow(W.implement);plans.approve(id,'layer');
 await until(async()=>(await plans.readPlan(id)).items[0].change);const plan=await plans.readPlan(id);
 assert.deepEqual([plan.items[0].state,plan.items[0].change,plan.items[0].workflowName],['proposed','The saved workflow of this item is no longer ready or no longer exists. Choose again when it is ready, or remove the item.','Implement a change']);
 require('../dist/factory/workflow-state').enableWorkflow(W.implement);
 // Approved while the server was down, in effect: at startup every ready plan goes on.
 db.prepare("UPDATE plan_items SET status='approved',change=NULL WHERE plan_id=?").run(id);plans.stopPlans();plans.startPlans();await until(()=>started.length===1);
});
test('the Plans API: ask, read, approve, change, note, remove, move, stop',async()=>{
 server=require('../dist/server').createApp().listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const base=`http://127.0.0.1:${server.address().port}/api`;
 const {token}=await (await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'plans-test-password'})})).json();
 const api=async(url,body)=>{const r=await fetch(base+url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:body&&JSON.stringify(body)});return [r.status,r.status===204?null:await r.json()];};
 assert.equal((await fetch(base+'/plans')).status,401);
 for(const body of [{},{request:'  '},{request:'x',repository:7}])assert.equal((await api('/plans',body))[0],400);
 const [status,made]=await api('/plans',{request:'Add music layers.',repository:repo});assert.equal(status,201);const id=made.id;assert.equal(db.prepare('SELECT sender FROM plans WHERE id=?').get(id).sender,'admin');
 wrote(researched[0],[item('layer'),item('button'),item('third')]);ended(researched[0]);
 assert.deepEqual((await api('/plans'))[1].map(p=>[p.id,p.state]),[[id,'review']]);assert.equal((await api(`/plans/${id}`))[1].items.length,3);
 assert.equal((await api('/plans/0'))[0],400);assert.equal((await api('/plans/77'))[0],404);
 assert.equal((await api(`/plans/${id}/items/button/edit`,{title:'The button'}))[0],204);assert.deepEqual(await api(`/plans/${id}/items/button/edit`,{allow:['merge']}),[400,{error:`Item button: workflow ${W.implement} has no outside action merge.`}]);
 assert.equal((await api(`/plans/${id}/items/third/move`,{before:'layer'}))[0],204);assert.equal((await api(`/plans/${id}/items/third/move`,{before:7}))[0],400);
 assert.equal((await api(`/plans/${id}/items/third/remove`,{}))[0],204);assert.equal((await api(`/plans/${id}/items/third/remove`,{}))[0],409);
 assert.equal((await api(`/plans/${id}/items/button/note`,{text:''}))[0],400);assert.equal((await api(`/plans/${id}/items/button/note`,{text:'Rounder.'}))[0],204);assert.equal(researched.length,2);
 wrote(researched[1],[item('layer'),item('button',{title:'The button',what:'Rounder.',images:[{file:'round.png',caption:'Round.'}]})]);pictures(researched[1],{'round.png':PNG});ended(researched[1]);
 // A picture is read with the sign-in, as its own kind of file.
 const stored=(await api(`/plans/${id}`))[1].items[1].images[0].file,picture=await fetch(`${base}/plans/${id}/images/${stored}`,{headers:{Authorization:`Bearer ${token}`}});
 assert.deepEqual([picture.status,picture.headers.get('content-type')],[200,'image/png']);assert.deepEqual(Buffer.from(await picture.arrayBuffer()),PNG);
 assert.equal((await fetch(`${base}/plans/${id}/images/${stored}`)).status,401);assert.equal((await api(`/plans/${id}/images/nope.png`))[0],404);
 assert.equal((await api(`/plans/${id}/items/layer/approve`,{}))[0],204);await until(()=>started.length===1);
 assert.equal((await api(`/plans/${id}/items/layer/restart`,{}))[0],409,'its work is going');
 assert.equal((await api(`/plans/${id}/stop`,{}))[0],204);assert.equal((await api(`/plans/${id}`))[1].state,'stopped');
 assert.equal((await api(`/plans/${id}/resume`,{}))[0],204);assert.equal((await api(`/plans/${id}/approve`,{}))[0],204);
 assert.deepEqual((await api(`/plans/${id}`))[1].items.map(i=>[i.key,i.state]),[['layer','running'],['button','approved'],['third','removed']]);
});
test('research is told to draft what a user would see and to save pictures of it; the pictures are kept with the plan and shown with their item',async()=>{
 const {id}=await plans.requestPlan('Add a sign-in button.',repo,'admin'),{input}=researched[0];
 assert.match(input.preface,/PICTURES, for items that change what a user sees\./);assert.match(input.preface,/make a quick DRAFT of the change in your checkout: its appearance only/);
 assert.match(input.preface,/If the application cannot be built or run here, or the repository does not say how, do not spend long on it/);
 assert.match(input.preface,/Your checkout is a scratch copy\. You may edit it to make drafts and to try things; everything in it is thrown away when this run ends\. Do not commit, push or publish anything\./);
 assert.equal(input.preface.includes('Change nothing in the repository'),false);assert.deepEqual(JSON.parse(input.given['kept-images.json']),[]);
 assert.match(input.given['check-plan.cjs'],/readdirSync\('\/factory\/out\/plan\/images'\)/);assert.match(input.given['check-plan.cjs'],/given\('kept-images\.json'\)/);
 wrote(researched[0],[item('button',{images:[{file:'panel.png',caption:'The panel with the button.'},{file:'today.jpg',caption:'The panel today.'}]}),item('list',{images:[{file:'list.webp',caption:'The list.'}]}),item('plain')]);
 pictures(researched[0],{'panel.png':PNG,'today.jpg':JPEG,'list.webp':WEBP,'unused.png':PNG});ended(researched[0]);
 let plan=await plans.readPlan(id);assert.equal(plan.problem,null);
 const [button,list,plain]=plan.items;assert.deepEqual(button.images.map(i=>i.caption),['The panel with the button.','The panel today.']);assert.deepEqual(plain.images,[]);
 // Kept under names made from their content, in the plan's own folder; only pictures that an item names.
 assert.match(button.images[0].file,/^[a-f0-9]{32}\.png$/);assert.match(button.images[1].file,/^[a-f0-9]{32}\.jpg$/);assert.match(list.images[0].file,/^[a-f0-9]{32}\.webp$/);
 const folder=store.imageFolder(id);assert.deepEqual(fs.readdirSync(folder).sort(),[button.images[0].file,button.images[1].file,list.images[0].file].sort());
 assert.deepEqual(fs.readFileSync(plans.planImage(id,button.images[0].file)),PNG);assert.equal(plans.planImage(id,list.images[0].file),path.join(folder,list.images[0].file));
 for(const name of ['../draken.db','nope.png','a'.repeat(32)+'.png',button.images[0].file.replace('.png','.jpg')])assert.throws(()=>plans.planImage(id,name),e=>e.status===404&&e.message==='This plan has no such picture.',name);
 assert.throws(()=>plans.planImage(99,button.images[0].file),e=>e.status===404&&e.message==='Plan not found.');
 // A revision is told which pictures are kept. An item that keeps its pictures keeps its approval; a new picture is added; the kept files are not made again.
 plans.approve(id,'list');await plans.reviseItem(id,'button','Make the button round.');const revision=researched[1].input;
 assert.deepEqual(JSON.parse(revision.given['kept-images.json']).sort(),fs.readdirSync(folder).sort());assert.deepEqual(JSON.parse(revision.given['current-plan.json']).items[1].images,list.images);
 wrote(researched[1],[item('button',{what:'A round button.',images:[{file:'round.png',caption:'The round button.'},button.images[1]]}),{...item('list',{images:list.images}),doneWhen:'list works.'},item('plain')]);
 pictures(researched[1],{'round.png':Buffer.concat([PNG,Buffer.from('round')])});ended(researched[1]);plan=await plans.readPlan(id);
 assert.deepEqual(plan.items.map(i=>[i.key,i.state]),[['button','proposed'],['list','approved'],['plain','proposed']]);assert.equal(plan.items[0].images[1].file,button.images[1].file);
 assert.notEqual(plan.items[0].images[0].file,button.images[0].file);assert.deepEqual(fs.readFileSync(plans.planImage(id,plan.items[0].images[0].file)).subarray(-5).toString(),'round');
 assert.throws(()=>plans.planImage(id,button.images[0].file),e=>e.status===404,'a picture no item names any more is not served');
});
test('the run that builds an item is given the item\'s draft pictures and told that its result must look as finished as they do',async()=>{
 const {id}=await plans.requestPlan('Add a sign-in button.',repo,'admin');
 wrote(researched[0],[item('plain'),item('button',{images:[{file:'panel.png',caption:'The panel with the button.'},{file:'page.jpg',caption:'The page with the button.'}]})]);
 pictures(researched[0],{'panel.png':PNG,'page.jpg':JPEG});ended(researched[0]);assert.match(researched[0].input.preface,/the run that builds the item is given your pictures and is told that its result must look as finished as they do/);assert.match(researched[0].input.preface,/Do not write a condition into an item's inputs that its run cannot check, such as "require the person's acceptance of the earlier items"/);
 plans.approveAll(id);await until(()=>started.length===1);assert.deepEqual(started[0].options.given.files,{});assert.match(started[0].options.given.preface,/^This work is one item of a plan\. The person read this item and APPROVED it in the plan, and Draken started it only after the items it depends on had finished\./);assert.match(started[0].options.given.preface,/Where the inputs ask for the person's acceptance or approval, of this item or of the earlier items, that approval is it: do not look for other proof \(a pull-request review, a comment\), and do not stop to ask for it\.$/,'an item without pictures is told only that it was approved');
 finish(started[0],{status:'completed',detail:'Done.'});await until(()=>started.length===2);
 const stored=(await plans.readPlan(id)).items[1].images,{given}=started[1].options;
 assert.deepEqual(Object.keys(given.files),stored.map(i=>i.file));assert.deepEqual(fs.readFileSync(given.files[stored[0].file]),PNG);assert.deepEqual(fs.readFileSync(given.files[stored[1].file]),JPEG);
 assert.ok(given.preface.includes(`- /factory/given/${stored[0].file}: The panel with the button.\n- /factory/given/${stored[1].file}: The page with the button.`));
 assert.ok(given.preface.startsWith(started[0].options.given.preface+'\nThe person approved it from DRAFT PICTURES of how the result should look.'));
 assert.match(given.preface,/it must look as FINISHED as the draft does: its layout, its sections, its spacing and its text sizes/);
 assert.match(given.preface,/take screenshots of the same screens in your real result, look at them beside the drafts, and repair what looks worse than the draft\.$/);
 assert.equal(store.givenToRun(99999),undefined);
});
test('a plan that names a picture that is missing or is not an image is not saved, with the reason',async()=>{
 const {id}=await plans.requestPlan('Add a sign-in button.',repo,'admin');
 wrote(researched[0],[item('button',{images:[{file:'panel.png',caption:'x'},{file:'gone.png',caption:'y'},{file:'text.png',caption:'z'},{file:'short.png',caption:'s'}]})]);
 pictures(researched[0],{'panel.png':PNG,'text.png':Buffer.from('<html>not a picture</html>'),'short.png':Buffer.from('x')});ended(researched[0]);
 const plan=await plans.readPlan(id);assert.equal(plan.state,'failed');
 assert.equal(plan.problem,'The research run wrote a plan that cannot be used: item button: the picture gone.png is not in the images folder; the picture text.png is not a PNG, JPEG or WebP image; the picture short.png is not a PNG, JPEG or WebP image');
 assert.equal(fs.existsSync(store.imageFolder(id)),false,'nothing of a refused plan is kept');
});
test('an item keeps its approval through a revision that writes its fields in another order; a changed item does not',async()=>{
 const id=await proposed([item('layer'),item('button',{inputs:{behaviour:'Build button.'}})]);plans.approve(id,'layer');plans.approve(id,'button');await until(()=>started.length===1);
 await plans.reviseItem(id,'button','Look again.');
 const same=item('button',{inputs:{behaviour:'Build button.'}}),reordered=Object.fromEntries(Object.entries(same).reverse());
 wrote(researched[1],[item('layer'),{...reordered,decisions:same.decisions.map(d=>({reason:d.reason,instead:d.instead,choice:d.choice})),evidence:same.evidence.map(e=>({note:e.note,ref:e.ref})),images:[]}]);ended(researched[1]);
 assert.deepEqual(await states(id),[['layer','running'],['button','approved']],'the same item, written differently, is the same item');
 await plans.reviseItem(id,'button','Look again.');wrote(researched[2],[item('layer'),{...same,allow:[]}]);ended(researched[2]);assert.deepEqual((await states(id))[1],['button','proposed']);
});
test('a check before an item changes what the item does and leaves its pictures as research made them; the person\'s own change keeps them too',async()=>{
 control.taskOutputs={check_plan_item:[null,{holds:false,changed:'It needs a panel.',item:{...item('button',{dependsOn:['layer']}),workflow:'%W%',inputs:{behaviour:'With a panel.'},images:[{file:'invented.png',caption:'not a real picture'}]}}]};
 const id=await (async()=>{const {id}=await plans.requestPlan('x',repo,'admin');wrote(researched[0],[item('layer'),item('button',{dependsOn:['layer'],images:[{file:'panel.png',caption:'The panel.'}]})]);pictures(researched[0],{'panel.png':PNG});ended(researched[0]);return id;})();
 control.taskOutputs.check_plan_item[1].item.workflow=W.implement;write();
 const before=(await plans.readPlan(id)).items[1].images;assert.equal(before.length,1);
 await plans.editItem(id,'button',{title:'The button'});assert.deepEqual((await plans.readPlan(id)).items[1].images,before);
 plans.approveAll(id);await until(()=>started.length===1);finish(started[0],{status:'completed',detail:'Done.'});await until(async()=>(await plans.readPlan(id)).items[1].change);
 const after=(await plans.readPlan(id)).items[1];assert.deepEqual([after.inputs,after.images],[{behaviour:'With a panel.'},before]);
});
test('where an item and a plan are, from the item\'s record and its message',()=>{
 const state=(status,message,workflow='w')=>store.itemState({status,message_status:message,body_json:JSON.stringify({workflow})});
 assert.deepEqual([state('proposed',null),state('proposed',null,''),state('approved',null),state('removed','running')],['proposed','no_workflow','approved','removed']);
 assert.deepEqual(['new','selecting','queued','running','needs_reply','completed','blocked','failed','cancelled','interrupted','needs_workflow','cannot_start','declined'].map(s=>state('approved',s)),
  ['waiting','waiting','waiting','running','needs_you','done','blocked','blocked','blocked','blocked','blocked','blocked','blocked']);
 const plan=(status,...items)=>store.planState({status},items);
 assert.deepEqual([plan('researching','done'),plan('failed'),plan('stopped','running')],['researching','failed','stopped']);
 assert.deepEqual([plan('ready','done','done'),plan('ready','done','removed'),plan('ready','removed'),plan('ready'),plan('ready','done','proposed'),plan('ready','done','running'),plan('ready','waiting','proposed'),plan('ready','blocked','approved'),plan('ready','needs_you')],
  ['done','done','review','review','review','running','running','review','review']);
 // The next item is approved and nothing is at work: Draken is checking or starting it, so it is not the person's turn.
 assert.deepEqual([plan('ready','done','approved','proposed'),plan('ready','approved'),plan('ready','done','proposed','approved'),plan('ready','no_workflow','approved'),plan('ready','removed','approved')],['running','running','review','review','running']);
});
