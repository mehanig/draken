const fs=require('node:fs');
const {workflowLocation}=require('../../dist/factory/location');
const {discoveryFromProposal}=require('../../dist/factory/discovery');
const {sessionPlan}=require('../../dist/factory-enrichment');
function loadBrief(file,repository,commit){
 const original=fs.readFileSync(file,'utf8'),request=JSON.parse(original),p=request.plan;
 if(!p||p.format!=='factory-agent-session-v2'||JSON.stringify(sessionPlan(p.workflow,p.task,p.policy.locationKey,p.enrichment,p.policy.maxCalls))!==JSON.stringify(p))throw Error('Invalid whole-workflow session plan');
 // The host checked the graph and allowed actions when it wrote this brief.
 const graph=request.graph,allow=request.allow;if(!graph||!Array.isArray(allow))throw Error('Workflow graph required');
 const location=workflowLocation(repository),source=request.authorization;
 if(location.kind!=='repository'||(source?.kind!=='discovery'&&location.key!==p.policy.locationKey))throw Error('Workflow belongs to a different repository');
 if(!source||!['operator','discovery'].includes(source.kind))throw Error('Explicit workflow authority required');
 if(source.kind==='discovery'){
  const url=new URL(source.origin);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||!process.env.DRAKEN_FACTORY_TOKEN)throw Error('Authenticated Factory source required');
 }
 const authorize=async signal=>{
  signal?.throwIfAborted();if(fs.readFileSync(file,'utf8')!==original||workflowLocation(repository).key!==location.key)throw Error('Workflow policy or repository changed');
  if(source.kind==='discovery'){
   let before,found;
   for(let i=0;i<50;i++){
    const response=await fetch(new URL('/api/factory'+(before?'?before='+before:''),source.origin),{signal,redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+process.env.DRAKEN_FACTORY_TOKEN}});
    if(!response.ok)throw Error('Workflow source unavailable');const page=await response.json();found=page.proposals.find(v=>v.id===p.workflow.id);if(found||page.nextCursor===null)break;before=page.nextCursor;
   }
   if(!found||found.location.path!==location.path||found.enrichment?.status!=='ready'||JSON.stringify(found.enrichment.value)!==JSON.stringify(p.enrichment)||JSON.stringify(discoveryFromProposal(found))!==JSON.stringify(p.workflow))throw Error('Workflow source changed or permission was revoked');
  }
  signal?.throwIfAborted();
 };
 return {origin:source.kind==='discovery'?source.origin:undefined,sessionDirectory:source.kind==='discovery'?require('node:path').join(require('../../dist/sources/registry').getSourceRoots().pi[0],'draken-factory'):undefined,plan:p,brief:{...p,graph,allow,calls:request.calls||{},repository,locationKey:location.key,commit,...(request.continued?{continued:request.continued}:{}),...(request.parent?{parent:request.parent}:{}),...(typeof request.preface==='string'?{preface:request.preface}:{})},authorize};
}
module.exports={loadBrief};
