const fs=require('node:fs'),path=require('node:path');
const {selectedPi}=require('../../dist/pi/runtime');
const {defaultModels}=require('../../dist/sync/models');
// Pi on this machine does two things for a run: it keeps the model login fresh and it finds installed skills.
// The agent itself runs with the pi installed in the run image (runtime/factory-pi).
function sdkConfiguration(){
 const entry=process.env.DRAKEN_FACTORY_PI_SDK;
 if(!entry||!path.isAbsolute(entry))throw Error('Configure DRAKEN_FACTORY_PI_SDK with the dist/index.js of the pi SDK installed on this machine');
 const actual=fs.realpathSync(entry),pkg=JSON.parse(fs.readFileSync(path.resolve(actual,'../../package.json'),'utf8'));
 if(pkg.name!=='@earendil-works/pi-coding-agent')throw Error('DRAKEN_FACTORY_PI_SDK does not point at the pi SDK');
 // The workflow's own model when it names one, otherwise the model configured for every run.
 const model=process.env.DRAKEN_FACTORY_MODEL||defaultModels().final;if(!model||!model.includes('/'))throw Error('Configure the final summarization model as provider/model');
 return {entry:actual,model,agent:selectedPi().agent};
}
/** The login file a run container gets: the provider's current access token and nothing that can renew it.
 * Pi on this machine refreshes the token under its own file lock when it has expired; the refresh token stays here.
 * renewAt is when pi will next refresh, a few minutes before the token stops working. */
async function containerLogin(sdk,agent,provider){
 const authPath=path.join(agent,'auth.json');
 const runtime=await sdk.ModelRuntime.create({authPath,modelsPath:path.join(agent,'models.json'),allowModelNetwork:false});
 await runtime.getAuth(provider);await runtime.settleCredentialWrites?.();
 let stored;try{stored=JSON.parse(fs.readFileSync(authPath,'utf8'))[provider];}catch{}
 if(stored?.type!=='oauth'||typeof stored.access!=='string'||!Number.isFinite(stored.expires))
  throw Error(`Factory runs need "${provider}" signed in to pi with OAuth on this machine (found ${stored?.type?`a "${stored.type}" login`:'no login'}). Sign in with /login in pi, then start the run again.`);
 // Pi in the container must never try to refresh, so its copy does not expire; this host replaces it at renewAt.
 return {login:JSON.stringify({[provider]:{...stored,refresh:'kept-on-the-host',expires:Date.now()+86400000}}),renewAt:stored.expires};
}
/** Skill folders inside the repository, for pi, Claude Code and Codex. */
const PROJECT_SKILLS=['.pi/skills','.claude/skills','.agents/skills','.codex/skills'];
/** Find the skills a workflow uses. Project skills come from the commit the run checks out, so the agent reads them in its own checkout.
 * Others are the skills pi has installed on this machine (global and package skills); those are copied into the container.
 * A missing skill stops the run before it starts. Each entry says where the agent finds the skill; installed ones also say what to copy. */
async function resolveSkills(names,committed,repository,sdk){
 if(!names.length)return new Map();
 const found=new Map();
 for(const name of names)for(const dir of PROJECT_SKILLS){
  if(committed.has(`${dir}/${name}/SKILL.md`)){found.set(name,{folder:`/workspace/repo/${dir}/${name}`,file:'SKILL.md'});break;}
  if(committed.has(`${dir}/${name}.md`)){found.set(name,{folder:`/workspace/repo/${dir}`,file:name+'.md'});break;}
 }
 const rest=names.filter(name=>!found.has(name));
 if(rest.length){
  const loader=new sdk.DefaultResourceLoader({cwd:repository,agentDir:selectedPi().agent});await loader.reload();
  const installed=new Map(loader.getSkills().skills.map(skill=>[skill.name,skill]));
  for(const name of rest){
   const skill=installed.get(name);if(!skill)continue;
   // A skill folder (SKILL.md) is copied whole; a single-file skill is copied alone.
   const whole=path.basename(skill.filePath)==='SKILL.md';
   found.set(name,{folder:'/workspace/skills/'+name,file:path.basename(skill.filePath),copy:whole?skill.baseDir+'/.':skill.filePath});
  }
 }
 const missing=names.filter(name=>!found.has(name));
 if(missing.length)throw Error(`Skill${missing.length>1?'s':''} ${missing.map(n=>`"${n}"`).join(', ')} used by this workflow ${missing.length>1?'are':'is'} not available: install ${missing.length>1?'them':'it'} for pi on this machine or commit ${missing.length>1?'them':'it'} to the repository's ${PROJECT_SKILLS.join(', ')} folder`);
 return new Map(names.map(name=>[name,found.get(name)]));
}
module.exports={sdkConfiguration,resolveSkills,containerLogin};
