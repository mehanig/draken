#!/usr/bin/env node
// Sets the pi version Factory installs into run images: rewrites runtime/factory-pi/package.json and its lockfile.
// Usage: npm run factory:pi -- 1.8.0
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const version=process.argv[2],dir=path.resolve(__dirname,'../runtime/factory-pi');
if(!/^\d+\.\d+\.\d+$/.test(version||'')){console.error('Usage: npm run factory:pi -- <exact pi version, for example 1.8.0>');process.exit(1);}
const file=path.join(dir,'package.json'),manifest=JSON.parse(fs.readFileSync(file,'utf8'));
// Everything else in the manifest (for example security overrides) is kept; review overrides when a new pi no longer needs them.
manifest.dependencies['@earendil-works/pi-coding-agent']=version;
fs.writeFileSync(file,JSON.stringify(manifest,null,2)+'\n');
fs.rmSync(path.join(dir,'package-lock.json'),{force:true});
execFileSync('npm',['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund'],{cwd:dir,stdio:'inherit'});
console.log(`Factory run images now install pi ${version}. Run the Factory tests and one real run before committing.`);
