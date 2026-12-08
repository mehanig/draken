// The stand-in pi set up the way Factory uses pi: one copy as "pi on this machine" (login and skill lookups),
// one as the runtime folder installed into run images, plus a signed-in agent folder. Returns the environment settings for a run.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
module.exports=function standInPi(root){
 const sdk=path.join(root,'host-sdk'),runtime=path.join(root,'image-pi'),agent=path.join(root,'agent');
 const copy=dir=>{fs.mkdirSync(path.join(dir,'dist'),{recursive:true});fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({name:'@earendil-works/pi-coding-agent',version:'0.0.0-fixture',type:'module'}));fs.copyFileSync(path.join(__dirname,'factory-agent-sdk.mjs'),path.join(dir,'dist/index.js'));};
 copy(sdk);copy(path.join(runtime,'sdk'));
 // A name of its own, so this test builds its own image with the stand-in pi and can remove it afterwards.
 fs.writeFileSync(path.join(runtime,'package.json'),JSON.stringify({name:'fixture-factory-pi-'+path.basename(root).toLowerCase().replace(/[^a-z0-9-]/g,''),version:'1.0.0',private:true,dependencies:{'@earendil-works/pi-coding-agent':'file:./sdk'}}));
 cp.execFileSync('npm',['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund'],{cwd:runtime,stdio:'pipe'});
 fs.mkdirSync(agent,{recursive:true});fs.writeFileSync(path.join(agent,'auth.json'),JSON.stringify({fixture:{type:'oauth',access:'fixture-access-1',refresh:'fixture-refresh-secret-1',expires:Date.now()+3600000}}));
 return {agent,env:{DRAKEN_FACTORY_PI_SDK:path.join(sdk,'dist/index.js'),DRAKEN_FACTORY_PI_RUNTIME:runtime,PI_CODING_AGENT_DIR:agent,DRAKEN_PI_FINAL_MODEL:'fixture/test'}};
};
