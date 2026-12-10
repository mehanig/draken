const {test,beforeEach,afterEach}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),http=require('node:http'),{randomUUID}=require('node:crypto'),{spawn}=require('node:child_process');
const {rememberServer,serverTarget}=require('../dist/server-state');
let root,saved;
beforeEach(()=>{saved={...process.env};root=fs.mkdtempSync(path.join(os.tmpdir(),'draken-server-status-'));process.env={HOME:root,PATH:path.dirname(process.execPath)+path.delimiter+'/usr/bin',DRAKEN_DATA_DIR:path.join(root,'state')};fs.mkdirSync(process.env.DRAKEN_DATA_DIR);});
afterEach(()=>{process.env=saved;fs.rmSync(root,{recursive:true,force:true});});
const record=()=>path.join(process.env.DRAKEN_DATA_DIR,'server-state.json');
const cli=path.resolve(__dirname,'../dist/cli.js');
function command(args,env=process.env){return new Promise((resolve,reject)=>{const child=spawn(process.execPath,[cli,...args],{env,cwd:root,stdio:['ignore','pipe','pipe']});let out='',err='';const timer=setTimeout(()=>child.kill('SIGKILL'),15000);child.stdout.on('data',v=>out+=v);child.stderr.on('data',v=>err+=v);child.once('error',reject);child.once('close',code=>{clearTimeout(timer);resolve({code,out,err});});});}

test('saved bind address replaces localhost guessing, prefers HTTPS for opening and contains no credentials',()=>{
 const instance=randomUUID();rememberServer(instance,{address:'192.0.2.45',port:40333},{address:'192.0.2.45',port:44433});
 assert.deepEqual(serverTarget(),{url:'http://192.0.2.45:40333',open:'https://192.0.2.45:44433',instance});
 assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(record(),'utf8'))).sort(),['http_url','https_url','instance','pid','started_at','version']);
 if(process.platform!=='win32')assert.equal(fs.statSync(record()).mode&0o777,0o600);
 process.env.DRAKEN_PORT='41234';assert.deepEqual(serverTarget(),{url:'http://192.0.2.45:41234',open:'http://192.0.2.45:41234',instance:undefined});
 process.env.DRAKEN_HOST='localhost';assert.equal(serverTarget().url,'http://localhost:41234');
});

test('wildcard IPv4/IPv6 binds become usable loopback targets; absent records preserve legacy defaults',()=>{
 assert.equal(serverTarget().url,'http://127.0.0.1:40333');assert.equal(fs.existsSync(record()),false);
 rememberServer(randomUUID(),{address:'0.0.0.0',port:40333});assert.equal(serverTarget().url,'http://127.0.0.1:40333');
 rememberServer(randomUUID(),{address:'::',port:40333},{address:'::',port:44433});assert.equal(serverTarget().url,'http://[::1]:40333');assert.equal(serverTarget().open,'https://[::1]:44433');
 process.env.DRAKEN_PORT='0';assert.throws(()=>serverTarget(),/Invalid status port/);
});

test('corrupt, oversized, symlinked and non-origin records fail visibly rather than probing arbitrary paths',()=>{
 const instance=randomUUID();rememberServer(instance,{address:'127.0.0.1',port:40333});const original=JSON.parse(fs.readFileSync(record(),'utf8'));
 for(const body of ['synthetic secret that must not appear','x'.repeat(4097),JSON.stringify({...original,http_url:'http://127.0.0.1:40333/private?token=synthetic'}),JSON.stringify({...original,instance:[instance]}),JSON.stringify({...original,http_url:'file:///etc/passwd'})]){
  fs.writeFileSync(record(),body);assert.throws(()=>serverTarget(),error=>/saved server address is invalid/.test(error.message)&&!error.message.includes('synthetic secret'));
 }
 fs.unlinkSync(record());const outside=path.join(root,'outside.json');fs.writeFileSync(outside,JSON.stringify(original));fs.symlinkSync(outside,record());assert.throws(()=>serverTarget(),/saved server address is invalid/);
 process.env.DRAKEN_HOST='127.0.0.1';process.env.DRAKEN_PORT='40333';assert.equal(serverTarget().url,'http://127.0.0.1:40333','explicit operator override remains usable');
});

test('a data directory has one server owner across different listening ports, until shutdown', async () => {
 const freePort=()=>new Promise(resolve=>{const s=net.createServer().listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(()=>resolve(port));});});
 const port=await freePort();
 const env={...process.env,DRAKEN_NO_AUTH:'true',DRAKEN_HOST:'127.0.0.1',DRAKEN_PORT:String(port)};
 let child,closed,db;
 const start=async configuration=>{
  child=spawn(process.execPath,[cli],{env:configuration,cwd:root,stdio:['ignore','pipe','pipe']});
  closed=new Promise(resolve=>child.once('close',resolve));let out='',err='';child.stdout.on('data',v=>out+=v);child.stderr.on('data',v=>err+=v);
  for(let i=0;i<150&&!out.includes('Draken sync running');i++){if(child.exitCode!==null)throw Error(err);await new Promise(resolve=>setTimeout(resolve,30));}
  assert.match(out,/Draken sync running/,err);
 };
 const stop=async()=>{if(child){child.kill('SIGTERM');await closed;child=undefined;}};
 try {
  await start(env);
  // Choose the second port only after the first is bound: two released
  // ephemeral reservations can otherwise return the same port.
  const otherPort=await freePort();assert.notEqual(otherPort,port);
  db=new(require('better-sqlite3'))(path.join(env.DRAKEN_DATA_DIR,'draken.db'));
  const at='2026-01-01T00:00:00.000Z';
  const id=Number(db.prepare('INSERT INTO syncs(created_at,snapshot_at) VALUES(?,?)').run(at,at).lastInsertRowid);
  db.prepare("INSERT INTO sync_runs(sync_id,summary_model,final_model,max_invocations,total_entries,started_at) VALUES(?,'test/cheap','test/final',2,0,?)").run(id,at);
  db.prepare("INSERT INTO live_calls(id,sync_id,started_at) VALUES('synthetic-active',?,?)").run(id,at);
  const before=fs.readFileSync(record());
  const duplicate=await command([],{...env,DRAKEN_PORT:String(otherPort)});
  assert.equal(duplicate.code,1,duplicate.err);assert.match(duplicate.err,/owns this data directory/);
  assert.deepEqual(fs.readFileSync(record()),before);
  assert.equal(db.prepare('SELECT status FROM sync_runs WHERE sync_id=?').get(id).status,'running');
  assert.equal(db.prepare("SELECT status FROM live_calls WHERE id='synthetic-active'").get().status,'active');
  assert.equal((await command(['status'],env)).code,0,'the original server remains responsive');
  db.close();db=undefined;await stop();
  await start({...env,DRAKEN_PORT:String(otherPort)});
  assert.notEqual(fs.readFileSync(record(),'utf8'),before.toString());
  assert.equal((await command(['status'],{...env,DRAKEN_PORT:String(otherPort)})).code,0);
 } finally {db?.close();await stop();}
});

test('bare CLI discovers a non-default authenticated bind, rejects stale/wrong instances, and follows restart',async()=>{
 const port=await new Promise(resolve=>{const s=net.createServer().listen(0,'127.0.0.2',()=>{const n=s.address().port;s.close(()=>resolve(n));});});
 const env={...process.env,DRAKEN_HOST:'127.0.0.2',DRAKEN_PORT:String(port),DRAKEN_NO_AUTH:'false',DRAKEN_USERNAME:'synthetic',DRAKEN_PASSWORD:'synthetic',DRAKEN_JWT_SECRET:'synthetic-local-status-test-only'};
 let child,closed,fake;
 const stop=async()=>{if(child){child.kill('SIGTERM');await closed;child=undefined;}};
 const start=async()=>{child=spawn(process.execPath,[cli],{env,cwd:root,stdio:['ignore','pipe','pipe']});closed=new Promise(resolve=>child.once('exit',resolve));let text='',error='';child.stdout.on('data',v=>text+=v);child.stderr.on('data',v=>error+=v);for(let n=0;n<150&&!text.includes('Draken sync running');n++){if(child.exitCode!==null)throw Error(error);await new Promise(resolve=>setTimeout(resolve,30));}assert.match(text,/Draken sync running/);};
 try{
  await start();const first=JSON.parse(fs.readFileSync(record(),'utf8'));let status=await command(['status']);assert.equal(status.code,0,status.err);assert.match(status.out,new RegExp(`127\\.0\\.0\\.2:${port}`));assert.match(status.out,/saved server instance/);
  const before=fs.readFileSync(record());const duplicate=await command([],env);assert.equal(duplicate.code,1);assert.deepEqual(fs.readFileSync(record()),before,'failed duplicate must not overwrite the active identity');
  await stop();assert.equal((await command(['status'])).code,1,'a retained record does not prove liveness');
  fake=http.createServer((_req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({application:'draken',instance:randomUUID()}));}).listen(port,'127.0.0.2');await new Promise(resolve=>fake.once('listening',resolve));
  assert.equal((await command(['status'])).code,1,'an unrelated Draken response cannot confirm this data directory');await new Promise(resolve=>fake.close(resolve));fake=undefined;
  await start();assert.notEqual(JSON.parse(fs.readFileSync(record(),'utf8')).instance,first.instance);status=await command(['status']);assert.equal(status.code,0,status.err);
 }finally{await stop();if(fake)await new Promise(resolve=>fake.close(resolve));}
});

test('several listed addresses each answer on both ports; status uses the first; a listed address that cannot bind stops the start',async()=>{
 const free=()=>new Promise(resolve=>{const s=net.createServer().listen(0,'127.0.0.2',()=>{const n=s.address().port;s.close(()=>resolve(n));});});
 const port=await free(),httpsPort=await free(),tlsDir=path.join(root,'tls');
 require('node:child_process').execFileSync(process.execPath,[path.resolve(__dirname,'../voice/tls.mjs'),'--host','127.0.0.2'],{env:{...process.env,PATH:saved.PATH,DRAKEN_TLS_DIR:tlsDir}});
 const tls={DRAKEN_HTTPS_PORT:String(httpsPort),DRAKEN_TLS_CERT:path.join(tlsDir,'draken-server.crt'),DRAKEN_TLS_KEY:path.join(tlsDir,'draken-server.key')};
 const env={...process.env,...tls,DRAKEN_HOST:'127.0.0.2, 127.0.0.3',DRAKEN_PORT:String(port),DRAKEN_NO_AUTH:'false',DRAKEN_USERNAME:'synthetic',DRAKEN_PASSWORD:'synthetic',DRAKEN_JWT_SECRET:'synthetic-local-status-test-only'};
 const run=runEnv=>{const child=spawn(process.execPath,[cli],{env:runEnv,cwd:root,stdio:['ignore','pipe','pipe']});const state={child,text:'',error:''};state.closed=new Promise(resolve=>child.once('exit',resolve));child.stdout.on('data',v=>state.text+=v);child.stderr.on('data',v=>state.error+=v);return state;};
 const get=(host,secure)=>new Promise((resolve,reject)=>(secure?require('node:https'):http).get({host,port:secure?httpsPort:port,path:'/api/auth/status',rejectUnauthorized:false},res=>{res.resume();res.once('end',()=>resolve(res.statusCode));}).once('error',reject));
 const server=run(env);
 try{
  for(let n=0;n<150&&!server.text.includes('Draken sync running');n++){if(server.child.exitCode!==null)throw Error(server.error);await new Promise(resolve=>setTimeout(resolve,30));}
  assert.match(server.text,new RegExp(`http://127\\.0\\.0\\.2:${port}, http://127\\.0\\.0\\.3:${port}`));
  for(const host of ['127.0.0.2','127.0.0.3']){assert.equal(await get(host),200);assert.equal(await get(host,true),200);}
  await assert.rejects(get('127.0.0.1'),/ECONNREFUSED/,'an address that is not listed is not served');
  assert.equal(new URL(JSON.parse(fs.readFileSync(record(),'utf8')).http_url).hostname,'127.0.0.2');
  let status=await command(['status']);assert.equal(status.code,0,status.err);
  status=await command(['status'],env);assert.equal(status.code,0,status.err);assert.match(status.out,new RegExp(`127\\.0\\.0\\.2:${port}`));
 }finally{server.child.kill('SIGTERM');await server.closed;}
 const failed=run({...env,DRAKEN_HOST:'127.0.0.2,192.0.2.77'});
 assert.equal(await failed.closed,1);assert.match(failed.error,/could not listen \(EADDRNOTAVAIL\)/);
});
