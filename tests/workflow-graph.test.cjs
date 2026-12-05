const {test}=require('node:test');
const assert=require('node:assert/strict');
const {graphTasks,validateGrouping,countGraph,validateGraph,renderGraphDot}=require('../dist/workflow-learning');
const evidence=[
 {goal:'Fix parser',context:'',complete:true,gaps:[],facts:[],secondary:[],stages:[{id:'S1',action:'Inspect parser'},{id:'S2',action:'Edit parser'},{id:'S3',action:'Run tests'},{id:'S4',action:'Edit parser again'},{id:'S5',action:'Run tests'}]},
 {goal:'Fix lexer',context:'',complete:false,gaps:['Start not recorded'],facts:[],secondary:[],stages:[{id:'S1',action:'Edit lexer'},{id:'S2',action:'Run tests'},{id:'S3',action:'Open PR'}]},
];
const tasks=graphTasks(evidence);
const block=(id,external=false)=>({id,label:id[0].toUpperCase()+id.slice(1),instruction:`Do ${id}.`,external});
const grouping={blocks:[block('inspect'),block('change'),block('check'),block('deliver',true)],assign:{'T1.S1':'inspect','T1.S2':'change','T1.S3':'check','T1.S4':'change','T1.S5':'check','T2.S1':'change','T2.S2':'check','T2.S3':'deliver'}};
const edge=(from,to,kind='main',when='')=>({from,to,kind,when});
const good={start:'inspect',edges:[edge('inspect','change'),edge('change','check'),edge('check','deliver'),edge('deliver','done'),edge('check','change','optional','Checks failed'),edge('check','done','optional','Delivery not requested')]};
test('saved task records become numbered tasks and steps',()=>{
 assert.deepEqual(tasks.map(t=>[t.id,t.complete,t.steps.length]),[['T1',true,5],['T2',false,3]]);assert.equal(tasks[1].steps[2].id,'T2.S3');
});
test('grouping must place every step in exactly one known, used block',()=>{
 assert.deepEqual(validateGrouping('```json\n'+JSON.stringify(grouping)+'\n```',tasks),grouping);
 const bad=change=>{const v=structuredClone(grouping);change(v);return JSON.stringify(v);};
 for(const change of [v=>delete v.assign['T1.S1'],v=>v.assign['T9.S1']='check',v=>v.assign['T1.S1']='nowhere',v=>v.blocks.push(block('unused')),v=>v.blocks[0].id='done',v=>v.blocks[0].id='Bad-Id',v=>v.blocks[1].id='inspect',v=>v.extra=true,v=>delete v.blocks[0].external,v=>v.blocks[0].label=''])
  assert.throws(()=>validateGrouping(bad(change),tasks),/Invalid workflow graph/);
 assert.throws(()=>validateGrouping(JSON.stringify({blocks:Array.from({length:10},(_,i)=>block('b'+i)),assign:{}}),tasks),/1-9 blocks/);
 assert.throws(()=>validateGrouping('not json',tasks),/not JSON/);
});
test('counts merge repeated blocks, count each task once per move, and separate cut-off starts',()=>{
 const counts=countGraph(tasks,grouping);
 assert.deepEqual(counts.transitions,[{from:'change',to:'check',tasks:2},{from:'check',to:'change',tasks:1},{from:'check',to:'deliver',tasks:1},{from:'inspect',to:'change',tasks:1}]);
 assert.deepEqual(counts.starts,{complete:{inspect:1},incomplete:{change:1}});assert.deepEqual(counts.ends,{check:1,deliver:1});assert.equal(counts.tasks,2);
});
test('a drawn graph must run: one main arrow per block, a main path to Done without repeats, everything reachable and finishable',()=>{
 const counts=countGraph(tasks,grouping),graph=validateGraph(JSON.stringify(good),grouping,counts);
 assert.deepEqual(graph.mainPath,['inspect','change','check','deliver']);
 assert.deepEqual(graph.edges.map(e=>[e.from,e.to,e.support]),[['inspect','change',1],['change','check',2],['check','deliver',1],['deliver','done',1],['check','change',1],['check','done',1]]);
 const bad=change=>{const v=structuredClone(good);change(v);return JSON.stringify(v);};
 const cases=[[v=>v.edges.push(edge('inspect','check')),/exactly one main edge/],[v=>v.edges[2]=edge('check','change'),/main path repeats|duplicate edge/],
  [v=>{v.edges[3]=edge('deliver','change');},/main path repeats/],[v=>v.start='nowhere',/start must be a block/],[v=>v.edges.push(edge('inspect','nowhere','optional','x')),/unknown block/],
  [v=>v.edges.push(edge('check','change','optional','Again')),/duplicate edge/],[v=>v.edges[4].when='',/when must be/],[v=>v.edges[0].when='Always',/empty when/],
  [v=>{v.start='change';},/cannot be reached from start/]];
 for(const [change,message] of cases)assert.throws(()=>validateGraph(bad(change),grouping,counts),message);
 const stuck={start:'inspect',edges:[edge('inspect','change'),edge('change','check'),edge('check','done'),edge('deliver','change'),edge('check','deliver','optional','Asked to deliver')]};
 assert.equal(validateGraph(JSON.stringify(stuck),grouping,counts).mainPath.length,3,'a block off the main path is fine when it can finish');
});
test('the DOT file follows the Attractor subset and escapes text',()=>{
 const counts=countGraph(tasks,grouping),graph=validateGraph(JSON.stringify(good),grouping,counts);
 graph.blocks[0].instruction='Read "parser.ts"\nand note \\ paths';
 const dot=renderGraphDot(graph,{label:'Fix "things"',workflowId:'abc'});
 assert.match(dot,/^digraph workflow \{\n/);assert.ok(dot.endsWith('}\n'));
 assert.equal(dot.match(/shape=Mdiamond/g).length,1);assert.equal(dot.match(/shape=Msquare/g).length,1);
 assert.ok(dot.includes('label="Fix \\"things\\""'));assert.ok(dot.includes('prompt="Read \\"parser.ts\\"\\nand note \\\\ paths"'));
 assert.ok(dot.includes('  start -> inspect [weight=10]'));assert.ok(dot.includes('  change -> check [weight=10, draken_support=2]'));
 assert.ok(dot.includes('  check -> change [weight=1, draken_optional=true, draken_when="Checks failed", draken_support=1]'));
 assert.ok(dot.includes('deliver [label="Deliver", prompt="Do deliver.", draken_external=true]'));
 for(const line of dot.split('\n').slice(1,-2))assert.match(line,/^  (graph|node|[a-z][a-z0-9_]*)( -> [a-z][a-z0-9_]*)? \[.*\]$/);
});
