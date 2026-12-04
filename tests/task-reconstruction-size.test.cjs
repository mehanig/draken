const {test}=require('node:test'),assert=require('node:assert/strict');
const {reconstructionEvidence}=require('../dist/workflow-learning');
test('task reconstruction sends labelled excerpts rather than entire original logs',()=>{
 const records=Array.from({length:306},(_,i)=>({ref:'R'+i,sessionId:'session',sequence:i,at:'2026-11-22T00:00:00Z',role:i===300?'user':'assistant',text:'Beginning '+('x'.repeat(20000))+' end.'}));
 const result=reconstructionEvidence({refs:['R1'],coverage:{triggerRefs:['R300'],outcomeRefs:['R305'],gaps:[]},stages:[]},records);
 assert.equal(result.records.length,12);assert.equal(result.omittedRecords,294);assert.deepEqual(result.records.slice(0,2).map(r=>r.ref),['R300','R305']);
 assert.ok(result.records.every(r=>r.clipped&&r.text.includes('[Middle omitted]')&&r.text.startsWith('Beginning')&&r.text.endsWith('end.')));
 assert.ok(JSON.stringify(result).length<27000);assert.ok(records.every(r=>r.text.length>20000));
});
test('short excerpt lists prefer the request and the fragment\'s own report over tool output',()=>{
 const rec=(ref,role,text)=>({ref,sessionId:'s',sequence:Number(ref.slice(1)),at:'2026-12-01T00:00:00Z',role,text});
 const records=[rec('R1','assistant','Earlier answer about another task.'),rec('R2','user','Build the architecture page.'),rec('R3','toolResult','ls output'),rec('R4','assistant','Tool requested: bash {}'),rec('R5','assistant','Page written and served.'),rec('R6','toolResult','curl 200')];
 const fragment={refs:['R2','R3','R4','R5','R6'],coverage:{triggerRefs:['R2'],outcomeRefs:['R6'],gaps:[]},stages:[]};
 assert.deepEqual(reconstructionEvidence(fragment,records,400,2).records.map(r=>r.ref),['R2','R5'],'request + own report, not tool output or another task\'s answer');
});
