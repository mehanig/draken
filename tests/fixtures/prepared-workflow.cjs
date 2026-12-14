// Prepares a saved workflow's guidance as Enrich in Factory does, with fixed guidance in place of the model's answer.
// A workflow written by hand needs this before it can run, like any workflow.
module.exports=async(id,inputs=[])=>{
 const {readDiscovery}=require('../../dist/factory/discovery'),{prepareEnrichment}=require('../../dist/factory/enrichment'),signal=new AbortController().signal;
 const workflow=await readDiscovery(id,signal),guidance={...require('./workflow-enrichment.cjs')(workflow).guidance,inputs};
 await prepareEnrichment(id,{table:'background_runs',id:0},'fixture',async()=>JSON.stringify(guidance),signal);return id;
};
