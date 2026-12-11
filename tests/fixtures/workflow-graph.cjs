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
 withAsk:()=>({start:'look',tasks:0,mainPath:['look','follow_up','report'],blocks:[block('look','Look'),{...block('follow_up','Confirm the release'),ask:'May the new version be released?'},block('report','Report')],
  edges:[edge('look','follow_up'),edge('follow_up','report'),edge('report','done')]}),
};
