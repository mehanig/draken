const {test}=require('node:test');
const assert=require('node:assert/strict');
const {calledSkills,processFile,validateCommitFacts,validateFactMatches,validateRepositoryUpdate}=require('../dist/workflow-learning');
const {placedSkills,graphTasks,taskBatches,validateGrouping,countGraph,mergeCounts,withSupport,validateGraph,validatePlacement,newEvidence,validateAmendment,withValidSkills,inlineCalls,callsReach,findCallLoop,renderGraphDot,parseGraphDot}=require('../dist/workflow-learning');
const evidence=[
 {goal:'Fix parser',context:'',complete:true,gaps:[],facts:[],secondary:[],stages:[{id:'S1',action:'Inspect parser'},{id:'S2',action:'Edit parser'},{id:'S3',action:'Run tests'},{id:'S4',action:'Edit parser again'},{id:'S5',action:'Run tests'}]},
 {goal:'Fix lexer',context:'',complete:false,gaps:['Start not recorded'],facts:[],secondary:[],stages:[{id:'S1',action:'Edit lexer'},{id:'S2',action:'Run tests'},{id:'S3',action:'Open PR'}]},
];
const tasks=graphTasks(evidence);
const block=(id,external=false)=>({id,label:id[0].toUpperCase()+id.slice(1),instruction:`Do ${id}.`,external});
const grouping={blocks:[block('inspect'),block('change'),block('check'),block('deliver',true)],assign:{'T1.S1':'inspect','T1.S2':'change','T1.S3':'check','T1.S4':'change','T1.S5':'check','T2.S1':'change','T2.S2':'check','T2.S3':'deliver'}};
const edge=(from,to,kind='main',when='')=>({from,to,kind,when});
const good={start:'inspect',edges:[edge('inspect','change'),edge('change','check'),edge('check','deliver'),edge('deliver','done'),edge('check','change','optional','Checks failed'),edge('check','done','optional','Delivery not requested')]};
const learned=()=>validateGraph(JSON.stringify(good),grouping,countGraph(tasks,grouping.assign));

test('saved task records become numbered tasks and steps; later tasks continue the numbering',()=>{
 assert.deepEqual(tasks.map(t=>[t.id,t.complete,t.steps.length]),[['T1',true,5],['T2',false,3]]);assert.equal(tasks[1].steps[2].id,'T2.S3');
 assert.equal(graphTasks(evidence,3)[0].steps[0].id,'T3.S1');
});
test('grouping must place every step in exactly one known, used block; calls name only offered workflows',()=>{
 assert.deepEqual(validateGrouping('```json\n'+JSON.stringify(grouping)+'\n```',tasks),grouping);
 const bad=change=>{const v=structuredClone(grouping);change(v);return JSON.stringify(v);};
 for(const change of [v=>delete v.assign['T1.S1'],v=>v.assign['T9.S1']='check',v=>v.assign['T1.S1']='nowhere',v=>v.blocks.push(block('unused')),v=>v.blocks[0].id='done',v=>v.blocks[0].id='Bad-Id',v=>v.blocks[1].id='inspect',v=>v.extra=true,v=>delete v.blocks[0].external,v=>v.blocks[0].label='',v=>v.blocks[3].call='W1'])
  assert.throws(()=>validateGrouping(bad(change),tasks),/Invalid workflow graph/);
 assert.throws(()=>validateGrouping(JSON.stringify({blocks:Array.from({length:10},(_,i)=>block('b'+i)),assign:{}}),tasks),/1-9 blocks/);
 assert.throws(()=>validateGrouping('not json',tasks),/not JSON/);
 const calls=new Map([['W1','a'.repeat(64)]]),withCall=structuredClone(grouping);withCall.blocks[3]={...block('deliver'),call:'W1'};
 assert.equal(validateGrouping(JSON.stringify(withCall),tasks,calls).blocks[3].call,'a'.repeat(64));
 withCall.blocks[3].call='W2';assert.throws(()=>validateGrouping(JSON.stringify(withCall),tasks,calls),/unknown saved workflow/);
});
test('counts merge repeated blocks, count each task once per move, and separate cut-off starts',()=>{
 const counts=countGraph(tasks,grouping.assign);
 assert.deepEqual(counts.transitions,[{from:'change',to:'check',tasks:2},{from:'check',to:'change',tasks:1},{from:'check',to:'deliver',tasks:1},{from:'inspect',to:'change',tasks:1}]);
 assert.deepEqual(counts.starts,{complete:{inspect:1},incomplete:{change:1}});assert.deepEqual(counts.ends,{complete:{check:1},incomplete:{deliver:1}});assert.equal(counts.tasks,2);
 const doubled=mergeCounts(counts,counts);assert.equal(doubled.tasks,4);assert.equal(doubled.transitions[0].tasks,4);assert.deepEqual(doubled.ends,{complete:{check:2},incomplete:{deliver:2}});
 const legacy=mergeCounts({...counts,ends:{check:1,deliver:1}},counts);assert.deepEqual(legacy.ends,{complete:{check:1},incomplete:{check:1,deliver:2}},'flat ends saved before the split count as possibly cut off');
});
test('a drawn graph must run: one main arrow per block, a main path to Done without repeats, everything reachable and finishable',()=>{
 const graph=learned(),counts=countGraph(tasks,grouping.assign);
 assert.deepEqual(graph.mainPath,['inspect','change','check','deliver']);
 assert.deepEqual(graph.edges.map(e=>[e.from,e.to,e.support]),[['inspect','change',1],['change','check',2],['check','deliver',1],['deliver','done',1],['check','change',1],['check','done',1]]);
 const bad=change=>{const v=structuredClone(good);change(v);return JSON.stringify(v);};
 const cases=[[v=>v.edges.push(edge('inspect','check')),/exactly one main edge/],[v=>v.edges[3]=edge('deliver','change'),/main path repeats/],[v=>v.start='nowhere',/start must be a block/],
  [v=>v.edges.push(edge('inspect','nowhere','optional','x')),/unknown block/],[v=>v.edges.push(edge('check','change','optional','Again')),/duplicate edge/],[v=>v.edges[4].when='',/when must be/],
  [v=>v.edges[0].when='Always',/empty when/],[v=>{v.start='change';},/cannot be reached from start/]];
 for(const [change,message] of cases)assert.throws(()=>validateGraph(bad(change),grouping,counts),message);
});
test('new tasks go into existing blocks; nothing new means no change, otherwise only additions are accepted',()=>{
 const graph=learned(),more=graphTasks([{...evidence[0],stages:[{id:'S1',action:'Look'},{id:'S2',action:'Edit'},{id:'S3',action:'Test'},{id:'S4',action:'Announce release'}]}],3);
 const fits=validatePlacement(JSON.stringify({assign:{'T3.S1':'inspect','T3.S2':'change','T3.S3':'check'}}),graph,graphTasks([{...evidence[0],stages:evidence[0].stages.slice(0,3)}],3));
 assert.equal(newEvidence(graph,graphTasks([{...evidence[0],stages:evidence[0].stages.slice(0,3)}],3),fits).empty,true);
 assert.throws(()=>validatePlacement(JSON.stringify({assign:{'T3.S1':'inspect'}}),graph,more),/exactly once/);
 const placed=validatePlacement(JSON.stringify({assign:{'T3.S1':'inspect','T3.S2':'change','T3.S3':'check','T3.S4':'none'}}),graph,more);
 const found=newEvidence(graph,more,placed);assert.equal(found.empty,false);assert.deepEqual(found.unplaced.map(s=>s.id),['T3.S4']);assert.deepEqual(found.endings,[]);
 const cutOff=graphTasks([{...evidence[1],stages:[{id:'S1',action:'Look'}]}],4),early=validatePlacement(JSON.stringify({assign:{'T4.S1':'inspect'}}),graph,cutOff);
 assert.equal(newEvidence(graph,cutOff,early).empty,true,'a cut-off task ending early is not a new ending');
 const change={add_blocks:[block('announce',true)],assign:{'T3.S4':'announce'},add_edges:[edge('check','announce','optional','Release needs an announcement'),edge('announce','done')],reason:'Releases sometimes end with an announcement.'};
 const amended=validateAmendment(JSON.stringify(change),graph,['T3.S4']);
 assert.deepEqual(amended.mainPath,graph.mainPath,'the main path is unchanged');assert.equal(amended.blocks.length,5);assert.equal(amended.reason,'Releases sometimes end with an announcement.');
 const bad=f=>{const v=structuredClone(change);f(v);return JSON.stringify(v);};
 for(const f of [v=>v.add_edges[0].kind='main',v=>v.add_blocks[0].id='check',v=>v.assign={},v=>v.add_edges.pop(),v=>v.add_blocks.push(block('spare'))])
  assert.throws(()=>validateAmendment(bad(f),graph,['T3.S4']),/Invalid workflow graph/);
});
test('the DOT file follows the Attractor subset, escapes text, keeps counts out, and reads back to the same graph',()=>{
 const graph=learned();graph.blocks[0].instruction='Read "parser.ts"\nand note \\ paths';
 const dot=renderGraphDot(graph,{label:'Fix "things"',workflowId:'abc'});
 assert.match(dot,/^digraph workflow \{\n/);assert.ok(dot.endsWith('}\n'));assert.doesNotMatch(dot,/support|draken_tasks/);
 assert.equal(dot.match(/shape=Mdiamond/g).length,1);assert.equal(dot.match(/shape=Msquare/g).length,1);
 assert.ok(dot.includes('label="Fix \\"things\\""'));assert.ok(dot.includes('prompt="Read \\"parser.ts\\"\\nand note \\\\ paths"'));
 assert.ok(dot.includes('  start -> inspect [weight=10]'));assert.ok(dot.includes('  check -> change [weight=1, draken_optional=true, draken_when="Checks failed"]'));
 assert.ok(dot.includes('deliver [label="Deliver", prompt="Do deliver.", draken_external=true]'));
 const back=parseGraphDot(dot);assert.equal(back.workflowId,'abc');assert.deepEqual(back.blocks,graph.blocks);assert.deepEqual(back.mainPath,graph.mainPath);
 assert.deepEqual(back.edges,graph.edges.map(({support,...e})=>e));
});
test('a workflow written by hand can name the model that runs it',()=>{
 const {parseWrittenWorkflow}=require('../dist/workflow-learning'),file=extra=>`digraph w { graph [label="Build"${extra}] start [shape=Mdiamond] done [shape=Msquare] build [label="Build", prompt="Build."] start -> build build -> done }`;
 assert.equal(parseWrittenWorkflow(file('')).model,'');assert.equal(parseWrittenWorkflow(file(', draken_model=" anthropic/claude-fable-5-2 "')).model,'anthropic/claude-fable-5-2');
 for(const wrong of ['fable','anthropic/','/claude','anthropic/claude fable','Anthropic/claude','a/b; rm -rf'])assert.throws(()=>parseWrittenWorkflow(file(`, draken_model="${wrong}"`)),/draken_model must name a model as provider\/model/,wrong);
});
test('a publish block is written to the file and read back; it is an outside action only when the file says so, stands alone and has one arrow out',()=>{
 const file=(attrs,extra='')=>`digraph w { graph [draken_workflow="abc"] start [shape=Mdiamond] done [shape=Msquare] build [label="Build", prompt="Build."] put [label="Publish", prompt="Publish.", ${attrs}] start -> build build -> put put -> done ${extra} }`;
 const graph=parseGraphDot(file('draken_publish="works"'));assert.deepEqual([graph.blocks[1].publish,graph.blocks[1].external],['works',false]);
 assert.equal(parseGraphDot(file('draken_publish="works", draken_external=true')).blocks[1].external,true);
 assert.deepEqual(parseGraphDot(renderGraphDot(graph,{label:'Site',workflowId:'abc'})).blocks,graph.blocks);
 for(const wrong of ['draken_publish=""','draken_publish="../x"','draken_publish="a/b"','draken_publish="works", draken_ask="May I?"','draken_publish="works", draken_script="a.mjs"'])assert.throws(()=>parseGraphDot(file(wrong)),/block put draken_publish must name a folder/,wrong);
 assert.throws(()=>parseGraphDot(file('draken_publish="works"','put -> build [draken_optional=true, draken_when="Again"]')),/publish block put cannot have optional arrows out/);
});
test('a question block is written to the file and read back; it stands alone, has one arrow out, and a repository update keeps it',()=>{
 const b=(id,extra={})=>({id,label:id,instruction:id+'.',external:false,...extra}),e=(from,to,kind='main',when='')=>({from,to,kind,when});
 const graph={start:'change',blocks:[b('change'),b('confirm',{ask:'May "it" be merged?'}),b('merge',{external:true})],edges:[e('change','confirm'),e('confirm','merge'),e('merge','done')]};
 const dot=renderGraphDot(graph,{label:'Merge',workflowId:'abc'});
 assert.ok(dot.includes('  confirm [label="confirm", prompt="confirm.", draken_ask="May \\"it\\" be merged?"]'));assert.equal(dot.match(/draken_ask/g).length,1,'only the question block has it');
 const back=parseGraphDot(dot);assert.deepEqual(back.blocks,graph.blocks);assert.equal(back.blocks[1].external,false,'asking is not an outside action');
 const edit=(from,to)=>parseGraphDot(dot.replace(from,to));
 assert.equal(edit('draken_ask="May \\"it\\" be merged?"','draken_ask="  Trimmed?  "').blocks[1].ask,'Trimmed?');
 assert.throws(()=>edit('draken_ask="May \\"it\\" be merged?"','draken_ask=""'),/block confirm draken_ask must be 1-2000 characters/);
 assert.throws(()=>edit('draken_ask="May \\"it\\" be merged?"',`draken_ask="${'q'.repeat(2001)}"`),/block confirm draken_ask must be 1-2000 characters/);
 assert.equal(edit('draken_ask="May \\"it\\" be merged?"',`draken_ask="${'q'.repeat(2000)}"`).blocks[1].ask.length,2000);
 for(const other of ['draken_script="a.mjs"','draken_start="More."','draken_skills="tidy"',`type="draken.workflow", draken_call="${'a'.repeat(64)}"`])
  assert.throws(()=>edit('prompt="confirm.",',`prompt="confirm.", ${other},`),/block confirm draken_ask cannot be combined with a call, skills, a script or draken_start/,other);
 assert.throws(()=>edit('  merge -> done','  confirm -> change [weight=1, draken_optional=true, draken_when="Again"]\n  merge -> done'),/question block confirm cannot have optional arrows out/);
 assert.doesNotThrow(()=>edit('  merge -> done','  change -> change [weight=1, draken_optional=true, draken_when="Again"]\n  merge -> done'),'a model block may have them');
 // A correction after repository changes: the model does not repeat the question; a block that keeps its id keeps it, others get none.
 const saved={...graph,tasks:0,mainPath:['change','confirm','merge'],edges:graph.edges.map(x=>({...x,support:0}))};
 const update=validateRepositoryUpdate(JSON.stringify({kind:'update',reason:'r',start:'change',blocks:[b('change'),b('confirm',{instruction:'Ask before merging.'}),b('publish')],edges:[e('change','confirm'),e('confirm','publish'),e('publish','done')],guidance_steps:[]}),saved,0);
 assert.deepEqual(update.graph.blocks,[b('change'),b('confirm',{instruction:'Ask before merging.',ask:'May "it" be merged?'}),b('publish')]);
 assert.throws(()=>validateRepositoryUpdate(JSON.stringify({kind:'update',reason:'r',start:'change',blocks:[b('change',{ask:'New?'})],edges:[e('change','done')],guidance_steps:[]}),saved,0),/exactly id, label, instruction, external/,'no new questions');
});
test('hand edits are read with comments, chains and other node names; broken files are rejected with a reason',()=>{
 const edited=`// edited by hand
digraph release { graph [draken_workflow="w1"]; node [shape=box]
 begin [shape=Mdiamond, label="Start"]; finish [shape=Msquare, label="Finish"]
 a [label="Prepare", prompt="Prepare the release."] /* block */
 b [label="Publish", prompt="Publish it.", draken_external=true]
 begin -> a -> b -> finish
 b -> a [draken_optional=true, draken_when="CI failed"]
}`;
 const g=parseGraphDot(edited);assert.equal(g.start,'a');assert.deepEqual(g.mainPath,['a','b']);assert.equal(g.blocks[1].external,true);
 assert.deepEqual(g.edges,[{from:'a',to:'b',kind:'main',when:''},{from:'b',to:'done',kind:'main',when:''},{from:'b',to:'a',kind:'optional',when:'CI failed'}]);
 const broken=[[edited.replace('begin -> a -> b -> finish','begin -> a -> b'),/cannot reach done|exactly one main edge/],[edited.replace(' [shape=Msquare, label="Finish"]',''),/one Mdiamond start and one Msquare exit/],
  [edited.replace('graph [draken_workflow="w1"];',''),/draken_workflow/],[edited.replace('->','--'),/undirected/],[edited.replace('prompt="Publish it.", ',''),/prompt/],
  [edited.replace('a [label','subgraph x { }\n a [label'),/subgraphs/],[edited.replace('draken_when="CI failed"','draken_when=""'),/draken_when/],[edited.replace('"Prepare the release."','"Prepare'),/unclosed string/],
  [edited.replace('label="Prepare", prompt','label="Prepare" prompt'),/separated by commas/],[edited+' extra',/text after the graph/]];
 for(const [text,message] of broken)assert.throws(()=>parseGraphDot(text),message);
});
test('a call block runs the called workflow inline and continues along its own arrows; cycles are refused',()=>{
 const callee={start:'verify',tasks:3,mainPath:['verify','audit'],blocks:[block('verify'),block('audit')],edges:[{...edge('verify','audit'),support:0},{...edge('audit','done'),support:0},{...edge('verify','done','optional','Nothing to audit'),support:0}]};
 const caller=withSupport({start:'publish',mainPath:['publish','check','report'],blocks:[block('publish',true),{...block('check'),call:'v'},block('report')],
  edges:[edge('publish','check'),edge('check','report'),edge('report','done'),edge('check','publish','optional','Verification failed')]},{tasks:2,transitions:[],starts:{complete:{},incomplete:{}},ends:{complete:{},incomplete:{}}});
 const flat=inlineCalls(caller,id=>{assert.equal(id,'v');return callee;});
 assert.deepEqual(flat.mainPath,['publish','check__verify','check__audit','report']);
 assert.deepEqual(flat.blocks.map(b=>b.label),['Publish','Check: Verify','Check: Audit','Report']);
 assert.ok(flat.edges.some(e=>e.from==='check__verify'&&e.to==='report'&&e.kind==='optional'),'the callee\'s early finish continues to the caller\'s next block');
 assert.ok(flat.edges.some(e=>e.from==='check__audit'&&e.to==='publish'&&e.kind==='optional'),'the call block\'s optional arrows leave from the callee\'s last block');
 const retry=withSupport({...caller,edges:[...caller.edges.map(({support,...e})=>e),edge('check','check','optional','Verification is flaky')]},{tasks:2,transitions:[],starts:{complete:{},incomplete:{}},ends:{complete:{},incomplete:{}}});
 assert.ok(inlineCalls(retry,()=>callee).edges.some(e=>e.from==='check__audit'&&e.to==='check__verify'&&e.when==='Verification is flaky'),'retrying a call goes back to the called workflow\'s start');
 const self={...callee,blocks:[...callee.blocks.slice(0,1),{...block('audit'),call:'v'}]};
 assert.throws(()=>inlineCalls(caller,()=>self),/calls itself/);
});
test('a call block that is named as separate stays a call block, also inside a called workflow; the others are resolved',()=>{
 const none={tasks:0,transitions:[],starts:{complete:{},incomplete:{}},ends:{complete:{},incomplete:{}}};
 // "inner" is called in place; it calls "far", which is separate. "top" also calls "far" directly.
 const far=withSupport({start:'ship',mainPath:['ship'],blocks:[block('ship',true)],edges:[edge('ship','done')]},none);
 const inner=withSupport({start:'verify',mainPath:['verify','release'],blocks:[block('verify'),{...block('release'),call:'far'}],edges:[edge('verify','release'),edge('release','done'),edge('release','verify','optional','The release failed')]},none);
 const top=withSupport({start:'change',mainPath:['change','check','agent','report'],blocks:[block('change'),{...block('check'),call:'inner'},{...block('agent'),call:'far',ref:'next'},block('report')],
  edges:[edge('change','check'),edge('check','agent'),edge('agent','report'),edge('report','done')]},none);
 const graphs={inner,far},asked=[];
 const kept=inlineCalls(top,id=>{asked.push(id);return graphs[id];},[],call=>call.call==='far');
 assert.deepEqual(asked,['inner'],'a separate workflow is not read');
 assert.deepEqual(kept.blocks.map(b=>[b.id,b.call,b.ref]),[['change',undefined,undefined],['check__verify',undefined,undefined],['check__release','far',undefined],['agent','far','next'],['report',undefined,undefined]]);
 assert.deepEqual(kept.mainPath,['change','check__verify','check__release','agent','report']);
 assert.ok(kept.edges.some(e=>e.from==='check__release'&&e.to==='check__verify'&&e.kind==='optional'),'the kept call block keeps its arrow for a run that did not succeed');
 // Nothing is separate: every call is resolved, and the same blocks get the names the kept call blocks lead to.
 const whole=inlineCalls(top,id=>graphs[id]);
 assert.deepEqual(whole.blocks.map(b=>b.id),['change','check__verify','check__release__ship','agent__ship','report']);
 assert.equal(whole.blocks.some(b=>b.call),false);
 const only=withSupport({start:'agent',mainPath:['agent'],blocks:[{...block('agent'),call:'far'}],edges:[edge('agent','done')]},none);
 assert.equal(inlineCalls(only,()=>{throw Error('not read');},[],()=>true),only,'a graph with only separate calls is returned as it is');
});
test('a call block can name the branch or commit its workflow starts from; only a call block can',()=>{
 const id='a'.repeat(64),dot=ref=>`digraph workflow {\n  graph [label="Release", draken_workflow="w1"]\n  start [shape=Mdiamond]\n  done [shape=Msquare]\n  agent [label="Agent", prompt="Release the agent.", type="draken.workflow", draken_call="${id}"${ref}]\n  start -> agent\n  agent -> done\n}`;
 assert.equal(parseGraphDot(dot('')).blocks[0].ref,undefined);
 const read=parseGraphDot(dot(', draken_ref="release/1.x"'));assert.deepEqual(read.blocks[0],{id:'agent',label:'Agent',instruction:'Release the agent.',external:false,call:id,ref:'release/1.x'});
 const written=renderGraphDot({start:read.start,blocks:read.blocks,edges:read.edges},{label:'Release',workflowId:'w1'});
 assert.match(written,/draken_call="a{64}", draken_ref="release\/1\.x"\]/);assert.deepEqual(parseGraphDot(written).blocks,read.blocks,'the saved file keeps it');
 for(const bad of ['draken_ref=""','draken_ref="-x"',`draken_ref="${'r'.repeat(201)}"`])assert.throws(()=>parseGraphDot(dot(', '+bad)),/draken_ref must name a branch or commit, on a call block/,bad);
 assert.throws(()=>parseGraphDot(dot('').replace(`, type="draken.workflow", draken_call="${id}"`,', draken_ref="main"')),/draken_ref must name a branch or commit, on a call block/);
});
test('calls that lead back are found: a workflow may not call one that already leads to it, and a circle is named',()=>{
 // Implement calls PR and Deploy; PR calls Advance; Advance calls Implement. Release calls PR. Deploy calls nothing.
 const calls={implement:['pr','deploy'],pr:['advance'],advance:['implement'],release:['pr'],deploy:[]},of=id=>calls[id]||[];
 assert.equal(callsReach('pr','implement',of),true,'PR leads back to Implement through Advance, so Implement may not call PR');
 assert.equal(callsReach('deploy','implement',of),false,'Deploy may be called');assert.equal(callsReach('deploy','release',of),false);
 assert.deepEqual(findCallLoop('implement',of),['implement','pr','advance','implement']);
 assert.deepEqual(findCallLoop('release',of),['pr','advance','implement','pr'],'a workflow that calls into a circle cannot run either');
 assert.equal(findCallLoop('deploy',of),null);
 const diamond={a:['b','c'],b:['d'],c:['d'],d:[]};assert.equal(findCallLoop('a',id=>diamond[id]),null,'two calls reaching the same workflow are not a circle');
 assert.deepEqual(findCallLoop('self',id=>id==='self'?['self']:[]),['self','self']);
});
test('skills: only names the history calls, and only names that can be skills',()=>{
 assert.deepEqual([...calledSkills(['Used skill "untangle-codebase" (/s/SKILL.md). Its instructions are omitted here.','Ran Playwright tests.','Used skill "untangle-codebase" (/s).'])],['untangle-codebase']);
 const g={start:'a',tasks:1,mainPath:['a'],blocks:[{id:'a',label:'Test',instruction:'Test.',external:false,skills:['Playwright','untangle-codebase']},{id:'b',label:'B',instruction:'B.',external:false,skills:['Bad_Name']}],edges:[]};
 assert.deepEqual(withValidSkills(g).blocks.map(b=>b.skills),[['untangle-codebase'],undefined],'graphs saved before the rule lose names that cannot be skills');
 const tasks=graphTasks([{...evidence[0],stages:[{id:'S1',action:'Test'}],secondary:[{role:'main',action:'Test',tools:[],skills:['Playwright','untangle-codebase']}]}]);
 assert.deepEqual(tasks[0].steps[0].skills,['untangle-codebase']);
});
test('large task lists are split into requests of whole tasks with at most the step limit',()=>{
 const many=graphTasks(Array.from({length:137},(_,i)=>({...evidence[0],stages:Array.from({length:i%15+1},(_,j)=>({id:'S'+j,action:'Step'}))})));
 const batches=taskBatches(many,250);
 assert.ok(batches.every(b=>b.reduce((n,t)=>n+t.steps.length,0)<=250));assert.deepEqual(batches.flat().map(t=>t.id),many.map(t=>t.id),'every task once, in order');
 assert.ok(batches.length>=4);assert.deepEqual(taskBatches(graphTasks([{...evidence[0],stages:Array.from({length:300},(_,j)=>({id:'S'+j,action:'x'}))}]),250).map(b=>b.length),[1],'an oversized task is its own batch');
 assert.deepEqual(taskBatches([],250),[]);
});
test('steps carry the skills they used; blocks may list only those skills; the file keeps them',()=>{
 const withSkill={...evidence[0],secondary:evidence[0].stages.map((s,i)=>({role:'main',action:s.action,tools:[],skills:i===1?['untangle-codebase']:[]}))};
 const [task]=graphTasks([withSkill]);assert.deepEqual(task.steps.map(s=>s.skills||[]),[[],['untangle-codebase'],[],[],[]]);
 assert.deepEqual(graphTasks([{...withSkill,secondary:[...withSkill.secondary,{role:'recovery',action:'x',tools:[],skills:['other']}]}])[0].steps[1].skills,['untangle-codebase'],'non-main entries do not shift steps');
 const one=[task],g={blocks:[{...block('change'),skills:['untangle-codebase']}],assign:Object.fromEntries(task.steps.map(s=>[s.id,'change']))};
 assert.deepEqual(validateGrouping(JSON.stringify(g),one).blocks[0].skills,['untangle-codebase']);
 g.blocks[0].skills=['made-up'];assert.throws(()=>validateGrouping(JSON.stringify(g),one),/skills must be names used by the steps/);
 const graph=validateGraph(JSON.stringify({start:'change',edges:[edge('change','done')]}),{...g,blocks:[{...block('change'),skills:['untangle-codebase']}]},countGraph(one,g.assign));
 const dot=renderGraphDot(graph,{label:'x',workflowId:'w'});assert.ok(dot.includes('draken_skills="untangle-codebase"'));assert.deepEqual(parseGraphDot(dot).blocks[0].skills,['untangle-codebase']);
 assert.deepEqual(placedSkills({blocks:[block('change')]},one,g.assign),[{block:'change',skill:'untangle-codebase',tasks:1}]);
 assert.deepEqual(placedSkills(graph,one,g.assign),[],'a skill the block lists is not added again');
});

test('repository changes: which files are read in full, and checked answers for facts, matches and workflow updates',()=>{
 for(const file of ['AGENTS.md','docs/CLAUDE.md','.cursor/rules/release.mdc','.github/workflows/release.yml','package.json','Cargo.toml','Dockerfile','.draken/environment.json','playwright.config.ts','scripts/release-notes.cjs','README.md'])assert.equal(processFile(file),true,file);
 for(const file of ['src/parser.ts','tests/parser.test.cjs','client/src/App.tsx','scripts/format-dates.cjs'])assert.equal(processFile(file),false,file);
 assert.deepEqual(validateCommitFacts('{"commits":[{"commit":"a1","facts":[" Releases no longer build binaries. "]},{"commit":"b2","facts":[]}]}',['a1','b2']),{a1:['Releases no longer build binaries.']});
 assert.deepEqual(validateCommitFacts('{"commits":[]}',['a1']),{});
 for(const bad of ['{"commits":[{"commit":"zz","facts":["x"]}]}','{"commits":[{"commit":"a1","facts":["1","2","3","4","5","6"]}]}','{"facts":[]}'])assert.throws(()=>validateCommitFacts(bad,['a1']));
 assert.deepEqual(validateFactMatches('{"changes":[{"fact":"F1","step":"S2","reason":"It runs the removed suite."}]}',['F1'],['S1','S2']),[{fact:'F1',step:'S2',reason:'It runs the removed suite.'}]);
 for(const bad of ['{"changes":[{"fact":"F1","step":"S9","reason":"x"}]}','{"changes":[{"fact":"F7","step":"S1","reason":"x"}]}','{"changes":[{"fact":"F1","step":"S1","reason":"x"},{"fact":"F1","step":"S1","reason":"y"}]}'])assert.throws(()=>validateFactMatches(bad,['F1'],['S1']));
 // Rust binary steps replaced by one npm step: three blocks become one, the arrows reconnect, guidance step 2 is rewritten.
 const b=(id,extra={})=>({id,label:id,instruction:id+'.',external:false,...extra}),e=(from,to)=>({from,to,kind:'main',when:''});
 const graph={start:'prepare',tasks:2,mainPath:['prepare','toolchain','build','attach','publish'],blocks:['prepare','toolchain','build','attach','publish'].map(id=>b(id)),edges:[e('prepare','toolchain'),e('toolchain','build'),e('build','attach'),e('attach','publish'),e('publish','done')].map(x=>({...x,support:2}))};
 const update=validateRepositoryUpdate(JSON.stringify({kind:'update',reason:'The Rust binary became an npm library.',start:'prepare',blocks:[b('prepare'),b('build',{instruction:'npm run build.'}),b('publish')],edges:[e('prepare','build'),e('build','publish'),e('publish','done')],guidance_steps:[{step:2,approach:'Build with npm.',checks:['Package builds.']}]}),graph,4);
 assert.deepEqual(update.graph.mainPath,['prepare','build','publish']);assert.deepEqual(update.guidanceSteps.map(s=>s.step),[2]);
 assert.throws(()=>validateRepositoryUpdate(JSON.stringify({kind:'update',reason:'r',start:'prepare',blocks:[b('prepare'),b('publish')],edges:[e('prepare','done')],guidance_steps:[]}),graph,4),/reach|main/,'every block must be reachable and have a main arrow');
 assert.throws(()=>validateRepositoryUpdate(JSON.stringify({kind:'update',reason:'r',start:'prepare',blocks:[b('prepare',{call:'f'.repeat(64)})],edges:[e('prepare','done')],guidance_steps:[]}),graph,4),/exactly id, label, instruction, external/,'no new calls');
 const caller={...graph,blocks:graph.blocks.map(x=>x.id==='publish'?{...x,call:'c'.repeat(64)}:x)};
 const kept=validateRepositoryUpdate(JSON.stringify({kind:'update',reason:'r',start:'prepare',blocks:[b('prepare'),b('publish',{instruction:'Publish via the saved workflow.'})],edges:[e('prepare','publish'),e('publish','done')],guidance_steps:[]}),caller,4);
 assert.equal(kept.graph.blocks.find(x=>x.id==='publish').call,'c'.repeat(64),'a kept block keeps its call without the model repeating it');
 assert.throws(()=>validateRepositoryUpdate(JSON.stringify({kind:'update',reason:'r',start:'prepare',blocks:[b('prepare')],edges:[e('prepare','done')],guidance_steps:[{step:9,approach:'a',checks:['c']}]}),graph,4),/step numbers/);
 assert.deepEqual(validateRepositoryUpdate(JSON.stringify({kind:'update',reason:'r',start:'prepare',blocks:[b('prepare')],edges:[e('prepare','done')],guidance_steps:[{step:3,approach:'a',checks:['c']}]}),graph,0).guidanceSteps,[],'without saved guidance, step edits are ignored and the graph still counts');
 assert.deepEqual(validateRepositoryUpdate('{"kind":"no_change","reason":"Only a test framework mention."}',graph,4),{kind:'no_change',reason:'Only a test framework mention.'});
});
