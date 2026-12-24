(function(){
var $=function(s,r){return (r||document).querySelector(s)},$$=function(s,r){return [].slice.call((r||document).querySelectorAll(s))};
var root=document.documentElement,INK={red:'#c5281c',green:'#2c6b3f',yellow:'#f3d31c',wood:'#d9b23a',white:'#f6f0e0',ink:'#12301b'};
var order=['wood','yellow','white','green','red','ink'];
/* ---- motion switch: follows the system setting, then the person's own choice ---- */
var moving=!matchMedia('(prefers-reduced-motion:reduce)').matches;
try{var sv=localStorage.getItem('draken-motion');if(sv)moving=sv==='on'}catch(e){}
var mb=$('#motion'),kick=[];
function setMotion(v,save){moving=v;root.classList.toggle('still',!v);mb.textContent=v?'Pause motion':'Play motion';
  if(save)try{localStorage.setItem('draken-motion',v?'on':'off')}catch(e){}kick.forEach(function(f){f()})}
mb.onclick=function(){setMotion(!moving,true)};
function seen(el,fn,th){if(!el)return;new IntersectionObserver(function(es,o){es.forEach(function(e){if(e.isIntersecting){o.disconnect();fn()}})},{threshold:th||.35}).observe(el)}
var ease=function(t){return 1-Math.pow(1-t,3)},rnd=function(a,b){return a+Math.random()*(b-a)},clamp=function(v,a,b){return Math.max(a,Math.min(b,v))};

/* ---- the puppet ---- */
var cv=$('#stage'),img=$('#art'),g=cv.getContext('2d'),W=1400,H=764,off={},P={},plates={},ready=false,vis=false,running=false;
var K=innerWidth<760?1:1.5,iw=W*K,ih=H*K,src,cls;
var poly={
 head:[[836,240],[842,236],[838,222],[812,205],[800,165],[808,138],[820,138],[842,185],[866,166],[900,154],[940,166],[946,120],[960,120],[985,150],[984,205],[994,232],[1022,240],[1020,300],[1060,328],[1095,326],[1116,345],[1112,404],[1020,425],[905,382],[890,410],[858,400],[832,380],[826,320],[862,305],[864,284],[842,262]],
 jaw:[[842,356],[850,334],[872,326],[888,332],[903,358],[914,381],[960,402],[1016,428],[1098,399],[1106,412],[1100,436],[1010,466],[890,420],[862,402],[848,382]],
 tail:[[296,190],[320,183],[350,180],[372,195],[398,194],[415,212],[440,208],[462,225],[490,216],[508,232],[514,242],[505,268],[497,300],[494,382],[440,362],[340,300],[300,240]],
 wing:[[412,150],[430,128],[540,100],[628,90],[640,102],[640,140],[634,152],[614,232],[598,232],[596,221],[545,222],[516,232],[506,222],[492,196],[470,182],[416,168]]};
var pivot={head:[846,345],jaw:[869,361],tail:[505,300],wing:[640,125]};
function mk(){var c=document.createElement('canvas');c.width=iw;c.height=ih;return c}
function path(c,p){c.beginPath();p.forEach(function(q,i){c[i?'lineTo':'moveTo'](q[0]*K,q[1]*K)});c.closePath()}
function hex(h){return [1,3,5].map(function(i){return parseInt(h.substr(i,2),16)})}
function load(){
  var c=mk(),x=c.getContext('2d',{willReadFrequently:true});x.drawImage(img,0,0,iw,ih);
  src=x.getImageData(0,0,iw,ih);var d=src.data,n=iw*ih;cls=new Uint8Array(n);
  var pal=[hex('#f4e98f')].concat(order.map(function(k){return hex(INK[k])}));
  for(var i=0;i<n;i++){var a=i*4,b=1e9,m=0;for(var j=0;j<7;j++){var q=pal[j],r=d[a]-q[0],s=d[a+1]-q[1],t=d[a+2]-q[2],e=r*r+s*s+t*t;if(e<b){b=e;m=j}}
    var px=(i%iw)/K,py=(i/iw|0)/K;
    if(px<1188&&py<519&&(px>1108&&py>376||px>1064&&py>470))m=0;                       /* the printed smoke makes way for live smoke */
    else if(m===3&&px>1078&&px<1118&&py>=519&&py<556){m=1;d[a]=217;d[a+1]=178;d[a+2]=58}
    if(!m)d[a+3]=0;cls[i]=m}
  sprites()}
function sprites(){
  var m=mk(),x=m.getContext('2d'),o=new ImageData(new Uint8ClampedArray(src.data),iw,ih),n=iw*ih,h=order.map(function(k){return !!off[k]});
  if(h.indexOf(true)>=0)for(var i=0;i<n;i++)if(cls[i]&&h[cls[i]-1])o.data[i*4+3]=0;
  x.putImageData(o,0,0);P.master=m;
  ['head','jaw','tail','wing'].forEach(function(k){var c=mk(),y=c.getContext('2d');path(y,poly[k]);y.clip();y.drawImage(m,0,0);P[k]=c});
  var hx=P.head.getContext('2d');hx.globalCompositeOperation='destination-out';path(hx,poly.jaw);hx.fill();
  var b=mk(),z=b.getContext('2d');z.drawImage(m,0,0);
  function wipe(p,keep){z.save();z.beginPath();keep.forEach(function(r){z.rect(r[0]*K,r[1]*K,r[2]*K,r[3]*K)});z.clip();z.globalCompositeOperation='destination-out';path(z,p);z.fill();z.restore()}
  wipe(poly.head,[[870,100,300,400],[780,100,90,137]]);wipe(poly.jaw,[[884,320,240,160]]);
  wipe(poly.tail,[[280,170,200,220]]);wipe(poly.wing,[[400,80,196,160]]);P.base=b;ready=true}
function buildPlates(){order.forEach(function(k,j){var c=mk(),x=c.getContext('2d'),o=new ImageData(iw,ih),rgb=hex(INK[k]),d=o.data;
  for(var i=0,n=iw*ih;i<n;i++)if(cls[i]===j+1){var a=i*4;d[a]=rgb[0];d[a+1]=rgb[1];d[a+2]=rgb[2];d[a+3]=255}x.putImageData(o,0,0);plates[k]=c})}
var pose={head:0,jaw:0,tail:0,wing:0},look={x:.6,y:.5},goal={x:.6,y:.5},fire=0,flames=[],sparks=[],hot=0,blink=3,lastT=0,intro=-1,idle=0,scale=1;
function size(){var w=cv.clientWidth*Math.min(devicePixelRatio||1,2);w=Math.min(w,2100);if(Math.abs(cv.width-w)>2){cv.width=w;cv.height=w*H/W}scale=cv.width/W}
function part(k,a,x){var p=pivot[k];x.save();x.translate(p[0],p[1]);x.rotate(a);x.translate(-p[0],-p[1]);x.drawImage(P[k],0,0,W,H);x.restore()}
function rot(q,a){var p=pivot.jaw,c=Math.cos(a),s=Math.sin(a),x=q[0]-p[0],y=q[1]-p[1];return [p[0]+x*c-y*s,p[1]+x*s+y*c]}
function eye(x,cx,cy,rx,ry,b){
  if(off.white)return;x.fillStyle=INK.white;x.beginPath();x.ellipse(cx,cy,rx,ry,0,0,7);x.fill();
  var ang=Math.atan2(look.y*H-cy,look.x*W-cx),r=Math.min(1,Math.hypot(look.y*H-cy,look.x*W-cx)/90);
  if(!off.ink){x.save();x.beginPath();x.ellipse(cx,cy,rx,ry,0,0,7);x.clip();x.fillStyle=INK.ink;x.beginPath();x.ellipse(cx+Math.cos(ang)*rx*.5*r,cy+Math.sin(ang)*ry*.5*r,rx*.34,ry*.42,0,0,7);x.fill();x.restore()}
  if(b>0&&!off.green){x.save();x.beginPath();x.ellipse(cx,cy,rx+1,ry+1,0,0,7);x.clip();x.fillStyle=INK.green;x.fillRect(cx-rx-2,cy-ry-2,rx*2+4,(ry*2+4)*b);x.fillStyle=INK.ink;x.fillRect(cx-rx-2,cy-ry-3+(ry*2+4)*b,rx*2+4,2.5);x.restore()}}
function smoke(x,t,cx,cy,h,w,ph){
  var L=[],R=[],n=26;for(var i=0;i<=n;i++){var u=i/n,y=cy-u*h,s=Math.sin(u*6.5-t*1.5+ph)*(4+u*20)+u*16,ww=w*(.35+Math.sin(u*3.1)*.9)*(.75+.25*Math.sin(u*11-t*2.2+ph));L.push([cx+s-ww,y]);R.unshift([cx+s+ww,y])}
  x.beginPath();L.concat(R).forEach(function(q,i){x[i?'lineTo':'moveTo'](q[0],q[1])});x.closePath();
  if(!off.white){x.fillStyle=INK.white;x.fill()}if(!off.ink){x.strokeStyle=INK.ink;x.lineWidth=2;x.stroke();
   x.save();x.clip();x.lineWidth=1.1;x.beginPath();for(var k=0;k<h;k+=7){var u2=k/h,s2=Math.sin(u2*6.5-t*1.5+ph)*(4+u2*20)+u2*16;x.moveTo(cx+s2+w*.2,cy-k);x.lineTo(cx+s2+w*1.6,cy-k-6)}x.stroke();x.restore()}}
function draw(t){
  g.setTransform(scale,0,0,scale,0,0);g.clearRect(0,0,W,H);
  if(intro>=0&&intro<1){var e=1-ease(clamp(intro*1.15,0,1)),v={wood:[-90,30],yellow:[70,-36],white:[0,60],green:[110,22],red:[-60,-44],ink:[24,70]};
    order.forEach(function(k,i){var a=clamp(intro*7-i*.7,0,1);g.globalAlpha=a;g.drawImage(plates[k],v[k][0]*e,v[k][1]*e,W,H)});g.globalAlpha=1;return}
  render(t)}
function render(t){
  part('tail',pose.tail,g);g.drawImage(P.base,0,0,W,H);part('wing',pose.wing,g);
  smoke(g,t,1112,548,150+hot*70,9+hot*7,0);if(hot<.95)smoke(g,t*1.1,1086,532,58+hot*60,6+hot*3,2);
  var led=Math.sin(t*5)>0;if(!off.red){g.fillStyle=led||hot>.2?INK.red:INK.ink;g.fillRect(1074,566,9,5)}
  if(!off.yellow){g.fillStyle=led?INK.ink:INK.yellow;g.fillRect(1090,572,9,5)}
  sparks.forEach(function(s){g.strokeStyle=s.c;g.lineWidth=3;g.beginPath();g.moveTo(s.x,s.y);g.lineTo(s.x-s.vx*.03,s.y-s.vy*.03);g.stroke()});
  headshot()}
function headshot(){
  g.save();var p=pivot.head;g.translate(p[0],p[1]);g.rotate(pose.head);g.translate(-p[0],-p[1]);
  if(pose.jaw>.004){var a=pose.jaw,m=[[905,366],[955,392],[1016,421],[1098,398]],n=[rot([1100,405],a),rot([1016,434],a),rot([914,390],a)];
    g.fillStyle=off.ink?'#f4e98f':INK.ink;g.beginPath();m.concat(n).forEach(function(q,i){g[i?'lineTo':'moveTo'](q[0],q[1])});g.closePath();g.fill();
    if(!off.white&&a>.05){g.fillStyle=INK.white;for(var i=0;i<5;i++){var q=[940+i*17,386+i*8];g.beginPath();g.moveTo(q[0],q[1]);g.lineTo(q[0]+11,q[1]+5);g.lineTo(q[0]+5,q[1]+4+a*90);g.fill()}
      for(i=0;i<3;i++){q=[1030+i*22,415-i*8];g.beginPath();g.moveTo(q[0],q[1]);g.lineTo(q[0]+13,q[1]-5);g.lineTo(q[0]+7,q[1]+a*90);g.fill()}}}
  g.drawImage(P.head,0,0,W,H);part('jaw',pose.jaw,g);
  var b=blink<.16?Math.sin(blink/.16*Math.PI):0;if(fire>0)b=Math.max(b,.34);eye(g,925.5,304,15,16.5,b);eye(g,1001,284,10.5,15,b);g.restore();
  [['ink',4],['red',0],['yellow',-.36],['white',-.68]].forEach(function(l){if(off[l[0]])return;g.fillStyle=INK[l[0]];g.beginPath();flames.forEach(function(f){var r=f.r*(1-f.a*.75),q=l[1]>=1?r+l[1]:r*(1+l[1]);if(f.a>.6&&l[1]<-.5)return;if(q>.6){g.moveTo(f.x+q,f.y);g.arc(f.x,f.y,q,0,7)}});g.fill()})}
function step(now){
  if(!vis||!moving||!ready){running=false;return}
  var dt=Math.min(.05,(now-lastT)/1000||.016);lastT=now;var t=now/1000;
  if(intro>=0&&intro<1){intro+=dt/1.7;if(intro>=1){plates={};setTimeout(function(){if(moving&&vis&&!woke)breathe()},2600)}}
  idle+=dt;if(idle>3.5){goal.x=.86+Math.sin(t*.6)*.2;goal.y=.72+Math.sin(t*.9)*.28}
  look.x+=(goal.x-look.x)*dt*6;look.y+=(goal.y-look.y)*dt*6;blink-=dt;if(blink<0)blink=rnd(1.8,5);
  var f=fire>0;if(f)fire-=dt;
  var flap=Math.max(0,Math.sin(t*.7))*Math.sin(t*5)*.03;
  var to={head:f?.03+Math.sin(t*40)*.004:clamp((look.y-.5)*.05,-.03,.035)+Math.sin(t*1.3)*.008,jaw:f?(fire>1.75?.02:.2):Math.max(0,Math.sin(t*.45)-.93)*.8,tail:Math.sin(t*1.7)*.03+(f?Math.sin(t*14)*.012:0),wing:f?-.09+Math.sin(t*16)*.045:flap+Math.sin(t*1.3)*.012};
  for(var k in to)pose[k]+=(to[k]-pose[k])*Math.min(1,dt*(k==='jaw'?16:10));
  if(f&&fire<1.75&&fire>.25)for(var i=0;i<4;i++){var an=rnd(.62,1.02),sp=rnd(320,560);flames.push({x:1085+rnd(-8,8),y:432+rnd(-6,6),vx:Math.cos(an)*sp*.55,vy:Math.sin(an)*sp*.75,r:rnd(13,27),a:0})}
  flames.forEach(function(q){q.a+=dt*2.1;q.x+=q.vx*dt;q.y+=q.vy*dt;if(q.y>548){q.y=548;q.vx+=rnd(-240,300);q.vy=-rnd(30,170)}q.vy-=260*dt*q.a});flames=flames.filter(function(q){return q.a<1});
  if(f&&fire<1.4&&Math.random()<.7||Math.random()<.018)sparks.push({x:1105,y:550,vx:rnd(-170,210),vy:rnd(-330,-140),a:0,c:Math.random()<.5?INK.red:INK.ink});
  sparks.forEach(function(s){s.a+=dt;s.vy+=620*dt;s.x+=s.vx*dt;s.y+=s.vy*dt});sparks=sparks.filter(function(s){return s.a<.8&&s.y<600});
  hot+=((f&&fire<1.5?1:0)-hot)*dt*(f?3:.5);
  draw(t);requestAnimationFrame(step)}
function go(){if(!ready)return;size();if(moving&&vis&&!running){running=true;lastT=performance.now();requestAnimationFrame(step)}else if(!moving){intro=1;pose={head:0,jaw:0,tail:0,wing:0};flames=[];sparks=[];fire=0;blink=3;draw(1.2)}}
kick.push(go);
var woke=false;function breathe(){woke=true;if(!moving)setMotion(true,true);if(fire<=0){fire=2.1;goal.x=.8;goal.y=.72;idle=0}go()}
var artOK=false;function initArt(){if(artOK)return;artOK=true;try{load();if(moving){buildPlates();intro=0}else intro=1;cv.hidden=false;img.classList.add('under');
  new IntersectionObserver(function(e){vis=e[0].isIntersecting;go()},{threshold:0}).observe(cv);
  window.addEventListener('resize',function(){size();if(!running&&ready)draw(1.2)})}catch(e){cv.hidden=true;$('#inks').hidden=true;$('#fire').hidden=true}}
function whenArt(){img.decode?img.decode().then(initArt,initArt):initArt()}
seen(cv.parentNode,whenArt,.12);
cv.onclick=breathe;$('#fire').onclick=breathe;
window.addEventListener('pointermove',function(e){if(e.pointerType==='touch')return;var r=cv.getBoundingClientRect();if(!r.width)return;goal.x=(e.clientX-r.left)/r.width;goal.y=(e.clientY-r.top)/r.height;idle=0},{passive:true});
$$('#inks button').forEach(function(b){b.onclick=function(){var k=b.dataset.k;off[k]=!off[k];b.setAttribute('aria-pressed',String(!off[k]));if(ready){intro=1;sprites();if(!running)draw(1.2);kick.forEach(function(f){f()})}}});

/* ---- press the thumb tab: oats ---- */
var oc=$('#oats'),ox=oc.getContext('2d'),fl=[],or=false,ol=0;
function pour(){if(!moving)setMotion(true,true);var f=$('.face'),r=f.getBoundingClientRect(),dp=Math.min(devicePixelRatio||1,2);oc.width=r.width*dp;oc.height=r.height*dp;ox.setTransform(dp,0,0,dp,0,0);
  var ledges=[$('h1'),$('.lede'),$('.mark'),$('#getbtn')].map(function(e){var q=e.getBoundingClientRect();return [q.left-r.left,q.right-r.left,q.top-r.top]});
  for(var i=0;i<130;i++)fl.push({x:r.width/2+rnd(-60,60),y:-rnd(0,420),vx:rnd(-r.width*.42,r.width*.42),vy:rnd(0,120),s:rnd(5,10),a:rnd(0,6),w:rnd(-7,7),f:rnd(0,6),l:0,c:Math.random()<.5?'#f4e98f':'#f8f3e4',L:Math.random()<.55?ledges[Math.random()*4|0]:null});
  if(!or){or=true;ol=performance.now();requestAnimationFrame(oat)}}
function oat(n){var dt=Math.min(.04,(n-ol)/1000);ol=n;var hh=oc.clientHeight,ww=oc.clientWidth;ox.clearRect(0,0,ww,hh);
  fl.forEach(function(p){p.l+=dt;if(!p.rest){p.vy+=560*dt;p.vx*=1-dt*.6;var py=p.y;p.x+=p.vx*dt+Math.sin(p.l*5+p.f)*.7;p.y+=p.vy*dt;p.a+=p.w*dt;p.f+=dt*5;
      var L=p.L;if(L&&py<=L[2]-3&&p.y>L[2]-3&&p.x>L[0]&&p.x<L[1]){p.y=L[2]-3;if(p.vy<90){p.rest=p.l}else{p.vy*=-.26;p.vx*=.6;p.w*=.6}}}
    var o=p.rest?clamp(3.2-(p.l-p.rest),0,1):1;ox.save();ox.globalAlpha=o;ox.translate(p.x,p.y);ox.rotate(p.a);ox.scale(1,p.rest?.45:.35+.6*Math.abs(Math.cos(p.f)));
    ox.fillStyle=p.c;ox.strokeStyle='#8b170e';ox.lineWidth=1.1;ox.beginPath();ox.ellipse(0,0,p.s*1.25,p.s*.9,0,0,7);ox.fill();ox.stroke();ox.beginPath();ox.moveTo(-p.s*.85,0);ox.quadraticCurveTo(0,p.s*.25,p.s*.85,0);ox.stroke();ox.restore();p.o=o});
  fl=fl.filter(function(p){return p.y<hh+20&&p.o>0});if(fl.length)requestAnimationFrame(oat);else or=false}
$('#tab').onclick=function(){var t=this;t.classList.remove('push');void t.offsetWidth;t.classList.add('push');pour()};

/* ---- workflow: read a block, or run the example ---- */
var N={fix:['Make the fix','The model’s block','Make the requested change, run the tests and push the branch.','prompt="Make the requested change, run the tests\n    and push the branch."'],
ask:['May it be merged?','Question','The run stops here and keeps its container. The question waits in the Inbox, under Needs you. Nothing times out.','draken_ask="Review the diff. May it be merged?"'],
merge:['Merge it','Script','A script merges, in a container of its own. It treats what the model wrote as a suggestion and checks everything itself.','draken_script="merge.mjs",\n  draken_external=true'],
agent:['Update the agent','Call','A workflow of another repository runs there and reports back. It can read this run’s files, not change them.','type="draken.workflow",\n  draken_call="<workflow id>"'],
next:['Release it','Start','Draken sends this as a new Inbox message. It gets its own thread, run and permissions.','draken_start="Release the new version.\n    Publishing is allowed."']};
var KS=['fix','ask','merge','agent','next'],runId=0,answer=null;function wait(ms){return new Promise(function(r){setTimeout(r,ms)})}
function show(k,asking){var n=N[k];$$('.gn').forEach(function(e){e.setAttribute('aria-pressed',String(e.dataset.k===k))});
 $('#node').innerHTML='<p class="kd">'+n[1]+'</p><h3>'+n[0]+'</h3><p>'+n[2]+'</p>'+(asking?'<p class="qq">“Review the diff. May it be merged?”</p><div class="bts"><button class="btn btn-primary" data-a="1">Approve</button><button class="btn btn-secondary" data-a="0">Reject</button></div>':'');
 $$('#node [data-a]').forEach(function(b){b.onclick=function(){if(answer)answer(b.dataset.a==='1')}});
 $('#dot').textContent=k+' [\n  label="'+n[0]+'",\n  '+n[3]+'\n]'}
function along(p,el,ms,rev,cb){return new Promise(function(res){var L=p.getTotalLength(),s=performance.now();if(!moving)ms=1;(function f(n){var u=clamp((n-s)/ms,0,1),v=u<.5?2*u*u:1-Math.pow(-2*u+2,2)/2,q=p.getPointAtLength(L*(rev?1-v:v));el.setAttribute('transform','translate('+q.x+' '+q.y+')');if(cb)cb(q);u<1?requestAnimationFrame(f):res()})(s)})}
function clearRun(){answer=null;$$('.gn').forEach(function(e){e.classList.remove('done','stop')});$('#tok').style.display='none';$('#runlog').textContent=''}
$$('.gn').forEach(function(e){function f(){runId++;clearRun();show(e.dataset.k)}e.onclick=f;e.onkeydown=function(v){if(v.key==='Enter'||v.key===' '){v.preventDefault();f()}}});show('ask');
async function run(){var id=++runId,tok=$('#tok'),log=$('#runlog');clearRun();tok.style.display='inline';
 var say={fix:'The branch is pushed. The tests pass.',merge:'The script checked the branch and merged it.',agent:'The other repository reported back.',next:'A new message is in the Inbox.'};
 for(var i=0;i<KS.length;i++){var k=KS[i],el=$('.gn[data-k='+k+']');await along($('#e_'+(i?KS[i-1]:'start')+'_'+k),tok,600);if(id!==runId)return;
  if(k==='ask'){show(k,true);log.textContent='Needs you. The run waits for your answer.';var yes=await new Promise(function(r){answer=r});if(id!==runId)return;answer=null;show(k);if(!yes){el.classList.add('stop');tok.style.display='none';log.textContent='Rejected. The run ends as blocked and keeps its changes.';return}log.textContent='Approved. The run goes on.'}
  else{show(k);log.textContent='Running: '+N[k][0]+' …';await wait(moving?1300:500);if(id!==runId)return;log.textContent=say[k]}
  el.classList.add('done');await wait(900);if(id!==runId)return}
 await along($('#e_next_done'),tok,500);if(id===runId)log.textContent='Done. The release now runs in its own thread.'}
$('#rungo').onclick=run;

/* ---- a plan you can approve ---- */
var pis=$$('.pi'),ps,pid=0,busy=false,LB={proposed:'Waits for approval',approved:'Approved',waiting:'Starting',running:'Running',done:'Done'},twist=false,eyeOn=null;
function plog(t){$('#plog').textContent=t}
function openItem(n){pis.forEach(function(e,i){var o=i===n;e.classList.toggle('open',o);$('.ph',e).setAttribute('aria-expanded',String(o))});eyeOn=n<0?null:pis[n]}
function chip(e,s,text){e.className=('status '+({proposed:'is-asking',waiting:'is-running',running:'is-running',done:'is-done'}[s]||'')).trim();e.textContent=text}
function pdraw(){pis.forEach(function(e,i){var s=ps[i],c=$('.chg',e);e.dataset.s=s;chip($('.status',e),s,LB[s]);$('.ap',e).hidden=s!=='proposed';var ch=i===2&&twist;c.hidden=!ch;if(ch)c.innerHTML='<b>Changed since you saw it:</b> part 2 also touched the settings page, so the pull request must show that page too.'});
 var n=ps.filter(function(s){return s==='proposed'}).length,d=ps.every(function(s){return s==='done'}),w=ps.some(function(s){return s==='running'||s==='waiting'}),t=$('#pst');chip(t,d?'done':w?'running':'proposed',d?'Done':w?'Working':'Needs you');t.dataset.s=d?'done':w?'running':'proposed';var a=$('#pall');a.hidden=n<2;a.textContent='Approve all '+n+' items'}
function pset(i,s){ps[i]=s;pdraw()}
async function advancePlan(){if(busy)return;busy=true;var id=pid;try{while(true){
  var i=ps.findIndex(function(s){return s!=='done'});if(i<0){plog('Done. Three parts, one delivery, and you saw each decision first.');openItem(-1);return}
  if(ps[i]!=='approved'){plog(i?'Part '+(i+1)+' waits for you.':'Part 1 comes first. It waits for you.');openItem(i);return}
  openItem(i);if(i>0){plog('Checking part '+(i+1)+' against the finished work …');await wait(1500);if(id!==pid)return;if(i===2&&!twist){twist=true;pset(2,'proposed');plog('Part 3 no longer fits what happened. Draken asks again.');return}plog('Part '+(i+1)+' still holds.');await wait(700);if(id!==pid)return}
  pset(i,'waiting');await wait(600);if(id!==pid)return;pset(i,'running');plog('Part '+(i+1)+' is running in its own container.');await wait(moving?2300:900);if(id!==pid)return;pset(i,'done');await wait(500);if(id!==pid)return}}finally{if(id===pid)busy=false}}
function preset(){pid++;busy=false;twist=false;ps=['proposed','proposed','proposed'];pdraw();openItem(0);plog('Approve a part to start it.')}
pis.forEach(function(e,i){$('.ph',e).onclick=function(){openItem(e.classList.contains('open')?-1:i)};$('.ap',e).onclick=function(){pset(i,'approved');advancePlan()}});
$('#pall').onclick=function(){ps=ps.map(function(s){return s==='proposed'?'approved':s});pdraw();advancePlan()};$('#pre').onclick=preset;preset();

/* ---- system map: follow a request ---- */
var T={"sync": [["http", 0, "You click “Sync with Draken”. The browser asks the local server.", ["browser", "node"]], ["spi", 1, "The server scans the session files you allowed. It reads them and never rewrites them.", ["spi", "node"]], ["db", 0, "It fixes a snapshot: verified pointers into your files, not copies.", ["node", "db"]], ["pi", 0, "It starts an isolated pi process to prepare the briefing.", ["node", "pi"]], ["prov", 0, "Selected excerpts go to the model you configured. This is where history leaves your machine.", ["pi", "prov"]], ["http", 1, "The briefing is ready in your browser, with links back to the original messages.", ["node", "browser"]]], "plan": [["http", 0, "You write what should be planned.", ["browser", "node"]], ["pi", 0, "Draken searches your history for what was decided before.", ["node", "pi"]], ["run", 0, "A research run reads the published code and the repository’s rules. It gets no repository credentials.", ["node", "run"]], ["run", 1, "It writes the plan as files. Its copy of the repository is thrown away.", ["run", "node"]], ["http", 1, "You approve, change, move or remove each part. Nothing has run yet.", ["node", "browser"]], ["run", 0, "Approved parts run one at a time, in order.", ["node", "run"]]], "run": [["http", 0, "You ask for a release in the Inbox.", ["browser", "node"]], ["files", 1, "The server picks a saved workflow and reads its graph.", ["files", "node"]], ["run", 0, "It starts a rootless Docker container with one commit checked out.", ["node", "run"]], ["gh", 0, "If the run allows it, the agent pushes, opens a PR or publishes with your credentials.", ["run", "gh"]], ["run", 1, "Each block reports what it did, as evidence or as the exact blocker.", ["run", "node"]], ["http", 1, "The result returns to the same Inbox thread.", ["node", "browser"]]], "voice": [["http", 0, "You start a call. Opening a page never turns the microphone on.", ["browser", "node"]], ["voice", 0, "The server starts the voice helper, if you have set it up.", ["node", "voice"]], ["openai", 0, "Audio and some history go to OpenAI, only while you use voice.", ["voice", "openai"]], ["db", 0, "The conversation is saved on your machine.", ["node", "db"]]]},tr=0,sc=$('#mapscroll');
async function trace(k,user){var id=++tr,m=$('.map'),pk=$('#pkt'),cap=$('#cap'),st=T[k];$$('#traces button').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.k===k))});
 m.classList.add('tracing');$$('.on,.was',m).forEach(function(e){e.classList.remove('on','was')});
 for(var i=0;i<st.length;i++){var s=st[i],w=$('#w_'+s[0]);cap.innerHTML='<b>'+(i+1)+' of '+st.length+'</b> '+s[2];$$('.on',m).forEach(function(e){e.classList.remove('on');e.classList.add('was')});w.classList.add('on');s[3].forEach(function(b){$('#b_'+b).classList.add('on')});pk.style.display='inline';
  await along(w,pk,950,s[1],function(q){if(user&&sc.scrollWidth>sc.clientWidth+4)sc.scrollLeft=q.x/1180*sc.scrollWidth-sc.clientWidth/2});if(id!==tr)return;await wait(moving?1500:2200);if(id!==tr)return}
 pk.style.display='none';$$('.on',m).forEach(function(e){e.classList.remove('on');e.classList.add('was')});cap.innerHTML='That is the whole trip. Pick another one, or play it again.'}
$$('#traces button').forEach(function(b){b.onclick=function(){$('#mapfold').open=true;trace(b.dataset.k,true)}});seen($('.map'),function(){if(moving&&!tr)trace('sync',false)},.45);

/* ---- numbers, icons, barcode ---- */
$$('.num').forEach(function(t){seen(t,function(){t.classList.add('in');if(!moving)return;$$('td',t).forEach(function(c){var s=c.textContent,m=s.match(/[\d,]+/);if(!m)return;var v=+m[0].replace(/,/g,'');if(v<2)return;var a=performance.now();(function f(n){var u=clamp((n-a)/1100,0,1);c.textContent=s.replace(m[0],Math.round(v*ease(u)).toLocaleString('en-US'));if(u<1)requestAnimationFrame(f)})(a)})})});
seen($('.logo'),function(){$('.script').classList.add('in')},.2);
$$('.steps li,.cost,.code,.fr').forEach(function(e){seen(e,function(){e.classList.add('in')},.5)});
$$('.steps li').forEach(function(e){e.addEventListener('pointerenter',function(){e.classList.remove('in');void e.offsetWidth;e.classList.add('in')})});

/* ---- the carton you can turn ---- */
var bx=$('#cube'),ry=-32,rx=-9,vy=0,drag=null,bv=false,bl=0,touched=false,br=false;
function setBox(){bx.style.transform='rotateX('+rx+'deg) rotateY('+ry+'deg)';var a=((ry%360)+360)%360;$('#cubeshade').style.opacity=.10+.20*Math.abs(Math.sin(a*Math.PI/180))}
function spin(n){if(!bv||!moving){br=false;return}var dt=Math.min(.05,(n-bl)/1000);bl=n;if(!drag){if(Math.abs(vy)>4){ry+=vy*dt;vy*=1-dt*2}else if(!touched)ry+=16*dt;setBox()}requestAnimationFrame(spin)}
function sgo(){if(bv&&moving&&!br){br=true;bl=performance.now();requestAnimationFrame(spin)}}kick.push(sgo);
var bs=$('#boxstage');new IntersectionObserver(function(e){bv=e[0].isIntersecting;sgo()}).observe(bs);
bs.onpointerdown=function(e){drag={x:e.clientX,y:e.clientY,t:performance.now()};touched=true;vy=0;bs.setPointerCapture(e.pointerId)};
bs.onpointermove=function(e){if(!drag)return;var n=performance.now(),dx=e.clientX-drag.x;ry+=dx*.55;rx=clamp(rx-(e.clientY-drag.y)*.25,-38,24);vy=clamp(dx*.55/Math.max(.008,(n-drag.t)/1000),-500,500);drag={x:e.clientX,y:e.clientY,t:n};setBox()};
bs.onpointerup=bs.onpointercancel=function(){drag=null};
bs.onkeydown=function(e){var d={ArrowLeft:-15,ArrowRight:15}[e.key];if(d){e.preventDefault();touched=true;ry+=d;setBox()}};
$$('#turn button').forEach(function(b){b.onclick=function(){touched=true;vy=0;var to=+b.dataset.a,s=ry,d=((to-s)%360+540)%360-180,a=performance.now();if(!moving){ry=to;rx=-6;setBox();return}(function f(n){var u=clamp((n-a)/700,0,1);ry=s+d*ease(u);rx+=(-6-rx)*.1;setBox();if(u<1&&!drag)requestAnimationFrame(f)})(a)}});
setBox();seen(bs,function(){(img.decode?img.decode():Promise.resolve()).then(function(){var c=$('#boxart'),x=c.getContext('2d');x.drawImage(img,420,60,1320,1080,0,0,c.width,c.height)})},.01);

/* ---- small things ---- */
var dn=$$('.strip'),tk=false;addEventListener('scroll',function(){if(!moving||tk)return;tk=true;requestAnimationFrame(function(){tk=false;dn.forEach(function(d,i){d.style.backgroundPositionX=(i%2?-1:1)*scrollY*.25+'px'})})},{passive:true});
$$('.t').forEach(function(b){b.onclick=function(){var s=document.getElementById(b.getAttribute('aria-controls'));s.hidden=!s.hidden;b.setAttribute('aria-expanded',String(!s.hidden))}});
var c=$('#copy');c.onclick=function(){var d=$('#cmd');function say(t){c.textContent=t;c.classList.add('stamp');setTimeout(function(){c.textContent='Copy';c.classList.remove('stamp')},1800)}
function pick(){getSelection().selectAllChildren(d);say('Selected')}try{navigator.clipboard.writeText(d.textContent).then(function(){say('Copied')},pick)}catch(e){pick()}};

/* ==== v4: ideas studied on award winners, redrawn for Draken ==== */
var mx=innerWidth*.7,my=innerHeight*.5;addEventListener('pointermove',function(e){mx=e.clientX;my=e.clientY},{passive:true});
var views=[],vr=false,vl=0;
function view(el,frame,still){var v={el:el,on:false,frame:frame,still:still};views.push(v);new IntersectionObserver(function(e){v.on=e[0].isIntersecting;wake()},{rootMargin:'80px'}).observe(el)}
function wake(){whenNeeded();if(!ready)return;if(!moving){views.forEach(function(v){if(v.on)v.still()});return}if(!vr&&views.some(function(v){return v.on})){vr=true;vl=performance.now();requestAnimationFrame(loop)}}
function loop(n){if(!moving||!views.some(function(v){return v.on})){vr=false;return}var dt=Math.min(.05,(n-vl)/1000);vl=n;views.forEach(function(v){if(v.on)v.frame(n/1000,dt)});requestAnimationFrame(loop)}
function whenNeeded(){if(!artOK)whenArt()}
kick.push(wake);var wasReady=setInterval(function(){if(ready){clearInterval(wasReady);wake()}},200);addEventListener('resize',wake);
function fit(c){var d=Math.min(devicePixelRatio||1,2),w=Math.round(c.clientWidth*d),h=Math.round(c.clientHeight*d);if(c.width!==w||c.height!==h){c.width=w;c.height=h}return d}
function swap(st,fn){var o=[g,pose,look,flames,sparks,hot,blink,fire];g=st.g;pose=st.pose;look=st.look;flames=st.flames||[];sparks=st.sparks||[];hot=st.hot||0;blink=st.blink===undefined?3:st.blink;fire=st.fire||0;try{fn()}finally{g=o[0];pose=o[1];look=o[2];flames=o[3];sparks=o[4];hot=o[5];blink=o[6];fire=o[7]}}
function follow(c,z,ox,oy){var q=c.getBoundingClientRect();return {x:((mx-q.left)/z+ox)/W,y:((my-q.top)/z+oy)/H}}

/* ---- take the dragon apart, by scrolling ---- */
var tk4=$('#take'),xc=$('#xview'),xg=xc.getContext('2d'),X=null,names=['head','jaw','wing','tail','body'],lab={};names.forEach(function(k){lab[k]=$('#l_'+k)});
var go4={head:[118,-46,.06],jaw:[165,66,.15],wing:[-74,-80,-.15],tail:[-130,26,-.09],body:[0,0,0]},at={head:.07,jaw:.23,wing:.39,tail:.55,body:.71},anchor={head:[866,250],jaw:[1000,440],wing:[500,140],tail:[380,250],body:[720,330]};
poly.body=[[494,380],[492,330],[498,298],[512,262],[526,240],[600,222],[632,214],[640,150],[640,140],[640,102],[618,92],[618,70],[660,70],[772,98],[794,120],[798,222],[822,240],[840,250],[880,262],[880,418],[868,430],[874,446],[892,456],[904,470],[920,480],[924,492],[947,512],[958,545],[951,558],[930,566],[905,562],[894,555],[892,540],[880,518],[860,503],[830,489],[814,470],[809,453],[788,458],[789,478],[801,505],[807,520],[816,535],[822,552],[840,558],[854,567],[874,592],[868,599],[853,601],[847,613],[818,606],[812,619],[800,615],[789,593],[774,586],[767,566],[757,551],[749,552],[733,567],[700,565],[645,562],[641,537],[634,503],[612,540],[600,557],[626,561],[646,571],[664,592],[663,601],[640,608],[612,616],[590,609],[540,601],[521,589],[521,565],[533,560],[531,540],[539,515],[546,498],[530,466],[516,441],[502,426],[494,402]];
function cut(k){
  var p=poly[k],x0=1e4,y0=1e4,x1=0,y1=0,pad=9;p.forEach(function(q){x0=Math.min(x0,q[0]);y0=Math.min(y0,q[1]);x1=Math.max(x1,q[0]);y1=Math.max(y1,q[1])});x0-=pad;y0-=pad;x1+=pad;y1+=pad;
  function c(){var e=document.createElement('canvas');e.width=(x1-x0)*K;e.height=(y1-y0)*K;return e}
  var a=c(),x=a.getContext('2d');x.save();x.translate(-x0*K,-y0*K);path(x,p);x.clip();x.drawImage(k==='head'||k==='jaw'?P[k]:P.master,0,0);x.restore();
  if(k==='body'){x.save();x.translate(-x0*K,-y0*K);x.globalCompositeOperation='destination-out';[poly.head,poly.jaw,poly.tail,poly.wing,[[714,518],[744,518],[754,538],[738,531]]].forEach(function(q){path(x,q);x.fill()});
    x.globalCompositeOperation='destination-over';if(!off.ink){x.fillStyle=INK.ink;path(x,[[828,300],[872,300],[874,404],[850,408],[832,380]]);x.fill()}if(!off.yellow){x.fillStyle=INK.yellow;path(x,[[782,258],[842,250],[872,262],[872,302],[826,318],[790,300]]);x.fill()}x.restore()}
  if(k==='head'&&!off.ink){x.save();x.translate(-x0*K,-y0*K);x.globalCompositeOperation='destination-over';x.fillStyle=INK.ink;path(x,[[850,345],[905,366],[1016,424],[1098,398],[1098,404],[1016,432],[900,392],[856,398]]);x.fill();x.restore()}
  var b=c(),y=b.getContext('2d');for(var i=0;i<18;i++)y.drawImage(a,Math.cos(i*.349)*5*K,Math.sin(i*.349)*5*K);y.globalCompositeOperation='source-in';y.fillStyle='#f8f3e4';y.fillRect(0,0,b.width,b.height);y.globalCompositeOperation='source-over';y.drawImage(a,0,0);
  return {c:b,x:x0,y:y0,w:x1-x0,h:y1-y0}}
function cuts(){X={};names.forEach(function(k){X[k]=cut(k)})}
$$('#inks button').forEach(function(b){b.addEventListener('click',function(){X=null;wake()})});
var cam4=null;function xdraw(p,t){
  if(!X)cuts();var d=fit(xc),cw=xc.clientWidth,ch=xc.clientHeight,small=innerWidth<1040,am=1,x=xg,back=1-ease(clamp((p-.9)/.08,0,1)),f={},act=null;names.forEach(function(k){f[k]=ease(clamp((p-at[k])/.13,0,1))*back;if(p>at[k]&&p<.92)act=k});
  var z,ox,oy;if(!small){z=Math.min((cw-450)/1105,ch*.9/760);ox=718-cw/2/z;oy=318-ch*.53/z}else{var fz=Math.min(cw/900,ch/1050),tg=[690,330,fz];if(act&&act!=='body'&&moving){var an=anchor[act],go=go4[act],cx={head:975,jaw:985,wing:530,tail:400}[act];tg=[cx+go[0],an[1]+go[1]+(act==='wing'?150:act==='tail'?90:40),Math.min(cw/620,ch/900)]}else if(!moving||act==='body')tg=[718,330,Math.min(cw/1130,ch/900)];if(!cam4||!moving)cam4=tg.slice();for(var c4=0;c4<3;c4++)cam4[c4]+=(tg[c4]-cam4[c4])*.12;z=cam4[2];ox=cam4[0]-cw/2/z;oy=cam4[1]-ch*(moving?.46:.5)/z}
  x.setTransform(d,0,0,d,0,0);x.clearRect(0,0,cw,ch);
  x.strokeStyle='rgba(248,243,228,.13)';x.lineWidth=1;x.beginPath();for(var i=(cw/2)%40;i<cw;i+=40){x.moveTo(i,0);x.lineTo(i,ch)}for(i=(ch/2)%40;i<ch;i+=40){x.moveTo(0,i);x.lineTo(cw,i)}x.stroke();
  function tf(k){var q=go4[k],e=f[k],pv=pivot[k]||[690,340],bob=moving?Math.sin(t*1.4+names.indexOf(k)*1.7)*4*e:0;return [q[0]*e*am,q[1]*e*am+bob,q[2]*e,pv]}
  function base(){x.setTransform(d*z,0,0,d*z,-ox*z*d,-oy*z*d)}
  base();x.setLineDash([7,6]);x.lineWidth=2;x.strokeStyle=INK.yellow;names.forEach(function(k){if(k==='body'||f[k]<.04)return;x.globalAlpha=f[k]*.8;x.beginPath();poly[k].forEach(function(q,i){x[i?'lineTo':'moveTo'](q[0],q[1])});x.closePath();x.stroke();var m=anchor[k],w=tf(k);x.beginPath();x.moveTo(pivot[k][0],pivot[k][1]);x.lineTo(pivot[k][0]+w[0],pivot[k][1]+w[1]);x.stroke()});x.globalAlpha=1;x.setLineDash([]);
  var spot={};['tail','body','wing','head','jaw'].forEach(function(k){var w=tf(k),q=X[k];base();x.translate(w[3][0]+w[0],w[3][1]+w[1]);x.rotate(w[2]);x.translate(-w[3][0],-w[3][1]);x.drawImage(q.c,q.x,q.y,q.w,q.h);
    if(k==='head')swap({g:x,pose:{jaw:0},look:follow(xc,z,ox,oy),blink:moving&&(t%4)<.16?(t%4):3},function(){var b=blink<.16?Math.sin(blink/.16*Math.PI):0;eye(g,925.5,304,15,16.5,b);eye(g,1001,284,10.5,15,b)});
    var m=x.getTransform(),a=anchor[k];spot[k]=[(m.a*a[0]+m.c*a[1]+m.e)/d,(m.b*a[0]+m.d*a[1]+m.f)/d]});
  x.setTransform(d,0,0,d,0,0);var cr=xc.getBoundingClientRect();
  names.forEach(function(k){var e=lab[k],o=small?(act===k&&back>.98?1:0):clamp((f[k]-.45)*2.4,0,1);if(!moving)o=1;e.style.opacity=o;e.classList.toggle('now',act===k);if(small||o<=0)return;var b=e.getBoundingClientRect(),lf=b.left+b.width/2<cr.left+spot[k][0],lx=(k==='body'?b.left+b.width/2:lf?b.right+10:b.left-10)-cr.left,ly=k==='body'?b.top-8-cr.top:b.top+14-cr.top,s=spot[k];
    x.globalAlpha=o;x.strokeStyle=act===k?INK.yellow:'#f8f3e4';x.lineWidth=2;x.beginPath();x.moveTo(lx,ly);if(k==='body')x.lineTo(lx,s[1]+40);else x.lineTo(lx+(lf?1:-1)*36,ly);x.lineTo(s[0],s[1]);x.stroke();x.fillStyle=INK.red;x.strokeStyle='#f8f3e4';x.beginPath();x.arc(s[0],s[1],7,0,7);x.fill();x.stroke();x.globalAlpha=1})}
function xp(){var q=tk4.getBoundingClientRect(),h=q.height-$('#pin').offsetHeight;return clamp(($('#pin').getBoundingClientRect().top-q.top)/Math.max(1,h),0,1)}
view(tk4,function(t){xdraw(xp(),t)},function(){xdraw(.89,0)});

/* ---- the thread: his sweater unravels through the six steps ---- */
var st4=$('.steps'),ys=$('#yarn'),yl=0,yb=$('#ball'),yk=0;
function spool(){var sw=st4.scrollWidth>st4.clientWidth+8,q0=st4.getBoundingClientRect(),o={left:q0.left-st4.scrollLeft,top:q0.top,height:q0.height},w=sw?st4.scrollWidth:q0.width,ic=$$('.ic',st4).map(function(e){var b=e.getBoundingClientRect();return {l:b.left-o.left,r:b.right-o.left,y:b.top-o.top+b.height*.55,t:b.top-o.top}}),li=$$('li',st4).filter(function(e){return !e.classList.contains('yl')}).map(function(e){var b=e.getBoundingClientRect();return b.bottom-o.top});
  var one=ic[0].l===ic[1].l,D='M'+(-10)+' -46C-10 0 -14 '+(ic[0].y)+' '+ic[0].l+' '+ic[0].y;
  for(var i=0;i<ic.length;i++){var a=ic[i],b=ic[i+1];
    if(one){var odd=i%2===0;if(odd){D+='L'+a.r+' '+a.y+'c40 -34 74 -30 66 2s-44 22 -30 -6 60 -24 '+(w+9-a.r-36)+' 10';if(b)D+='C'+(w+9)+' '+(a.y+60)+' '+(w+9)+' '+(b.y-50)+' '+(w+9)+' '+(b.y-22)+'S'+(b.r+60)+' '+(b.y+16)+' '+b.r+' '+b.y+'L'+b.l+' '+b.y}else if(b)D+='C'+(-12)+' '+a.y+' -12 '+(a.y+40)+' -11 '+(a.y+90)+'L-11 '+(b.y-60)+'C-11 '+(b.y-10)+' -8 '+b.y+' '+b.l+' '+b.y;continue}
    D+='L'+a.r+' '+a.y;if(!b)continue;
    if(Math.abs(b.y-a.y)<30){var g4=b.l-a.r,m=a.r+g4*.45;D+='C'+(a.r+g4*.2)+' '+(a.y-46)+' '+(m+34)+' '+(a.y-44)+' '+(m+24)+' '+(a.y-4)+'S'+(m-40)+' '+(a.y+30)+' '+(m-22)+' '+(a.y-8)+'S'+(b.l-50)+' '+(b.y+34)+' '+b.l+' '+b.y}
    else{var y=li[i];D+='C'+(w-40)+' '+(a.y-20)+' '+(w+12)+' '+(a.y+10)+' '+(w+12)+' '+(a.y+70)+'L'+(w+12)+' '+(y-26)+'Q'+(w+12)+' '+y+' '+(w-14)+' '+y+'L14 '+y+'Q-12 '+y+' -12 '+(y+24)+'C-12 '+(b.y)+' -8 '+b.y+' '+b.l+' '+b.y}}
  if(!one)D+='c60 -30 110 -20 '+Math.min(130,w-ic[5].r-20)+' 6';ys.setAttribute('viewBox','0 0 '+w+' '+o.height);ys.style.width=w+'px';ys.style.height=o.height+'px';$$('.yp',ys).forEach(function(p){p.setAttribute('d',D)});yl=$('.yp',ys).getTotalLength();$('#ym path').style.strokeDasharray=yl;pull()}
function pull(){if(!yl)return;var o=st4.getBoundingClientRect(),ms=st4.scrollWidth-st4.clientWidth,p=moving?ms>8?clamp(.2+.8*st4.scrollLeft/ms,0,1)*(o.top<innerHeight*.8?1:0):clamp((innerHeight*.72-o.top)/(o.height*.98),0,1):1;yk+=(p-yk)*(moving?.16:1);if(Math.abs(p-yk)<.0006)yk=p;$('#ym path').style.strokeDashoffset=yl*(1-yk);var q=$('.yp',ys).getPointAtLength(yl*yk),s=1.1-.5*yk;yb.setAttribute('transform','translate('+q.x+' '+q.y+') rotate('+(yl*yk*1.3%360)+') scale('+s+')')}
view(st4,pull,pull);spool();if(document.fonts)document.fonts.ready.then(spool);var rz;new ResizeObserver(function(){clearTimeout(rz);rz=setTimeout(spool,60)}).observe(st4);

var mq=matchMedia('(max-width:759px)');function folds(){$$('.mf').forEach(function(e){e.open=!mq.matches})}folds();mq.addEventListener('change',folds);
/* ---- comic panels ---- */
var shots={brief:[770,60,480],ask:[610,130,620],run:[850,250,440],turn:[60,60,1260]};
$$('.panel4').forEach(function(c){var k=c.dataset.p,s=shots[k],x=c.getContext('2d'),o={g:x,pose:{head:0,jaw:0,tail:0,wing:0},look:{x:.6,y:.5},flames:[],sparks:[],hot:k==='run'?.8:0,blink:2,fire:0};
  function pic(t){var d=fit(c),cw=c.width,ch=c.height,z=Math.max(cw/s[2],ch/(s[2]*.62)),w=cw/z,h=ch/z,cx=s[0]+s[2]/2,cy=s[1]+s[2]*.31,X0=clamp(cx-w/2,0,W-w),Y0=clamp(cy-h/2,k==='turn'?-40:0,H-h);x.setTransform(1,0,0,1,0,0);x.fillStyle={brief:'#f3d31c',ask:'#f4e98f',run:'#f8f3e4',turn:'#f4e98f'}[k];x.fillRect(0,0,cw,ch);
    x.fillStyle={brief:'#f4e98f',ask:'#f3d31c',run:'#f3d31c',turn:'#f8f3e4'}[k];if(k==='run'){for(var i=0;i<18;i++){var a=i*Math.PI/9+t*.12;x.beginPath();x.moveTo(cw*.62,ch*.7);x.arc(cw*.62,ch*.7,cw*1.2,a,a+Math.PI/18);x.fill()}}else{var st=11*d;for(var yy=0;yy<ch;yy+=st)for(var xx=(yy/st%2)*st/2;xx<cw;xx+=st){var rr=st*.42*(1-yy/ch);x.beginPath();x.arc(xx,yy,Math.max(0,rr),0,7);x.fill()}}
    x.setTransform(z,0,0,z,-X0*z,-Y0*z);swap(o,function(){render(t)})}
  view(c,function(t,dt){o.blink-=dt;if(o.blink<0)o.blink=rnd(1.6,4);
    if(k==='brief')o.look={x:.78+((t*.35)%1)*.12,y:.62+Math.floor(t*.35%3)*.05};else o.look={x:.95,y:.75};if(k==='ask')o.look=follow(c,c.clientWidth/s[2],s[0],s[1]);
    o.pose.tail=Math.sin(t*1.7)*.04;o.pose.wing=k==='turn'?-.05+Math.sin(t*6)*.05:Math.sin(t*1.3)*.015;o.pose.head=k==='run'?.03:Math.sin(t*1.2)*.018;o.pose.jaw=k==='ask'?Math.max(0,Math.sin(t*9)*Math.sin(t*1.1))*.13:k==='run'?.2:0;
    if(k==='run'){o.fire=1;for(var i=0;i<3;i++){var an=rnd(.62,1.02),sp=rnd(320,560);o.flames.push({x:1085+rnd(-8,8),y:432+rnd(-6,6),vx:Math.cos(an)*sp*.55,vy:Math.sin(an)*sp*.75,r:rnd(13,27),a:0})}
      o.flames.forEach(function(q){q.a+=dt*2.1;q.x+=q.vx*dt;q.y+=q.vy*dt;if(q.y>548){q.y=548;q.vx+=rnd(-240,300);q.vy=-rnd(30,170)}q.vy-=260*dt*q.a});o.flames=o.flames.filter(function(q){return q.a<1})}
    pic(t)},function(){if(k==='run'&&!o.flames.length)for(var i=0;i<26;i++)o.flames.push({x:1090+i*2.2+rnd(-6,6),y:436+i*4.2,r:26,a:i/40});if(k==='run')o.pose.jaw=.2;pic(1.2)})});

/* ---- the sign-off ---- */
var pk4=$('#peek'),pg=pk4.getContext('2d'),up=0,duck=0;
function peek(t,dt){var d=fit(pk4),z=pk4.clientWidth/400,to=duck>0?0:1;duck-=dt;up+=(to-up)*Math.min(1,dt*(to?5:14));pg.setTransform(1,0,0,1,0,0);pg.clearRect(0,0,pk4.width,pk4.height);var oy=104+(1-up)*-330;pg.setTransform(d*z,0,0,d*z,-778*z*d,-oy*z*d);swap({g:pg,pose:{head:Math.sin(t*1.1)*.03,jaw:Math.max(0,Math.sin(t*.8)-.8)*.5,tail:0,wing:0},look:follow(pk4,z,778,oy),blink:(t%3.3)<.16?t%3.3:3},headshot)}
view(pk4,peek,function(){up=1;peek(.3,0)});pk4.onclick=function(){duck=.7;if(!moving)setMotion(true,true)};

/* ---- Draken reads the plan with you ---- */
var rd=$('#reader'),rg=rd.getContext('2d'),rl={x:.5,y:.9},rn=0;
function reader(t,dt){var d=fit(rd),z=rd.clientWidth/400,q=rd.getBoundingClientRect(),e=eyeOn||$('.sheet'),b=e.getBoundingClientRect(),run=ps&&ps.some(function(s){return s==='running'}),scan=Math.sin(t*(run?3.4:1.5))*b.width*.32;
 var tx=((b.left+b.width/2+scan-q.left)/z+778)/W,ty=((b.top+30-q.top)/z+104)/H;rl.x+=(tx-rl.x)*Math.min(1,dt*7);rl.y+=(ty-rl.y)*Math.min(1,dt*7);
 rg.setTransform(1,0,0,1,0,0);rg.clearRect(0,0,rd.width,rd.height);rg.setTransform(d*z,0,0,d*z,-778*z*d,-104*z*d);swap({g:rg,pose:{head:.035+Math.sin(t*1.2)*.02,jaw:run?Math.max(0,Math.sin(t*7))*.05:0,tail:0,wing:0},look:rl,blink:(t%3.7)<.16?t%3.7:3},headshot)}
view(rd,reader,function(){rl={x:.6,y:.95};reader(.4,0)});

/* ---- chapter bar and headline registration ---- */
var bar=$('#prog'),nl=$$('nav a[href^="#"]').filter(function(a){return a.getAttribute('href')!=='#main'}),sc4=nl.map(function(a){return document.querySelector(a.getAttribute('href'))}),bt=false;
function chap(){bt=false;bar.style.transform='scaleX('+scrollY/Math.max(1,document.documentElement.scrollHeight-innerHeight)+')';var c=-1,b=-1e9;sc4.forEach(function(s,i){var y=s.getBoundingClientRect().top;if(y<innerHeight*.4&&y>b){b=y;c=i}});nl.forEach(function(a,i){i===c?a.setAttribute('aria-current','true'):a.removeAttribute('aria-current')})}
addEventListener('scroll',function(){if(!bt){bt=true;requestAnimationFrame(chap)}},{passive:true});chap();
$$('main h2').forEach(function(h){h.classList.add('reg4');seen(h,function(){h.classList.add('in')},.6)});

setMotion(moving,false);
window.__d={breathe:breathe,pour:pour};
})();
