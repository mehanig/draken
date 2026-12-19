const {test}=require('node:test'),assert=require('node:assert/strict');
const {withChildRuns}=require('../dist/factory/child-runs');
const {inlineCalls,withSupport}=require('../dist/workflow-learning');

// "Change the app" (act > agent > pin) calls "Release the agent" (build > ship) in another repository at its block "agent".
const none={tasks:0,transitions:[],starts:{complete:{},incomplete:{}},ends:{complete:{},incomplete:{}}};
const block=(id,extra={})=>({id,label:id[0].toUpperCase()+id.slice(1),instruction:`Do ${id}.`,external:false,...extra});
const edge=(from,to,kind='main',when='')=>({from,to,kind,when});
const release=withSupport({start:'build',mainPath:['build','ship'],blocks:[block('build'),block('ship')],edges:[edge('build','ship'),edge('ship','done')]},none);
const change=(extra=[])=>withSupport({start:'act',mainPath:['act','agent','pin'],blocks:[block('act'),block('agent',{call:'release'}),block('pin')],edges:[edge('act','agent'),edge('agent','pin'),edge('pin','done'),...extra]},none);
const whole=graph=>inlineCalls(graph,()=>release);
const did=(id,nextId,status='success')=>({id,label:id,status,nextId,next:nextId,why:'',summary:`${id} done`});
const at=(id,label)=>({id,label,startedAt:null,tool:null,action:null,actionAt:null,asking:false});
const child=(visit,blocks,current=null)=>({record:{block:'agent',visit},run:{graph:release,blocks,current}});
const route=shown=>shown.blocks.map(b=>[b.id,b.label,b.nextId,b.next]);

test('a run and the run it started at a call block are one route on the graph with every call resolved',()=>{
 const graph=change(),own={graph,blocks:[did('act','agent'),did('agent','pin'),did('pin','done')],current:null,numbers:[1,2,3]};
 const shown=withChildRuns(own,whole(graph),[child(2,[did('build','ship'),did('ship','done')])]);
 assert.deepEqual(shown.graph.blocks.map(b=>b.id),['act','agent__build','agent__ship','pin']);
 assert.deepEqual(route(shown),[['act','act','agent__build','Agent: Build'],['agent__build','Agent: Build','agent__ship','Agent: Ship'],['agent__ship','Agent: Ship','pin','Pin'],['pin','pin','done','Done']]);
 assert.equal(shown.blocks[1].summary,'build done','each block keeps its own report');assert.equal(shown.current,null);
 // Without the saved whole graph (a run from before it was kept) the run is shown as it is.
 const plain=withChildRuns(own,undefined,[child(2,[did('build','ship')])]);assert.equal(plain.graph,graph);assert.equal(plain.blocks,own.blocks);
});
test('while the other run is going, the place on the graph is that run\'s block; before it has one, the first block of the called workflow',()=>{
 const graph=change(),own={graph,blocks:[did('act','agent')],current:at('agent','Agent'),numbers:[1]};
 const starting=withChildRuns(own,whole(graph),[]);
 assert.deepEqual(route(starting),[['act','act','agent__build','Agent: Build']]);assert.deepEqual([starting.current.id,starting.current.label],['agent__build','Agent']);
 const going=withChildRuns(own,whole(graph),[child(2,[did('build','ship')],{...at('ship','Ship'),action:'cargo publish',asking:true})]);
 assert.deepEqual(route(going),[['act','act','agent__build','Agent: Build']],'the first run has no report for the call block yet');
 assert.deepEqual([going.current.id,going.current.label,going.current.action,going.current.asking],['agent__ship','Agent: Ship','cargo publish',true]);
 // A block that is not a call block is where it is.
 const later=withChildRuns({...own,blocks:[did('act','agent'),did('agent','pin')],current:at('pin','Pin'),numbers:[1,2]},whole(graph),[child(2,[did('build','ship'),did('ship','done')],at('ship','Ship'))]);
 assert.deepEqual([later.current.id,later.current.label],['pin','Pin'],'a run that has a report for its call block is past it');
});
test('a run that did not succeed: its last block leads to where the first run went, and a run without blocks is shown at the called workflow\'s start',()=>{
 const stopped=change(),own={graph:stopped,blocks:[did('act','agent'),did('agent','stop','fail')],current:null,numbers:[1,2]};
 assert.deepEqual(route(withChildRuns(own,whole(stopped),[child(2,[did('build','stop','fail')])])),[['act','act','agent__build','Agent: Build'],['agent__build','Agent: Build','stop','Stop and report']]);
 // It did not start (its inputs were not given): the call block's own report stands at the called workflow's start.
 const none=withChildRuns(own,whole(stopped),[]);
 assert.deepEqual(route(none),[['act','act','agent__build','Agent: Build'],['agent__build','agent','stop','Stop and report']]);assert.equal(none.blocks[1].status,'fail');
 assert.deepEqual(route(withChildRuns(own,whole(stopped),[child(2,[])])),route(none),'a run that ended before its first block is the same');
 // An arrow for a run that did not succeed, taken back to an earlier block; then the call block is reached again and its second run succeeds.
 const retry=change([edge('agent','act','optional','The release failed')]);
 const twice={graph:retry,blocks:[did('act','agent'),did('agent','act','fail'),did('act','agent'),did('agent','pin')],current:null,numbers:[1,2,3,4]};
 const shown=withChildRuns(twice,whole(retry),[child(2,[did('build','stop','fail')]),child(4,[did('build','ship'),did('ship','done')])]);
 assert.deepEqual(shown.blocks.map(b=>[b.id,b.status,b.nextId]),[['act','success','agent__build'],['agent__build','fail','act'],['act','success','agent__build'],['agent__build','success','agent__ship'],['agent__ship','success','pin']]);
 // A run that failed in the middle of a block has a last report that leads on inside the called workflow.
 assert.deepEqual(route(withChildRuns(own,whole(stopped),[child(2,[did('build','ship')])])).at(-1),['agent__build','Agent: Build','agent__ship','Agent: Ship']);
});
test('a workflow that starts with the call block, two call blocks in a row, and a run started by a run that was itself started',()=>{
 const first=withSupport({start:'agent',mainPath:['agent','pin'],blocks:[block('agent',{call:'release'}),block('pin')],edges:[edge('agent','pin'),edge('pin','done')]},none);
 const begun=withChildRuns({graph:first,blocks:[],current:at('agent','Agent'),numbers:[]},whole(first),[]);assert.equal(begun.current.id,'agent__build');
 const two=withSupport({start:'agent',mainPath:['agent','again'],blocks:[block('agent',{call:'release'}),block('again',{call:'release'})],edges:[edge('agent','again'),edge('again','done')]},none);
 const both=withChildRuns({graph:two,blocks:[did('agent','again'),did('again','done')],current:null,numbers:[1,2]},whole(two),[child(1,[did('build','ship'),did('ship','done')]),{record:{block:'again',visit:2},run:{graph:release,blocks:[did('build','ship'),did('ship','done')],current:null}}]);
 assert.deepEqual(both.blocks.map(b=>[b.id,b.nextId]),[['agent__build','agent__ship'],['agent__ship','again__build'],['again__build','again__ship'],['again__ship','done']],'the first run leads into the second');
 // The other run was shown with a run of its own: its blocks already carry that call block's name.
 const top=change(),nested=withSupport({start:'build',mainPath:['build','sign'],blocks:[block('build'),block('sign',{call:'far'})],edges:[edge('build','sign'),edge('sign','done')]},none);
 const far=withSupport({start:'key',mainPath:['key'],blocks:[block('key')],edges:[edge('key','done')]},none);
 const all=inlineCalls(top,id=>id==='release'?nested:far);
 const shown=withChildRuns({graph:top,blocks:[did('act','agent'),did('agent','pin')],current:null,numbers:[1,2]},all,[child(2,[did('build','sign__key'),did('sign__key','done')])]);
 assert.deepEqual(route(shown),[['act','act','agent__build','Agent: Build'],['agent__build','Agent: Build','agent__sign__key','Agent: Sign: Key'],['agent__sign__key','Agent: Sign: Key','pin','Pin']]);
});
