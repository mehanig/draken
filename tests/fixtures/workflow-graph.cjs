// One-block and two-block graphs for execution tests; the shape matches checkGraph's rules.
const block=(id,label,external=false)=>({id,label,instruction:`${label}.`,external});
const edge=(from,to,kind='main',when='')=>({from,to,kind,when,support:0});
module.exports={
 single:()=>({start:'work',tasks:1,mainPath:['work'],blocks:[block('work','Do the work')],edges:[edge('work','done')]}),
 withDelivery:()=>({start:'change',tasks:2,mainPath:['change','publish'],blocks:[block('change','Change and check'),block('publish','Publish',true)],
  edges:[edge('change','publish'),edge('publish','done'),edge('change','change','optional','Checks failed')]}),

 // look (model) > act (script) > report (model)
 withScript:()=>({start:'look',tasks:0,mainPath:['look','act','report'],blocks:[block('look','Look'),{...block('act','Act',true),script:'12345678/act.mjs'},block('report','Report')],
  edges:[edge('look','act'),edge('act','report'),edge('report','done')]}),

 // look (model) > follow_up (sends an Inbox message) > report (model)
 withStart:()=>({start:'look',tasks:0,mainPath:['look','follow_up','report'],blocks:[block('look','Look'),{...block('follow_up','Start the release',true),start:'Release the new version.'},block('report','Report')],
  edges:[edge('look','follow_up'),edge('follow_up','report'),edge('report','done')]}),
 // look (model) > follow_up (Draken publishes a folder) > report (model)
 withPublish:()=>{const graph=module.exports.withAsk(),{ask,...rest}=graph.blocks[1];graph.blocks[1]={...rest,label:'Publish the site',external:true,publish:'works'};return graph;},
 withAsk:()=>({start:'look',tasks:0,mainPath:['look','follow_up','report'],blocks:[block('look','Look'),{...block('follow_up','Confirm the release'),ask:'May the new version be released?'},block('report','Report')],
  edges:[edge('look','follow_up'),edge('follow_up','report'),edge('report','done')]}),
 // look (model) > release (a run of another workflow in another repository) > report (model); `retry` adds an arrow for a run that did not succeed
 withCall:(retry=false)=>({start:'look',tasks:0,mainPath:['look','release','report'],blocks:[block('look','Look'),{...block('release','Release the agent'),call:'c'.repeat(64)},block('report','Report')],
  edges:[edge('look','release'),edge('release','report'),edge('report','done'),...(retry?[edge('release','look','optional','The release failed for a reason this repository can repair')]:[])]}),
};
