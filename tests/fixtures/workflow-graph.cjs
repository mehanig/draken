// One-block and two-block graphs for execution tests; the shape matches checkGraph's rules.
const block=(id,label,external=false)=>({id,label,instruction:`${label}.`,external});
const edge=(from,to,kind='main',when='')=>({from,to,kind,when,support:0});
module.exports={
 single:()=>({start:'work',tasks:1,mainPath:['work'],blocks:[block('work','Do the work')],edges:[edge('work','done')]}),
 withDelivery:()=>({start:'change',tasks:2,mainPath:['change','publish'],blocks:[block('change','Change and check'),block('publish','Publish',true)],
  edges:[edge('change','publish'),edge('publish','done'),edge('change','change','optional','Checks failed')]}),
};
