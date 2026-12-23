const {test}=require('node:test'),assert=require('node:assert/strict');
const {checkItem,checkPlan,assemble}=require('../dist/plans/check');

const workflows=[{ref:'W1',id:'a'.repeat(64),repository:'/code/app',purpose:'Implement a change',appliesWhen:'A change is asked for',
 inputs:[{name:'behaviour',label:'Behaviour',description:'What to build',required:true},{name:'notes',label:'Notes',description:'Anything else',required:false}],outside:[{id:'open_pr',label:'Open a pull request'},{id:'merge',label:'Merge'}]},
 {ref:'W2',id:'b'.repeat(64),repository:'/code/app',purpose:'Merge and verify',appliesWhen:'A pull request is ready',inputs:[],outside:[{id:'merge',label:'Merge'}]}];
const history=['H'+'1'.repeat(24)];
const item=(key,extra={})=>({key,title:'Add the layer',what:'Adds the layer to the scene so later parts can use it.',decisions:[{choice:'Store the rendered file',instead:'Render again on load',reason:'Renders are not identical.'}],
 workflow:'W1',missing:'',inputs:{behaviour:'A layer exists.'},allow:['open_pr'],dependsOn:[],startsFrom:'',doneWhen:'A pull request is open and its checks pass.',evidence:[{ref:history[0],note:'The earlier decision.'},{ref:'src/scene.ts:40',note:'Where layers are made.'}],...extra});
const plan=(items,extra={})=>({understood:'Add music layers.',notInPlan:['Voiceover changes: not asked for.'],unknown:[],items,...extra});
const one=(extra,expected)=>assert.deepEqual(checkItem(item('layer',extra),workflows,history),expected);

test('a well formed item and plan have no problems',()=>{
 one({},[]);
 assert.deepEqual(checkPlan(plan([item('layer'),item('button',{dependsOn:['layer'],startsFrom:'layer'}),item('merge',{workflow:'W2',inputs:{},allow:['merge'],dependsOn:['layer','button']})]),workflows,history),[]);
 one({decisions:[],evidence:[],inputs:{behaviour:'x',notes:'y'},allow:[]},[]);
});
test('an item names a saved workflow, gives only its inputs with every required one, and allows only its outside actions',()=>{
 one({workflow:'W9'},['item layer: workflow W9 is not one of the saved workflows that were given']);
 one({inputs:{behaviour:'x',extra:'y'}},['item layer: workflow W1 has no input extra']);
 one({inputs:{}},['item layer: workflow W1 needs a value for its input behaviour']);
 one({inputs:{behaviour:'   '}},['item layer: workflow W1 needs a value for its input behaviour']);
 one({inputs:{behaviour:'x',notes:'n'.repeat(2001)}},['item layer: input notes is longer than 2,000 characters']);
 one({inputs:{behaviour:'b'.repeat(1900),notes:'n'.repeat(1900)}},['item layer: the inputs together are longer than 3,000 characters; say less, or split the item']);
 one({allow:['open_pr','deploy']},['item layer: workflow W1 has no outside action deploy']);
 one({workflow:'W2',inputs:{},allow:['open_pr']},['item layer: workflow W2 has no outside action open_pr']);
 one({allow:['open_pr','open_pr']},['item layer: allow must be a list of outside action ids, each once']);one({allow:[7]},['item layer: allow must be a list of outside action ids, each once']);one({allow:'open_pr'},['item layer: allow must be a list of outside action ids, each once']);
 one({inputs:{behaviour:7}},['item layer: inputs must be an object of text values']);
 one({inputs:['x']},['item layer: inputs must be an object of text values']);
 one({workflow:7},['item layer: workflow and missing must be text']);
 one({missing:'A deploy workflow'},['item layer: an item with a workflow leaves missing empty']);
});
test('a part that no saved workflow can do says what is missing and carries nothing to run',()=>{
 one({workflow:'',missing:'A workflow that publishes the documentation site.',inputs:{},allow:[]},[]);
 one({workflow:'',missing:'',inputs:{},allow:[]},['item layer: an item without a workflow must say in missing what workflow is needed']);
 one({workflow:'',missing:'A workflow.',inputs:{behaviour:'x'},allow:[]},['item layer: an item without a workflow has no inputs and allows nothing']);
 one({workflow:'',missing:'A workflow.',inputs:{},allow:['open_pr']},['item layer: an item without a workflow has no inputs and allows nothing']);
});
test('every decision says what was chosen, what was not, and why; texts and evidence are checked',()=>{
 one({decisions:[{choice:'A',instead:'B',reason:''}]},['item layer: decision 1 has no reason']);
 one({decisions:[{choice:'A',instead:'B'}]},['item layer: decision 1 has no reason']);
 one({decisions:[{choice:'A',instead:'B',reason:'C'},{choice:'A',instead:'',reason:'C'}]},['item layer: decision 2 needs choice and instead: what was chosen and what was not']);
 one({decisions:[{choice:'',instead:'B',reason:'C'}]},['item layer: decision 1 needs choice and instead: what was chosen and what was not']);
 one({decisions:[{choice:'A',instead:'B',reason:'C',extra:1}]},['item layer: decision 1 needs choice and instead: what was chosen and what was not']);
 one({decisions:'none'},['item layer: decisions must be a list (empty when no choice was made)']);
 one({title:''},['item layer: title must be 1 to 120 characters']);one({title:'t'.repeat(121)},['item layer: title must be 1 to 120 characters']);
 one({what:' '},['item layer: what must say what this part does and why, in 1 to 2,000 characters']);
 one({doneWhen:undefined},['item layer: doneWhen must say how a person can tell it worked, in 1 to 1,000 characters']);
 one({evidence:[{ref:'H'+'2'.repeat(24),note:'x'}]},[`item layer: evidence H${'2'.repeat(24)} is not one of the history references that were given`]);
 one({evidence:[{ref:'src/a.ts',note:''}]},['item layer: evidence must be a list of { ref, note }: a history reference or a place in the code, and what it shows']);
 one({evidence:[{ref:'src/a.ts'}]},['item layer: evidence must be a list of { ref, note }: a history reference or a place in the code, and what it shows']);
 for(const entry of [{ref:'',note:'x'},{ref:'src/a.ts',note:'x',extra:1},'src/a.ts'])one({evidence:[entry]},['item layer: evidence must be a list of { ref, note }: a history reference or a place in the code, and what it shows']);
 one({evidence:'none'},['item layer: evidence must be a list of { ref, note }: a history reference or a place in the code, and what it shows']);
 one({startsFrom:null},['item layer: startsFrom must be "" (the default branch) or the key of an earlier item']);
 for(const dependsOn of [['a','a'],[7],undefined,'a'])one({dependsOn},['item layer: dependsOn must be a list of item keys, each once (empty when it depends on nothing)']);
 // An item that has only its key is told everything it lacks, and nothing breaks.
 assert.equal(checkItem({key:'bare'},workflows,history).length,8);assert.deepEqual(checkPlan(plan([{key:'bare'}]),workflows,history),checkItem({key:'bare'},workflows,history));
 assert.deepEqual(checkItem({...item('layer'),extra:1},workflows,history),['an item is an object with only these fields: key, title, what, decisions, workflow, missing, inputs, allow, dependsOn, startsFrom, doneWhen, evidence, images']);
 for(const key of ['Layer','1st','has space','',7,'k'.repeat(41)])assert.deepEqual(checkItem(item(key),workflows,history),['key must be a short name of lower-case letters, digits and hyphens that starts with a letter'],String(key));
 assert.deepEqual(checkItem(item('k'.repeat(40)),workflows,history),[]);assert.deepEqual(checkItem(null,workflows,history).length,1);
 // Several problems of one item are all said.
 assert.equal(checkItem(item('layer',{title:'',what:'',allow:['x']}),workflows,history).length,3);
});
test('an item can name pictures: plain image file names with what they show; the files must exist when they are checked',()=>{
 const form=['item layer: images must be a list of { file, caption }: a .png, .jpg or .webp file name in lower-case letters, digits and hyphens, and what the picture shows'];
 one({images:[]},[]);one({images:[{file:'pi-panel.png',caption:'The panel with the new button.'},{file:'a.webp',caption:'x'},{file:'b2.jpg',caption:'x'},{file:'c.jpeg',caption:'x'}]},[]);
 for(const images of ['a.png',[{file:'a.png'}],[{file:'a.png',caption:''}],[{file:'a.png',caption:'x',extra:1}],['a.png'],[{file:'../a.png',caption:'x'}],[{file:'folder/a.png',caption:'x'}],[{file:'A.png',caption:'x'}],[{file:'a.gif',caption:'x'}],[{file:'a.png.exe',caption:'x'}],
  [{file:'.png',caption:'x'}],[{file:'a png.png',caption:'x'}],[{file:7,caption:'x'}],[{file:'a.png',caption:'c'.repeat(301)}],[{file:'a.png',caption:'ok'},{file:'b.txt',caption:'x'}]])one({images},form);
 // Given the files that exist, a picture that is not among them is said by name.
 const item2=item('layer',{images:[{file:'a.png',caption:'x'},{file:'b.png',caption:'y'}]});
 assert.deepEqual(checkItem(item2,workflows,history,['a.png','b.png','c.png']),[]);assert.deepEqual(checkItem(item2,workflows,history,['a.png']),['item layer: the picture b.png is not in the images folder']);
 assert.deepEqual(checkItem(item2,workflows,history,[]),['item layer: the picture a.png is not in the images folder','item layer: the picture b.png is not in the images folder']);
 assert.deepEqual(checkPlan(plan([item('a'),item2]),workflows,history,['b.png']),['item layer: the picture a.png is not in the images folder'],'a plan\'s check passes the files on');
 assert.deepEqual(checkPlan(plan([item2]),workflows,history),[],'without the list of files only the names are checked');
 const {imageName}=require('../dist/plans/check');assert.deepEqual(['a.png','a-1.webp','0.jpg','x'.repeat(80)+'.png','x'.repeat(81)+'.png','-a.png','a.PNG',undefined].map(imageName),[true,true,true,true,false,false,false,false]);
});
test('an item whose work has started is checked for its form only: its workflow may have changed or be gone since it ran',()=>{
 // The workflow renamed its input and dropped an action after these items ran.
 const ran=item('layer',{inputs:{old_name:'x'},allow:['gone']}),missing=item('button',{workflow:'W9',dependsOn:['layer']});
 assert.deepEqual(checkPlan(plan([ran,missing]),workflows,history).length,4);
 assert.deepEqual(checkPlan(plan([ran,missing]),workflows,history,undefined,['layer','button']),[]);
 assert.deepEqual(checkPlan(plan([ran,missing]),workflows,history,undefined,['layer']),['item button: workflow W9 is not one of the saved workflows that were given'],'an item that has not started is checked in full');
 assert.deepEqual(checkItem(item('layer',{title:'',inputs:{old_name:'x'}}),workflows,history,undefined,true),['item layer: title must be 1 to 120 characters'],'its form is still checked');
 assert.deepEqual(checkPlan(plan([ran,item('next',{dependsOn:['zz']})]),workflows,history,undefined,['layer']),['item next: depends on zz, which is not an earlier item']);
});
test('a plan has at least one item, each key once, and an item depends only on earlier items',()=>{
 const check=(value,expected)=>assert.deepEqual(checkPlan(value,workflows,history),expected);
 check(plan([]),['a plan needs at least one item']);check(plan('none'),['a plan needs at least one item']);
 check({...plan([item('a')]),extra:1},['a plan is an object with only these fields: understood, notInPlan, unknown, items']);
 check(plan([item('a')],{understood:''}),['understood must say the request as you understood it, in 1 to 4,000 characters']);
 check(plan([item('a')],{notInPlan:'x'}),['notInPlan must be a list of short texts (empty when nothing was left out)']);
 check(plan([item('a')],{unknown:['']}),['unknown must be a list of short texts (empty when nothing stayed unknown)']);
 check(plan([],{understood:''}),['understood must say the request as you understood it, in 1 to 4,000 characters','a plan needs at least one item']);
 check(plan([item('a'),item('a')]),['item a: another item has this key']);
 check(plan([item('a',{dependsOn:['b']}),item('b')]),['item a: depends on b, which is not an earlier item']);
 check(plan([item('a',{dependsOn:['a']})]),['item a: depends on a, which is not an earlier item']);
 check(plan([item('a'),item('b',{dependsOn:['zz']})]),['item b: depends on zz, which is not an earlier item']);
 check(plan([item('a'),item('b',{startsFrom:'a'})]),['item b: starts from a, so it must also depend on it']);
 check(plan([item('a'),item('b',{dependsOn:['a'],startsFrom:'a'})]),[]);
 // The problems of an item are said with the plan's; an item whose key is bad takes no part in the order checks.
 check(plan([item('a',{title:''}),item('Bad'),item('c',{dependsOn:['a']})]),['item a: title must be 1 to 120 characters','key must be a short name of lower-case letters, digits and hyphens that starts with a letter']);
 check(plan([item('Bad'),item('c',{dependsOn:['Bad']})]),['key must be a short name of lower-case letters, digits and hyphens that starts with a letter','item c: depends on Bad, which is not an earlier item']);
 check(plan([null,item('a')]),['an item is an object with only these fields: key, title, what, decisions, workflow, missing, inputs, allow, dependsOn, startsFrom, doneWhen, evidence, images']);
 check(plan([{...item('a'),extra:1},item('b')]),['an item is an object with only these fields: key, title, what, decisions, workflow, missing, inputs, allow, dependsOn, startsFrom, doneWhen, evidence, images']);
});
test('the plan a research run wrote as files is put together in the order plan.json names',()=>{
 const files={'plan.json':JSON.stringify({understood:'U',notInPlan:[],unknown:['x'],items:['layer-2','a']}),'items/a.json':JSON.stringify(item('a')),'items/layer-2.json':JSON.stringify(item('layer-2'))};
 const read=from=>name=>from[name];
 const made=assemble(read(files));assert.deepEqual(made.problems,[]);assert.deepEqual(made.plan,{understood:'U',notInPlan:[],unknown:['x'],items:[item('layer-2'),item('a')]});
 assert.deepEqual(assemble(read({})),{problems:['plan.json is missing']});
 assert.deepEqual(assemble(read({'plan.json':'{'})),{problems:['plan.json is not valid JSON']});
 assert.deepEqual(assemble(read({...files,'items/a.json':undefined})),{problems:['items/a.json is missing']});
 assert.deepEqual(assemble(read({...files,'items/layer-2.json':'nope'})),{problems:['items/layer-2.json is not valid JSON']});
 const form=["plan.json is an object with understood, notInPlan, unknown and items; items is the list of item keys in the plan's order"];
 for(const head of [{understood:'U',notInPlan:[],unknown:[],items:[item('a')]},{understood:'U',notInPlan:[],unknown:[],items:['../a']},{understood:'U',notInPlan:[],unknown:[],items:['a/../../x']},{understood:'U',notInPlan:[],unknown:[],items:['a',7]},{understood:'U',notInPlan:[],unknown:[],items:['a','B']},{understood:'U',notInPlan:[],unknown:[],items:'a'},{understood:'U',notInPlan:[],unknown:[],items:['a'],extra:1},[] ])
  assert.deepEqual(assemble(read({...files,'plan.json':JSON.stringify(head)})),{problems:form});
});
