const {test,before,after}=require('node:test');
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('@playwright/test');
const root=path.join(__dirname,'../site');
const version=require('../package.json').version,anchor=version.replaceAll('.','');
test('public release copy and documentation match the npm version',()=>{
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 assert.match(version,/^\d+\.\d+\.\d+$/);
 const lock=require('../package-lock.json');assert.equal(lock.version,version);assert.equal(lock.packages[''].version,version);
 require('../scripts/site-release.cjs').validateCopy(version,html);
 assert.ok(html.includes(`Version ${version} / Available on npm`));
 assert.ok(html.includes(`CHANGELOG.md#${anchor}`));
 assert.ok(fs.readFileSync(path.join(__dirname,'../README.md'),'utf8').includes(`**Draken ${version}**`));
 assert.ok(fs.readFileSync(path.join(__dirname,'../SETUP.md'),'utf8').includes(`**Draken ${version}**`));
 assert.ok(fs.readFileSync(path.join(__dirname,'../CHANGELOG.md'),'utf8').startsWith(`# Changelog\n\n## ${version}\n`));
});
const files=new Set(['/index.html','/site.css','/site.js','/carton.css','/img/logo.png','/img/dragon.png','/img/grain.svg','/fonts/anton.woff2','/fonts/rokkitt.woff2','/fonts/sacramento.woff2','/fonts/plex-mono.woff2']);
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
const unwantedGlyphs=/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u20E3\u2190-\u21FF\u2713\u2261\u25A1]/u;
test('public assets use text and CSS instead of emoji and decorative text icons',()=>{
 for(const file of ['index.html','carton.css','site.css','site.js'])assert.doesNotMatch(fs.readFileSync(path.join(root,file),'utf8'),unwantedGlyphs,file);
});
let server,browser,base;
before(async()=>{
 server=http.createServer((req,res)=>{
  const name=req.url==='/'?'/index.html':req.url;
  if(req.method!=='GET'||!files.has(name)){res.writeHead(404).end();return;}
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'");
  res.setHeader('Permissions-Policy','microphone=(), camera=()');
  res.setHeader('Content-Type',types[path.extname(name)]+'; charset=utf-8');
  res.end(fs.readFileSync(path.join(root,name)));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;
 browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close();if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}});
for(const width of [320,390,768,1440])test(`public page at ${width}px: readable layout, honest release notice, no external requests or capture`,async()=>{
 const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce'}),external=[],errors=[],failed=[];
 try{
  page.on('request',request=>{if(new URL(request.url()).origin!==base)external.push(request.url());});
  page.on('pageerror',error=>errors.push(error.message));page.on('response',response=>{if(response.status()>=400)failed.push(response.url());});
  await page.addInitScript(()=>{window.__captures=0;navigator.mediaDevices.getUserMedia=async()=>{window.__captures++;throw Error('No capture allowed');};});
  await page.goto(base);await page.getByRole('heading',{level:1}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.doesNotMatch(await page.locator('body').innerText(),unwantedGlyphs);
  assert.ok((await page.locator('#get-started').innerText()).toLowerCase().includes(`version ${version} / available on npm`));
  assert.doesNotMatch(await page.locator('#get-started').innerText(),/not published|not been published|upcoming release/i);
  assert.equal(await page.locator('#cmd').innerText(),'npm install -g draken\ndraken');
  assert.equal(await page.getByRole('link',{name:`Full ${version} notes`,exact:true}).getAttribute('href'),`https://github.com/mehanig/draken/blob/master/CHANGELOG.md#${anchor}`);
  // What is only on master must say so until npm has it.
  assert.match(await page.locator('#plans .tag').innerText(),/not on npm yet/);
  assert.match(await page.locator('#release-notes').innerText(),/npm has/);
  assert.match(await page.locator('#status').innerText(),/not shown yet/i);
  // The example plan: the third part asks again after the second one, and nothing runs before an approval.
  const part=page.locator('.pi'),state=i=>part.nth(i).locator('.status');
  assert.equal(await state(0).innerText(),'Waits for approval');
  await page.getByRole('button',{name:'Approve all 3 items',exact:true}).click();
  await page.locator('.chg:visible').waitFor({timeout:20000});
  assert.equal(await state(1).innerText(),'Done');assert.equal(await state(2).innerText(),'Waits for approval');
  await page.getByText('Do I need voice or Docker?',{exact:true}).click();
  await page.waitForFunction(()=>/Docker is needed only to run workflows/.test(document.querySelector('.faq details[open]')?.innerText));
  await page.locator('.faq details[open] summary').press('Enter');
  assert.equal(await page.locator('.faq details[open]').count(),0);
  assert.equal(await page.evaluate(()=>window.__captures),0);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.deepEqual(failed,[]);
 }finally{await page.close();}
});
