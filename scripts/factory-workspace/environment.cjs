const crypto=require('node:crypto');
// The image is any Docker image name, with a tag or a digest. It is written into a Dockerfile and a docker command line,
// so it must be one word that does not start like an option.
const imageName=value=>typeof value==='string'&&value.length<=300&&/^[A-Za-z0-9][A-Za-z0-9./:_@-]*$/.test(value);
function validate(value){
 if(!value||value.schema!==1||Object.keys(value).some(key=>!['schema','image','setup','checks'].includes(key)))throw Error('Unsupported environment definition');
 if(!imageName(value.image))throw Error('The environment needs "image": the name of a Docker image, for example node:22');
 value={...value,setup:value.setup??[],checks:value.checks??[]};
 for(const key of ['setup','checks']){
  if(!Array.isArray(value[key])||value[key].length>12)throw Error('Environment supports at most twelve setup commands and suggested checks');
  for(const command of value[key]){
   if(!command||Object.keys(command).some(k=>!['name','argv','cwd'].includes(k))||typeof command.name!=='string'||!command.name.trim()||command.name.length>160
    ||!Array.isArray(command.argv)||!command.argv.length||command.argv.length>64||command.argv.some(a=>typeof a!=='string'||a.length>8000||a.includes('\0')))throw Error('Invalid environment command');
   if(command.cwd!==undefined&&(typeof command.cwd!=='string'||!/^\.(?:\/[a-zA-Z0-9_.-]+)*$/.test(command.cwd)||command.cwd.split('/').includes('..')))throw Error('Command directory must stay inside the checkout');
  }
 }
 return structuredClone(value);
}
const fingerprint=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
module.exports={validate,fingerprint};
