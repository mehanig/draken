const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const emit=value=>process.stdout.write(JSON.stringify(value)+'\n');
// A setup step can install a command-line tool into $HOME/bin; that folder comes first on PATH for setup and for the agent.
process.env.PATH=`${process.env.HOME}/bin:${process.env.PATH}`;
// The repository's pack: a read-only file from the host. Its size is whatever the repository's is.
const PACK='/factory/source.pack';
/** Run a command. `input` is text for its standard input, or {file} to read it from a file. `untimed` is for the steps whose time
 * grows with the repository (reading its pack, writing its files); the host ends the whole checkout if it takes too long. */
function command(argv,cwd,input,untimed=false){return new Promise(resolve=>{
 const fromFile=input&&typeof input==='object'&&input.file?fs.openSync(input.file,'r'):undefined;
 const child=spawn(argv[0],argv.slice(1),{cwd,detached:true,env:{...process.env,GIT_TERMINAL_PROMPT:'0'},stdio:[fromFile??'pipe','pipe','pipe']});
 if(fromFile!==undefined)fs.closeSync(fromFile);
 let stdout='',stderr='',reason='';const stop=why=>{reason=why;try{process.kill(-child.pid,'SIGKILL');}catch{}};
 const timer=untimed?undefined:setTimeout(()=>stop('Command exceeded four minutes'),240000);
 child.stdout.on('data',v=>{stdout+=v;if(stdout.length>2_000_000)stop('Command output limit reached');});child.stderr.on('data',v=>{stderr+=v;if(stderr.length>2_000_000)stop('Command output limit reached');});
 if(fromFile===undefined){child.stdin.on('error',()=>{});child.stdin.end(input);}
 child.on('error',error=>{clearTimeout(timer);resolve({code:1,stdout,stderr: error.message});});
 child.on('close',code=>{clearTimeout(timer);resolve({code:code??1,stdout:stdout.slice(0,2_000_000),stderr:stderr.slice(0,2_000_000),reason});});
});}
async function checked(argv,cwd,input,untimed){const result=await command(argv,cwd,input,untimed);if(result.code!==0)throw Error(`${argv[0]} failed: ${result.stderr||result.reason}`);return result.stdout;}
async function main(request){
 const root=request.exportOnly?'/tmp/baseline':'/workspace/repo';fs.mkdirSync(root,{recursive:true});fs.mkdirSync('/tmp/home',{recursive:true});
 if(!request.exportOnly)emit({type:'stage-started',name:'Check out repository'});
 await checked(['git','init','--quiet',`--object-format=${request.objectFormat}`,root],'/workspace');
 if(request.exportOnly){
  // Collecting the changes needs the commit's objects only to compare with. The pack is used where it is, with an index
  // written beside a link to it, so the temporary folder does not have to hold a copy of the repository.
  const link=path.join(root,'.git/objects/pack/pack-source.pack');fs.symlinkSync(PACK,link);
  await checked(['git','index-pack','-o',link.replace(/\.pack$/,'.idx'),link],root,undefined,true);
 }else await checked(['git','index-pack','--stdin'],root,{file:PACK},true);
 if(request.shallow)fs.writeFileSync(path.join(root,'.git/shallow'),request.shallow);
 await checked(['git','update-ref','refs/heads/factory-task',request.commit],root);
 await checked(['git','symbolic-ref','HEAD','refs/heads/factory-task'],root);
 // Collecting the changes compares the run's files with the commit; it needs no second copy of the files.
 if(!request.exportOnly)await checked(['git','-c','core.hooksPath=/dev/null','checkout','--force','HEAD'],root,undefined,true);
 const head=(await checked(['git','rev-parse','HEAD'],root)).trim();if(head!==request.commit)throw Error('Checkout commit differs from the requested snapshot');
 await checked(['git','config','user.name','Draken Factory'],root);await checked(['git','config','user.email','factory@localhost'],root);
 if(request.remote)await checked(['git','remote','add','origin',request.remote],root);
 if(!request.exportOnly)emit({type:'stage-result',name:'Check out repository',code:0,commit:head});
 if(request.exportOnly){
  const git=['git','--git-dir='+root+'/.git','--work-tree=/workspace/repo','-c','core.hooksPath=/dev/null'];
  // The run's files are compared with the commit directly. New files are only listed (not stored), so nothing the size of
  // the repository is written here: staging every file would store a second copy of each in the temporary folder.
  await checked([...git,'read-tree',request.commit],root);
  await checked([...git,'add','--intent-to-add','--all'],root,undefined,true);
  // The changes are this container's whole output: Git writes them straight to it, so their size is not held or limited here.
  const code=await new Promise(done=>spawn(git[0],[...git.slice(1),'diff','--binary',request.commit,'--'],{cwd:root,stdio:['ignore','inherit','inherit']}).on('error',()=>done(1)).on('close',done));
  if(code!==0)throw Error('git diff failed');return;
 }
 if(request.changes){
  // The previous run of the same request left these uncommitted changes; this run continues from them.
  emit({type:'stage-started',name:"Apply the previous run's changes"});
  const applied=await command(['git','apply','--binary','--whitespace=nowarn','/factory/continue.patch'],root,undefined,true);
  emit({type:'stage-result',name:"Apply the previous run's changes",...applied});
  if(applied.code!==0)throw Error(`The previous run's changes no longer apply to ${request.commit.slice(0,12)}: ${(applied.stderr||applied.reason).trim().slice(0,500)}`);
 }
 for(const step of request.environment.setup){
  const cwd=fs.realpathSync(path.resolve(root,step.cwd||'.'));if(cwd!==root&&!cwd.startsWith(root+'/'))throw Error('Command directory escapes checkout');
  emit({type:'stage-started',name:step.name,phase:'setup'});
  const result=await command(step.argv,cwd);emit({type:'stage-result',name:step.name,phase:'setup',...result});
  if(result.code!==0||result.reason){process.exitCode=1;return;}
 }
}
let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',part=>{input+=part;if(input.length>180_000_000)process.exit(2);});
// While collecting changes the output is the patch itself, so an error there goes to the error stream.
process.stdin.on('end',()=>{const request=JSON.parse(input);main(request).catch(error=>{if(request.exportOnly)process.stderr.write(error.message+'\n');else emit({type:'error',message:error.message});process.exitCode=1;});});
