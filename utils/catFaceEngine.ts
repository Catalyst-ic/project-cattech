// @ts-nocheck
// CATTECH emotion engine. Extracted unchanged from CATTECH face preview.html
// with ONLY the preview page UI removed (buttons, captions, tour, page CSS).
// Usage: const face = createCatFace(svgElement); face.setEmotion('happy', 1);

export const EMOTIONS = ['neutral','happy','playful','sad','angry','surprised','scared','worried','curious','confused','thinking','shy','affection','sleepy','nap'];

let uid=0;
const rmq=typeof window!=='undefined'&&window.matchMedia?window.matchMedia('(prefers-reduced-motion: reduce)'):null;

const GAZE_RANGE={x:39,y:15};
const GLANCE_SPEED=19;
const BLINK_SQUASH={hMin:.08,wGrow:.06};
const MICRO_MOTION={scale:.01,drift:1.5,glow:.06};
const VOICE_BOB={y:2.5,glow:.15};

export const IDLE_YAWN_MS=60000;
export const IDLE_NAP_MS=120000;
export const IDLE_STANDBY_MS=180000;
export const THINK_DELAY_MS=15000;
export const COLOR_LEAD_MS=350;
export const SHAPE_MS=550;
export const COLOR_FADE_MS=900;
export const COLOR_LEAD_FAST_MS=120;
export const SHAPE_FAST_MS=220;

export function createCatFace(svg){
const id='_'+(++uid);
svg.setAttribute('viewBox','0 0 320 180');
svg.innerHTML=`<defs><filter id="ctg${id}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur id="ctgb${id}" stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><g id="face"><g id="eyes"></g><g id="ex"></g><g id="mo"><path id="mpo" fill="none" stroke="#e6fbff" stroke-linecap="round" stroke-linejoin="round" opacity="0"/><path id="mp" fill="none" stroke="#e6fbff" stroke-linecap="round" stroke-linejoin="round"/><ellipse id="tn" fill="#f87171"/></g></g>`;
const q=s=>svg.querySelector(s),
mk=(t,a,p)=>{const e=document.createElementNS('http://www.w3.org/2000/svg',t);for(const k in a)e.setAttribute(k,a[k]);(p||svg).appendChild(e);return e},
A=(e,a)=>{for(const k in a)e.setAttribute(k,a[k])},
hex=h=>[1,3,5].map(i=>parseInt(h.substr(i,2),16)),
C={cy:'#22d3ee',red:'#ff1f1f',blue:'#7aa2ff',pink:'#f472b6',sad:'#4f9fbd',dim:'#3b8aa0',nap:'#2f6f82',wor:'#38bdd8'},
N={sz:0,rr:1,wd:1,tc:0,ta:0,bc:0,bf:0,la:0,aL:0,aR:0,gx:0,gy:0,pr:0,pq:1,hs:0,ms:1,tilt:0,cur:0,fs:1,pa:.2,pin:0,pyf:0},K=[.55,1,1.4],
E={
neutral:{p:{pa:0},t:'Base face. Plain capsule eyes, no mouth.'},
happy:{p:{bc:.5,sz:.04,pa:0},m:'smile',d:300,t:'Round bright eyes, bottom lid curved up, smile. Soft is calm and relieved, strong is excited.'},
playful:{p:{bc:.32,tc:.1,ta:7,la:.5,gx:8,pa:0},m:'tongue',d:280,t:'Cheeky cheek-lifted eyes, one a little more squinted, big grin with the tongue inside.'},
sad:{p:{ta:-15,tc:.3,sz:-.04,gy:10},m:'frown',d:700,t:'Eyes looking down, outer corners drooping, small frown.'},
angry:{p:{ta:22,tc:.4,sz:-.02},m:'frown',c:C.red,f:'shake',d:240,t:'Deep slanted lids, strong red glow, frown, a small tremble.'},
surprised:{p:{sz:.1,wd:1.35,ms:1.1},m:'o',pop:1,d:140,t:'Wide bright capsule eyes, a small pop, round mouth.'},
scared:{p:{sz:.06,wd:1.25,ta:-8,gy:4,ms:.8},m:'o',c:C.blue,f:'dart',d:200,t:'Wide eyes in a cooler blue, quick nervous glances, a fine tremble.'},
worried:{p:{ta:-10,tc:.18,sz:-.06,gy:6,gx:-4,ms:.7},m:'wavy',c:C.wor,d:380,t:'Inner corners raised, smaller eyes glancing down and aside.'},
curious:{p:{cur:1,tilt:6,fs:.95,pin:.175,pyf:.025},m:'sq',d:320,t:'Tall capsule left eye, short right eye, faint inward pupils, head tilt, small square mouth.'},
confused:{p:{aL:.1,aR:-.1,tc:.1,la:-1,ta:-4,tilt:5,ms:.7},m:'skew',x:'q',f:'look',d:360,t:'One eye a bit lower-lidded, slow glances, head tilt, lopsided mouth, a floating "?".'},
thinking:{p:{sz:-.04,gy:-20,pa:0},f:'sweep',x:'bubble',d:360,t:'Eyes glance up and snap side to side, with a thought bubble.'},
shy:{p:{sz:-.08,tc:.14,ta:-5,gx:-12,gy:7,ms:.6},m:'smile',x:'blush',d:400,t:'Smaller eyes glancing down and away, soft blush cheeks, tiny smile.'},
affection:{p:{sz:.06,hs:15,bc:.12,ms:.8,pa:0},m:'smile',c:C.pink,x:'hearts',d:420,t:'Pink glow, heart pupils, floating hearts, slow blinks, purr pulse.'},
sleepy:{p:{tc:.5,sz:-.05,gy:4,pa:0},c:C.dim,f:'droop',d:800,t:'Drooping lids, slow blinks, dim eyes.'},
nap:{p:{tc:.9,sz:-.04,pa:0},c:C.nap,f:'breathe',x:'zzz',nob:1,d:900,t:'Eyes closed, gentle breathing, floating Zzz.'}},
vec=(e,l)=>{const k=K[l],p=E[e].p||{},v={};for(const n in N)v[n]=n in p?N[n]+(p[n]-N[n])*k:N[n];v.rr=Math.min(1,Math.max(.35,v.rr));v.tc=Math.min(.95,v.tc);v.bc=Math.min(.9,v.bc);v.cur=Math.min(1,v.cur);v.pa='pa' in p?p.pa:N.pa;
const c0=hex(C.cy),c1=hex(E[e].c||C.cy),f=Math.min(1,k);v.r=c0[0]+(c1[0]-c0[0])*f;v.g=c0[1]+(c1[1]-c0[1])*f;v.b=c0[2]+(c1[2]-c0[2])*f;return v},
CY_RGB=hex(C.cy),
colStr=(r,g,b)=>Math.hypot(r-CY_RGB[0],g-CY_RGB[1],b-CY_RGB[2])/442,
isCol=(r,g,b)=>colStr(r,g,b)>.03,
easeIO=u=>u<.5?4*u*u*u:1-Math.pow(-2*u+2,3)/2,
sm=x=>{const t=Math.max(0,Math.min(1,x));return t*t*(3-2*t)},
sp=(u,w,d)=>Math.exp(-d*u)*Math.sin(w*u),
ENT={
  happy:[.55,(u,a)=>({fy:-10.8*a*sp(u,13.5,5.5),tc:.14*a*Math.exp(-8*u)*Math.max(0,Math.sin(u*15))})],
  playful:[.65,(u,a)=>({tl:5.2*a*sp(u,22,2.8),gx:7*a*Math.sin(Math.PI*Math.max(0,(u-.25)/.4))})],
  sad:[.75,(u,a)=>{const p=u<.25?sm(u/.25):1-sm((u-.25)/.5);return{gy:8*a*p,tc:.12*a*p}}],
  worried:[.60,(u,a)=>{const p=Math.pow(Math.abs(Math.sin(Math.PI*u/.3)),.9)*(1-.25*(u/.6));return{gx:-6.5*a*p,gy:4.5*a*p,tl:-2.2*a*p}}],
  shy:[.70,(u,a)=>{const w=u<.15?sm(u/.15):u<.42?1-1.4*sm((u-.15)/.27):-.4*(1-sm((u-.42)/.28));return{gx:-10*a*w,gy:7*a*w}}],
  surprised:[.50,(u,a)=>{const s=.23*a*sp(u,16,7.5);return{sz:s,fs:s}}],
  scared:[.45,(u,a)=>{const f=u<.08?sm(u/.08):1-sm((u-.08)/.37),tr=u<.4?sp(u,48,6.5):0;return{fs:-.06*a*f,fy:-3.5*a*f,gx:2.5*a*tr,tl:1.8*a*tr}}],
  angry:[.48,(u,a)=>{if(u<.08){const w=Math.sin(Math.PI*u/.08);return{sz:.05*a*w,tc:-.08*a*w}}const s=sp(u-.08,19,9);return{tc:.26*a*s,ta:8*a*s,sz:-.04*a*s}}],
  curious:[.55,(u,a)=>({tl:12.5*a*sp(u,12.5,6.5)})],
  confused:[.65,(u,a)=>({tl:4*a*sp(u,21,2.8)})],
  thinking:[.60,(u,a)=>({gy:-16*a*sp(u,11.5,6)})],
  affection:[.75,(u,a)=>{const p=Math.sin(Math.PI*u/.75);return{fs:.05*a*p,tl:-3.5*a*p}}],
  sleepy:[.78,(u,a)=>{const p=Math.sin(Math.PI*u/.78);return{fy:5*a*p,tl:2.5*a*p,tc:.14*a*p}}],
  nap:[.80,(u,a)=>{const p=Math.sin(Math.PI*u/.8);return{fy:4*a*p,tc:.08*a*p}}],
  neutral:[.42,(u,a)=>({fs:.02*a*Math.sin(Math.PI*u/.42)})]
},
EK=['gx','gy','fy','tl','fs','sz','tc','ta'],
l2c=(x0,y0,x1,y1)=>[x0+(x1-x0)/3,y0+(y1-y0)/3,x0+2*(x1-x0)/3,y0+2*(y1-y0)/3,x1,y1],
q2c=(x0,y0,qx,qy,x1,y1)=>[x0+(2/3)*(qx-x0),y0+(2/3)*(qy-y0),x1+(2/3)*(qx-x1),y1+(2/3)*(qy-y1),x1,y1],
split1=(x0,y0,s,t)=>{
  const[c1x,c1y,c2x,c2y,x3,y3]=s,u=1-t,
  m1x=u*x0+t*c1x,m1y=u*y0+t*c1y,m2x=u*c1x+t*c2x,m2y=u*c1y+t*c2y,m3x=u*c2x+t*x3,m3y=u*c2y+t*y3,
  n1x=u*m1x+t*m2x,n1y=u*m1y+t*m2y,n2x=u*m2x+t*m3x,n2y=u*m2y+t*m3y,
  px=u*n1x+t*n2x,py=u*n1y+t*n2y;
  return[[m1x,m1y,n1x,n1y,px,py],[n2x,n2y,m3x,m3y,x3,y3]];
},
splitC=(x0,y0,s,n)=>{
  let cur=[x0,y0,...s];const out=[];
  for(let k=n;k>1;k--){const[a,b]=split1(cur[0],cur[1],cur.slice(2),1/k);out.push(...a);cur=[a[4],a[5],...b]}
  out.push(...cur.slice(2));return out;
},
splitL=(x0,y0,x1,y1,n)=>{const out=[];for(let i=0;i<n;i++){const a=i/n,b=(i+1)/n;out.push(...l2c(x0+(x1-x0)*a,y0+(y1-y0)*a,x0+(x1-x0)*b,y0+(y1-y0)*b))}return out},
splitQ=(x0,y0,qx,qy,x1,y1,n)=>splitC(x0,y0,q2c(x0,y0,qx,qy,x1,y1),n),
revS=(x0,y0,segs)=>{const out=[];for(let i=segs.length-6;i>=0;i-=6){const px=i===0?x0:segs[i-2],py=i===0?y0:segs[i-1];out.push(segs[i+2],segs[i+3],segs[i],segs[i+1],px,py)}return out},
ELL_K=(4/3)*Math.tan(Math.PI/24),
mPts=(tp,o)=>{
  if(tp=='pill')return[-10,0,...splitL(-10,0,10,0,6),...splitL(10,0,-10,0,6)];
  if(tp=='smile'){const b=splitQ(16,-4,0,8+o*16,-16,-4,6),t=o>.2?splitL(-16,-4,16,-4,6):splitQ(-16,-4,0,8+o*16,16,-4,6);return[-16,-4,...t,...b]}
  if(tp=='tongue')return[-16,-4,...splitL(-16,-4,16,-4,6),...splitQ(16,-4,0,12+o*12,-16,-4,6)];
  if(tp=='frown'){const t=splitQ(-12,5,0,-5-o*6,12,5,6),b=o>.02?splitQ(12,5,0,-5+o*9.5,-12,5,6):splitQ(12,5,0,-5-o*6,-12,5,6);return[-12,5,...t,...b]}
  if(tp=='skew'){const t=splitQ(-9,1,0,-2-o*3,9,3,6),b=o>.02?splitQ(9,3,0,2+o*11,-9,1,6):splitQ(9,3,0,-2-o*3,-9,1,6);return[-9,1,...t,...b]}
  if(tp=='wavy'){
    const y0=o>.02?-o*2:0,h=o>.02?5+o*3:5,
    t=[...q2c(-14,y0,-10.5,y0-h,-7,y0),...splitQ(-7,y0,-3.5,y0+h,0,y0,2),...splitQ(0,y0,3.5,y0-h,7,y0,2),...q2c(7,y0,10.5,y0+h,14,y0)],
    b=o>.02?splitQ(14,y0,0,o*14,-14,y0,6):revS(-14,y0,t);
    return[-14,y0,...t,...b];
  }
  if(tp=='sq'){
    const h=4.5*(1+o),v=h-2.7;
    return[-4.5,0,
      ...l2c(-4.5,0,-4.5,-v),...q2c(-4.5,-v,-4.5,-h,-1.8,-h),...l2c(-1.8,-h,0,-h),...l2c(0,-h,1.8,-h),...q2c(1.8,-h,4.5,-h,4.5,-v),...l2c(4.5,-v,4.5,0),
      ...l2c(4.5,0,4.5,v),...q2c(4.5,v,4.5,h,1.8,h),...l2c(1.8,h,0,h),...l2c(0,h,-1.8,h),...q2c(-1.8,h,-4.5,h,-4.5,v),...l2c(-4.5,v,-4.5,0)];
  }
  if(tp=='o'){
    const rx=6,ry=5+o*8,out=[-rx,0];
    for(let i=0;i<12;i++){
      const a0=Math.PI-i*(Math.PI/6),a1=Math.PI-(i+1)*(Math.PI/6),
      x0=rx*Math.cos(a0),y0=-ry*Math.sin(a0),x1=rx*Math.cos(a1),y1=-ry*Math.sin(a1),
      t0x=rx*Math.sin(a0),t0y=ry*Math.cos(a0),t1x=rx*Math.sin(a1),t1y=ry*Math.cos(a1);
      out.push(x0+ELL_K*t0x,y0+ELL_K*t0y,x1-ELL_K*t1x,y1-ELL_K*t1y,x1,y1);
    }
    return out;
  }
  return[-5,0,...splitL(-5,0,5,0,6),...splitL(5,0,-5,0,6)];
},
mPath=p=>{let s=`M${p[0].toFixed(2)} ${p[1].toFixed(2)}`;for(let i=2;i<p.length;i+=6)s+=`C${p[i].toFixed(2)} ${p[i+1].toFixed(2)} ${p[i+2].toFixed(2)} ${p[i+3].toFixed(2)} ${p[i+4].toFixed(2)} ${p[i+5].toFixed(2)}`;return s+'Z'},
mStyle=(tp,o)=>{
  if(tp=='sq')return{sw:1.5,sr:165,sg:243,sb:252,fo:0};
  if(tp=='pill')return{sw:4+o*14,sr:230,sg:251,sb:255,fo:0};
  if(tp=='none')return{sw:2.5,sr:230,sg:251,sb:255,fo:0};
  return{sw:3+o*3,sr:230,sg:251,sb:255,fo:(tp=='tongue'||(tp=='smile'&&o>.2))?1:0};
},
ywPath=k=>{const rx=Math.max(1.5,12*(.2+.8*k)),topY=-14*k,botY=22*k,ym=2*k,ct=rx*.76,cb=rx*.68,st=topY+(ym-topY)*.35,sb=ym+(botY-ym)*.62;return`M0 ${topY}C${ct} ${topY} ${rx} ${st} ${rx} ${ym}C${rx} ${sb} ${cb} ${botY} 0 ${botY}C${-cb} ${botY} ${-rx} ${sb} ${-rx} ${ym}C${-rx} ${st} ${-ct} ${topY} 0 ${topY}Z`},
HP='M0 9C-16-3-9-13-4-13C-1.5-13 0-11 0-9C0-11 1.5-13 4-13C9-13 16-3 0 9Z';
const eyes=[-1,1].map((s,i)=>{const m=mk('mask',{id:`ctm${id}_${i}`,maskUnits:'userSpaceOnUse',x:0,y:0,width:320,height:180},q('defs')),mt=mk('g',{},m),
o={s,cx:160+s*60,mt,mw:mk('rect',{fill:'#fff'},mt),lt:mk('rect',{fill:'#000'},mt),lb:mk('ellipse',{fill:'#000'},mt),lf:mk('rect',{fill:'#000'},mt)},
f=mk('g',{filter:`url(#ctg${id})`},q('#eyes')),k=mk('g',{mask:`url(#ctm${id}_${i})`},f);
o.et=mk('g',{},k);o.ey=mk('rect',{},o.et);o.pu=mk('ellipse',{fill:'#000'},o.et);o.hr=mk('path',{d:HP,fill:'#8d1b52'},o.et);return o}),
ex=q('#ex'),X={hearts:[0,1,2].map(()=>mk('path',{d:HP,fill:'#f472b6'},ex)),
zzz:[12,16,20].map(n=>{const e=mk('text',{'font-weight':700,fill:'#9fdcec','font-size':n,'font-family':'system-ui,sans-serif'},ex);e.textContent='z';return e}),
bubble:mk('g',{stroke:'#bfeaf5','stroke-width':2.5,fill:'none'},ex),blush:mk('g',{stroke:'#f9a8d4','stroke-width':3,'stroke-linecap':'round',fill:'none'},ex),
q:mk('text',{fill:'#bfeaf5','font-size':34,'font-weight':700,x:166,y:62,'font-family':'system-ui,sans-serif'},ex)};
X.q.textContent='?';
mk('circle',{cx:230,cy:62,r:3},X.bubble);mk('circle',{cx:240,cy:52,r:5},X.bubble);mk('ellipse',{cx:262,cy:32,rx:24,ry:15},X.bubble);
[254,262,270].forEach(x=>mk('circle',{cx:x,cy:32,r:2,fill:'#bfeaf5',stroke:'none'},X.bubble));
mk('path',{d:'M60 114l5-8M68 115l5-8M76 116l5-8M244 116l-5-8M252 115l-5-8M260 114l-5-8',stroke:'#ff8fb8','stroke-width':2.2,'stroke-linecap':'round',fill:'none'},X.blush);
const face=q('#face'),gb=q('#ctgb'+id),mo=q('#mo'),mp=q('#mp'),mpo=q('#mpo'),tn=q('#tn');
let emo='neutral',lv=1,bEmo='neutral',bLv=1,P=vec('neutral',1),sTw=null,cTw=null,bl=null,nb=2000,gz={x:0,y:0,tx:0,ty:0,n:0,q:null},mW={none:1},mCur='none',mTw=null,mOp=0,mSnapOp=0,lvl=0,spk=0,spkL=null,idle=1,sway=0,curT=0,curMod=0,lisT=0,lisMod=0,thkT=0,thkMod=0,fl=null,ent=null,eo={gx:0,gy:0,fy:0,tl:0,fs:0,sz:0,tc:0,ta:0},idleMs=0,idlePause=0,idleStage='none',stbyPhase='none',stbyT0=0,pwrCb=null,wakeRet=0,napWake=null,yw=null,ywCanc=null,yS={m:0,sz:0,gy:0,fy:0,tl:0,tc:0,bc:0,sq:0,gl:1,trb:0},swS=0,lsg=0,xT='',xa=0,xd=0,last=0,raf=0;
function trigBlink(now){const s=emo=='affection'||emo=='sleepy';bl={t0:now,c:s?380:90,h:s?150:40,o:s?450:150,slow:s?1:0};nb=now+(s?3500:2400)+Math.random()*3500;if(!s&&Math.random()<.15)nb=now+300}
function startEnt(e,l){const s=ENT[e];if(!s)return;const rm=rmq&&rmq.matches?.5:1;if(e=='neutral'){gz.tx=0;gz.ty=0;gz.q=null;gz.n=performance.now()+900}ent={e,t0:performance.now(),dur:s[0],fn:s[1],a:K[l]*rm,base:{...eo}}}
function foldMouth(to,w){const n={};for(const k in mW){const v=mW[k]*(1-w);if(v>1e-4)n[k]=v}if(w>1e-4)n[to]=(n[to]||0)+w;mW=n}
function go(e,l){
  if(!E[e])return;
  const now=performance.now(),ch=e!==emo,settledSame=!ch&&!sTw&&!cTw;
  if(sTw){const u=now<sTw.t0?0:sTw.dur<=0?1:Math.min(1,(now-sTw.t0)/sTw.dur);foldMouth(sTw.mTo,easeIO(u))}
  else if(mTw){const u=mTw.dur<=0?1:Math.min(1,(now-mTw.t0)/mTw.dur);foldMouth(mTw.to,easeIO(u));mTw=null}
  else{mW={[mCur]:1}}
  emo=e;lv=l;
  const B=vec(e,l),pop=!!(E[e].pop||(e=='happy'&&l==2)),rm=rmq&&rmq.matches?.5:1,fast=e=='surprised'||e=='scared',
  cLeadMs=(fast?COLOR_LEAD_FAST_MS:COLOR_LEAD_MS)*rm,sMs=(fast?SHAPE_FAST_MS:SHAPE_MS)*rm,cFadeMs=COLOR_FADE_MS*rm,
  curCol=isCol(P.r,P.g,P.b),tgtCol=isCol(B.r,B.g,B.b),cDiff=Math.hypot(B.r-P.r,B.g-P.g,B.b-P.b);
  let sDelay=0,sDur=sMs,cDelay=0,cDur=0;
  if(settledSame||!ch){if(cDiff>1)cDur=sMs}
  else if(!curCol&&!tgtCol){cDur=0}
  else if(curCol&&tgtCol){if(cDiff>2){cDelay=sMs*.5;cDur=sMs*.5}}
  else if(!curCol&&tgtCol){cDur=cLeadMs;sDelay=cLeadMs*.85}
  else{cDelay=sMs*.85;cDur=cFadeMs}
  const mTo=E[e].m||(effSpkNow()?'pill':'none'),mKeys=Object.keys(mW);
  if(mKeys.length===1&&mKeys[0]===mTo){mCur=mTo}
  mSnapOp=mOp;
  const A={};for(const n in N)A[n]=P[n];
  const xEnd=E[e].x||(thkT?'bubble':'');
  sTw={A,B,t0:now+sDelay,dur:sDur,pop,ent:ch?{e,l}:null,mTo,xStart:xT,xStartA:xa,xEnd};
  if(cDur>0)cTw={A:[P.r,P.g,P.b],B:[B.r,B.g,B.b],t0:now+cDelay,dur:cDur};
  else{P.r=B.r;P.g=B.g;P.b=B.b;cTw=null}
}
function effSpkNow(){return fl?0:spk}
function evalYawn(now,t){
  let s={m:0,sz:0,gy:0,fy:0,tl:0,tc:0,bc:0,sq:0,gl:1,trb:0};
  if(yw){
    const u=(now-yw.t0)/1000;
    if(u<0){yS=s;return s}
    if(u<.3){const p=sm(u/.3);s.sz=.04*p;s.gy=-4*p;s.fy=-3*p;s.tl=-2*p}
    else if(u<1.2){const p=sm((u-.3)/.9);s.m=p;s.sz=.04*(1-p);s.gy=-4*(1-p);s.fy=-3+2*p;s.tl=-2-p;s.tc=.42*p;s.bc=.65*p;s.sq=.55*p;s.gl=1-.1*p}
    else if(u<1.7){const p=(u-1.2)/.5;s.m=1;s.fy=-1;s.tl=-3;s.tc=.42;s.bc=.65;s.sq=.55;s.gl=.9;s.trb=.6*Math.sin(t*36)*Math.sin(Math.PI*p)}
    else if(u<2.4){const p=sm((u-1.7)/.7),o=sm(Math.min(1,p/.55)),bk=p>.35?Math.sin(Math.PI*sm((p-.35)/.65)):0;s.m=1-p;s.fy=-1*(1-p);s.tl=-3*(1-p);s.tc=Math.max(.42*(1-o),bk);s.bc=.65*(1-o);s.sq=.55*(1-o);s.gl=.9+.1*p}
    else{yw=null}
  }else if(ywCanc){
    const p=sm((now-ywCanc.t0)/150);
    if(p>=1){ywCanc=null}
    else{const k=1-p,c=ywCanc;s={m:c.m*k,sz:c.sz*k,gy:c.gy*k,fy:c.fy*k,tl:c.tl*k,tc:c.tc*k,bc:c.bc*k,sq:c.sq*k,gl:1+(c.gl-1)*k,trb:0}}
  }
  yS=s;return s;
}
function cancelYawn(now){if(yw){ywCanc={...yS,t0:now};yw=null}}
function frame(now){raf=requestAnimationFrame(frame);
if(stbyPhase=='asleep'){last=now;return}
const rawDt=last?Math.max(0,now-last):0;
const dt=Math.min(.05,rawDt/1000);last=now;const t=now/1000;
if(stbyPhase=='entering'){
  const u=(now-stbyT0)/1000;
  if(u>=.9){stbyPhase='asleep';face.setAttribute('opacity',0);if(pwrCb)pwrCb(true);return}
  const p1=sm(u/.45),p2=sm((u-.45)/.27),p3=sm((u-.72)/.18);
  xa=Math.max(0,xa-dt/.15);mOp=Math.max(0,mOp-dt/.12);
  const xo=xa*(lv?1:.65);
  X.hearts.forEach((h,i)=>{const p=(t*.45+i/3)%1;A(h,{transform:`translate(${[140,162,184][i]} ${108-p*58}) scale(${.6+.15*i})`,opacity:xT=='hearts'?xo*(1-p):0})});
  X.zzz.forEach((z,i)=>{const p=(t*.35+i*.3)%1;A(z,{x:[170,184,200][i],y:[100,80,56][i]-p*10,opacity:xT=='zzz'?xo*(1-p*.6):0})});
  A(X.bubble,{transform:`translate(-30 ${Math.sin(t*2)*1.5-10})`,opacity:xT=='bubble'?xo:0});A(X.blush,{opacity:xT=='blush'?xo:0});A(X.q,{opacity:xT=='q'?xo:0});
  if(mOp>0){A(mp,{opacity:mOp});if(tn.getAttribute('opacity')>0)A(tn,{opacity:mOp})}else{mp.setAttribute('opacity',0);tn.setAttribute('opacity',0)}
  mpo.setAttribute('opacity',0);
  const col=`rgb(${P.r|0},${P.g|0},${P.b|0})`;
  eyes.forEach((o,i)=>{const c=P.cur,a=i?P.aR:P.aL,W0=46.8*(1+P.sz+a)*P.wd,H0=64.8*(1+P.sz+a),Wp=W0+((i?43.2:46.8)-W0)*c,Hp=H0+((i?21.6:64.8)-H0)*c,
  W=Wp+(4.5-Wp)*p2,H=(Hp+(3.5-Hp)*p1)+(4.5-3.5)*p2,rx=Math.min(W,H)/2,
  ax=i?262.4-W/2:57.6+W/2,cxCenter=i?239:81,cx0=ax+(cxCenter-ax)*p2,cy0=72+((i?3.6:-3.6)*c)*(1-p1),tr=`translate(${cx0} ${cy0})`,tc0=P.tc*(1-p1);
  A(o.mt,{transform:tr});A(o.et,{transform:tr});
  for(const r of[o.mw,o.ey])A(r,{x:-W/2,y:-H/2,width:W,height:H,rx});
  A(o.ey,{fill:col});A(o.lt,{x:-W*.7,y:-H/2+tc0*H-2*H,width:W*1.4,height:2*H,transform:`rotate(${-o.s*P.ta*(1-p1)} 0 ${-H/2+tc0*H})`});
  A(o.lb,{cx:0,cy:H/2+H*.6-P.bc*(1-p1)*H*.62,rx:W*.85,ry:H*.6});A(o.lf,{x:-W,y:H/2-P.bf*(1-p1)*H,width:2*W,height:H});
  A(o.pu,{opacity:0});A(o.hr,{opacity:0})});
  A(face,{opacity:Math.max(0,1-p3)});
  return;
}
if(stbyPhase=='waking'){
  const u=(now-stbyT0)/1000;
  if(u>=.7){
    stbyPhase='none';face.removeAttribute('opacity');idleMs=0;startEnt('neutral',1);
    if(bEmo!='neutral'||bLv!=1)wakeRet=now+260;
  }else{
    const p1=sm(u/.16),p2=sm((u-.16)/.22),p3=sm((u-.38)/.32);
    const W=4.5+(46.8-4.5)*p2,H=(4.5-1*p2)+(64.8-3.5)*p3,rx=Math.min(W,H)/2,col=`rgb(${P.r|0},${P.g|0},${P.b|0})`;
    eyes.forEach((o,i)=>{const cxC=i?239:81,cxE=i?262.4-W/2:57.6+W/2,cx0=cxC+(cxE-cxC)*p3,tr=`translate(${cx0} 72)`;
    A(o.mt,{transform:tr});A(o.et,{transform:tr});for(const r of[o.mw,o.ey])A(r,{x:-W/2,y:-H/2,width:W,height:H,rx});
    A(o.ey,{fill:col});A(o.lt,{x:-W*.7,y:-H/2-2*H,width:W*1.4,height:2*H,transform:'rotate(0 0 0)'});
    A(o.lb,{cx:0,cy:H*2,rx:W,ry:H});A(o.lf,{x:-W,y:H,width:2*W,height:H});A(o.pu,{opacity:0});A(o.hr,{opacity:0})});
    mp.setAttribute('opacity',0);mpo.setAttribute('opacity',0);tn.setAttribute('opacity',0);
    A(face,{opacity:p1,transform:'translate(0 0)'});A(gb,{stdDeviation:4*(.8+.3*K[lv])});
    return;
  }
}
if(wakeRet&&now>=wakeRet){wakeRet=0;if(idleStage=='none'&&stbyPhase=='none'&&!fl&&(emo!==bEmo||lv!==bLv))go(bEmo,bLv)}
if(fl&&now>=fl.until){fl=null;go(bEmo,bLv)}
if(stbyPhase=='none'&&!fl){
  if(idlePause||!idle||spk){idleMs=0}
  else{
    idleMs+=rawDt;
    if(idleMs>=IDLE_STANDBY_MS&&idleStage!='standby'){
      idleStage='standby';stbyPhase='entering';stbyT0=now;yw=null;ywCanc=null;
    }else if(idleMs>=IDLE_NAP_MS&&idleStage!='nap'&&idleStage!='standby'){
      cancelYawn(now);idleStage='nap';go('nap',1);
    }else if(idleMs>=IDLE_YAWN_MS&&idleStage=='none'){
      if(emo!='neutral'){idleStage='yawnWait';go('neutral',1)}
      else{idleStage='yawned';if(!spk&&!lisT&&!thkT&&!yw)yw={t0:now}}
    }
    if(idleStage=='yawnWait'&&emo=='neutral'&&!sTw&&!cTw){
      idleStage='yawned';if(!spk&&!lisT&&!thkT&&!yw)yw={t0:now};
    }
  }
}
const e=E[emo],k=K[lv];
const wantCur=(curT&&emo!='nap'&&emo!='sleepy'&&emo!='curious')?1:0;curMod+=(wantCur-curMod)*Math.min(1,dt*10);
const effSpk=fl?0:spk,canReact=!fl&&!effSpk&&emo=='neutral'&&idleStage=='none',wantThk=canReact&&thkT?1:0,wantLis=canReact&&!wantThk&&lisT?1:0;
lisMod=wantLis?Math.min(1,lisMod+dt/.2):Math.max(0,lisMod-dt/.3);thkMod+=(wantThk-thkMod)*Math.min(1,dt*9);
const lisE=lisMod*lisMod*(3-2*lisMod);
if(yw&&(effSpk||wantLis||wantThk||fl||emo!='neutral'))cancelYawn(now);
const ywS=evalYawn(now,t);
let shapeU=1,sMorphW=0;
if(sTw){
  if(now>=sTw.t0){
    const u=sTw.dur<=0?1:Math.min(1,(now-sTw.t0)/sTw.dur);shapeU=u;
    const f=easeIO(u);sMorphW=f;
    for(const n in N)P[n]=sTw.A[n]+(sTw.B[n]-sTw.A[n])*f;
    if(sTw.pop&&u>.55){const pb=Math.sin(Math.PI*sm((u-.55)/.45));P.sz+=.06*pb;P.wd+=.08*pb;P.ms+=.05*pb}
    if(sTw.ent&&u>=.6){const ce=sTw.ent;sTw.ent=null;startEnt(ce.e,ce.l)}
    if(u>=1){for(const n in N)P[n]=sTw.B[n];mW={[sTw.mTo]:1};mCur=sTw.mTo;sMorphW=1;sTw=null}
  }else{shapeU=0;sMorphW=0}
}
if(cTw&&now>=cTw.t0){
  const u=cTw.dur<=0?1:Math.min(1,(now-cTw.t0)/cTw.dur),f=easeIO(u);
  P.r=cTw.A[0]+(cTw.B[0]-cTw.A[0])*f;P.g=cTw.A[1]+(cTw.B[1]-cTw.A[1])*f;P.b=cTw.A[2]+(cTw.B[2]-cTw.A[2])*f;
  if(u>=1){P.r=cTw.B[0];P.g=cTw.B[1];P.b=cTw.B[2];cTw=null}
}
let ba=0;
if(!bl&&now>nb&&!e.nob)trigBlink(now);
if(bl){const u=now-bl.t0;if(u<bl.c)ba=u/bl.c;else if(u<bl.c+bl.h)ba=1;else if(u<bl.c+bl.h+bl.o)ba=1-(u-bl.c-bl.h)/bl.o;else bl=null}
if(ent){const u=(now-ent.t0)/1000;if(u>=ent.dur){ent=null;for(const n of EK)eo[n]=0}else{const tp=u>ent.dur*.75?1-sm((u-ent.dur*.75)/(ent.dur*.25)):1,bf=u<.1?1-sm(u/.1):0,T=ent.fn(u,ent.a);for(const n of EK)eo[n]=ent.base[n]*bf+(T[n]||0)*tp}}
let wakeFy=0;if(napWake){const wu=(now-napWake.t0)/1000;if(wu>=napWake.dur)napWake=null;else wakeFy=-3.2*Math.sin(Math.PI*(wu/napWake.dur))}
const gf=(idle?(e.f=='shake'||e.f=='droop'||e.f=='breathe'||e.f=='dart'||e.f=='sweep'?.2:1):0)*(1-.8*thkMod)*(1-lisE)*(1-Math.min(1,ywS.sq*1.8));
if(!idle){gz.tx=0;gz.ty=0;gz.q=null}else if(now>gz.n){const ox=gz.tx,oy=gz.ty;if(gz.q){gz.tx=gz.q.tx;gz.ty=gz.q.ty;gz.n=now+gz.q.d;gz.q=null}else if(!wantLis&&!wantThk&&!yw&&gf>.4&&Math.random()<.2){const hl=400+Math.random()*300,tr=Math.random()<.65;gz.tx=-GAZE_RANGE.x*(.85+Math.random()*.15);gz.ty=(Math.random()*2-1)*GAZE_RANGE.y*.45;gz.q={tx:tr?GAZE_RANGE.x*(.85+Math.random()*.15):0,ty:tr?(Math.random()*2-1)*GAZE_RANGE.y*.45:0,d:1200+Math.random()*2300};gz.n=now+hl}else{gz.n=now+1200+Math.random()*2300;const c=Math.random()<.3;gz.tx=c?0:(Math.random()*2-1)*GAZE_RANGE.x;gz.ty=c?0:(Math.random()*2-1)*GAZE_RANGE.y}if(!bl&&!e.nob&&!yw&&Math.hypot((gz.tx-ox)*gf/GAZE_RANGE.x,(gz.ty-oy)*gf/GAZE_RANGE.y)>.4)trigBlink(now)}
const swT=e.f=='sweep'?(Math.sin(t*1.1)>0?1:-1)*11:e.f=='dart'?(Math.sin(t*2.6)+Math.sin(t*4.1)>.3?1:-1)*8:e.f=='look'?Math.sin(t*.9)*9+Math.sin(t*2.3)*3:thkMod>.05?(Math.sin(t*1.1)>0?1:-1)*11*thkMod:0;swS+=(swT-swS)*Math.min(1,dt*(e.f=='look'?30:10));const sw=swS,sg=Math.sin(t*1.1)>0?1:-1;if((e.f=='sweep'||wantThk)&&sg!==lsg&&!bl)bl={t0:now,c:90,h:30,o:130,slow:0};lsg=sg;
const gs=1-Math.exp(-dt*GLANCE_SPEED);gz.x+=(gz.tx*gf-gz.x)*gs;gz.y+=(gz.ty*gf-gz.y)*gs;
const mm=idle&&!e.f&&!wantThk&&!yw?1:0,dX=mm*(1-lisE)*MICRO_MOTION.drift*Math.sin(t*.7+.4),dY=mm*(1-lisE)*MICRO_MOTION.drift*.65*Math.sin(t*.53+1.9);
const gx=P.gx+gz.x*(1-lisE)+dX+sw+eo.gx,gy=P.gy+gz.y*(1-lisE)+dY-8*lisE-20*thkMod+eo.gy+ywS.gy,jit=e.f=='jit'?Math.sin(t*37)*2:0,tu=Math.max(-1,Math.min(1,gx/14));
const tg=effSpk?(spkL!=null?spkL:(Math.sin(t*11)+Math.sin(t*6.7+1)+2)/4*(.55+.45*Math.random())):0;lvl+=(tg-lvl)*(1-Math.exp(-dt/(tg>lvl?.02:.044)));if(tg===0&&lvl<.01)lvl=0;const op=lvl,vBob=idle&&!fl?lvl:0;
const baLid=bl&&bl.slow?ba:0,bsq=bl&&!bl.slow?ba:0;
const col=`rgb(${P.r|0},${P.g|0},${P.b|0})`;
eyes.forEach((o,i)=>{const a=(i?P.aR:P.aL)+(i?-.22:.07)*curMod,szR=.1*lisE-.04*thkMod+eo.sz+ywS.sz,c=P.cur,W0=46.8*(1+P.sz+szR+a)*P.wd,H0=64.8*(1+P.sz+szR+a),Wp=(W0+((i?43.2:46.8)-W0)*c)*(tu*(i?1:-1)>0?1-.2*Math.abs(tu):1+.06*Math.abs(tu)),Hp=H0+((i?21.6:64.8)-H0)*c,W=Wp*(1+BLINK_SQUASH.wGrow*bsq+.04*ywS.sq),H=Hp*(1-(1-BLINK_SQUASH.hMin)*bsq)*(1-ywS.sq),ry=H*.6,rrx=P.rr+((i?.333:1)-P.rr)*c,dy=(i?3.6:-3.6)*c+(i?2.5:-2.5)*curMod;
let tc=P.tc*(1+(i?-P.la:P.la))+(e.f=='droop'?.12*Math.sin(t*.8):0)+eo.tc+ywS.tc;tc=Math.min(1,Math.max(0,tc,baLid));
const rx=rrx*Math.min(W,H)/2,cx0=Math.max(W/2+2,Math.min(320-W/2-2,(i?262.4-W/2:57.6+W/2)+gx*.45)),cy0=Math.max(H/2+2,Math.min(180-H/2-2,72+dy+gy*.45)),tr=`translate(${cx0} ${cy0})`,ye=-H/2+tc*H,lim=Math.max(0,W/2-W*.125-2),limy=Math.max(0,H/2-H*.125-2),
px=Math.max(-lim,Math.min(lim,(i?-1:1)*P.pin*W+gx*.5+jit)),py=Math.max(-limy,Math.min(limy,P.pyf*H+gy*.5));
A(o.mt,{transform:tr});A(o.et,{transform:tr});
for(const r of[o.mw,o.ey])A(r,{x:-W/2,y:-H/2,width:W,height:H,rx});
A(o.ey,{fill:col});
A(o.lt,{x:-W*.7,y:ye-2*H,width:W*1.4,height:2*H,transform:`rotate(${-o.s*(P.ta+eo.ta)*(1-ba)} 0 ${ye})`});
const ywBc=Math.min(.9,P.bc+ywS.bc);
A(o.lb,{cx:0,cy:H/2+ry-ywBc*H*.62,rx:W*.85,ry});A(o.lf,{x:-W,y:H/2-P.bf*H,width:2*W,height:H});
A(o.pu,{cx:px,cy:py,rx:W*.125,ry:H*.125,'fill-opacity':P.pa});
A(o.hr,{transform:`translate(${px} ${py}) scale(${Math.max(0,P.hs)/16})`,opacity:Math.min(1,P.hs/8)})});
const ywOp=ywS.m>0.02?Math.min(1,ywS.m*4):0;
if(ywOp>0){
  mpo.setAttribute('opacity',0);mp.removeAttribute('transform');
  A(mp,{d:ywPath(ywS.m),'stroke-width':2.5+1.2*ywS.m,stroke:'#e6fbff',fill:'#0b2d38','fill-opacity':1,opacity:ywOp});
  const tOp=Math.max(0,Math.min(1,(ywS.m-.15)*1.5))*ywOp;
  if(tOp>0)A(tn,{cx:0,cy:22*ywS.m-5*ywS.m,rx:Math.max(1,6.2*ywS.m),ry:Math.max(.8,4.2*ywS.m),opacity:tOp});else tn.setAttribute('opacity',0);
}else{
  mpo.setAttribute('opacity',0);mp.removeAttribute('transform');
  const wantM=e.m||(effSpk?'pill':'none');
  let mTarget=mCur,mWeight=0;
  if(sTw){
    sTw.mTo=wantM;mTarget=wantM;mWeight=sMorphW;
  }else{
    if(mTw){
      if(mTw.to!==wantM){const u=mTw.dur<=0?1:Math.min(1,(now-mTw.t0)/mTw.dur);foldMouth(mTw.to,easeIO(u));mSnapOp=mOp;mTw={to:wantM,t0:now,dur:150*(rmq&&rmq.matches?.5:1)}}
      const u=mTw.dur<=0?1:Math.min(1,(now-mTw.t0)/mTw.dur);mWeight=easeIO(u);mTarget=mTw.to;
      if(u>=1){mW={[mTw.to]:1};mCur=mTw.to;mTarget=mCur;mWeight=0;mTw=null}
    }else if(wantM!==mCur){
      mW={[mCur]:1};mSnapOp=mOp;mTw={to:wantM,t0:now,dur:150*(rmq&&rmq.matches?.5:1)};mTarget=wantM;mWeight=0;
    }
  }
  const cw={};for(const k2 in mW){const v=mW[k2]*(1-mWeight);if(v>1e-4)cw[k2]=v}if(mWeight>1e-4)cw[mTarget]=(cw[mTarget]||0)+mWeight;
  const keys=Object.keys(cw);if(!keys.length)cw[mTarget]=1;
  const fromNone=(mW.none||0)>=.999,toNone=mTarget=='none',hasMorph=sTw||mTw;
  if(!hasMorph){mOp=mCur=='none'?0:1}
  else if(fromNone&&toNone){mOp=0}
  else if(toNone){mOp=Math.min(mSnapOp,mWeight<.85?1:Math.max(0,(1-mWeight)/.15))}
  else if(fromNone){mOp=Math.max(mSnapOp,Math.min(1,mWeight/.15))}
  else{mOp=mWeight<.15?mSnapOp+(1-mSnapOp)*(mWeight/.15):1}
  if(mOp<=.002){mp.setAttribute('opacity',0);tn.setAttribute('opacity',0)}
  else{
    const pts=new Array(74).fill(0);let sw=0,sr=0,sg=0,sb=0,fo=0;
    for(const k2 in cw){
      const w=cw[k2],kp=mPts(k2,op),ks=mStyle(k2,op);
      for(let i=0;i<74;i++)pts[i]+=kp[i]*w;
      sw+=ks.sw*w;sr+=ks.sr*w;sg+=ks.sg*w;sb+=ks.sb*w;fo+=ks.fo*w;
    }
    A(mp,{d:mPath(pts),'stroke-width':sw,stroke:`rgb(${sr|0},${sg|0},${sb|0})`,fill:fo>.002?'#e6fbff':'none','fill-opacity':fo>.002?fo:1,opacity:mOp});
    const tw0=mW.tongue||0,twEnd=mTarget=='tongue'?1:0;
    let tnOp=0;
    if(!hasMorph)tnOp=mCur=='tongue'?1:0;
    else if(twEnd&&tw0<.99)tnOp=tw0+(1-tw0)*sm((mWeight-.65)/.35);
    else if(tw0&&!twEnd)tnOp=tw0*(1-sm(mWeight/.3));
    else tnOp=cw.tongue||0;
    tnOp*=mOp;
    if(tnOp>.002){
      const mouthMidX=(pts[20]+pts[56])*.5,mouthMidY=(pts[21]+pts[57])*.5,settledMidY=op*3;
      A(tn,{cx:mouthMidX+4,cy:mouthMidY+(.5+op*3.5-settledMidY),rx:4.5,ry:3+op,opacity:tnOp});
    }else tn.setAttribute('opacity',0);
  }
}
A(mo,{transform:`translate(160 126) scale(${P.ms})`});
const wx=e.x||(wantThk?'bubble':'');
if(sTw){
  sTw.xEnd=wx;
  if(sTw.xStart===sTw.xEnd){xT=sTw.xEnd;xa=xT?Math.min(1,sTw.xStartA+dt/.2):0}
  else if(shapeU<=0){xT=sTw.xStart;xa=sTw.xStartA}
  else if(shapeU<.28&&sTw.xStart){xT=sTw.xStart;xa=sTw.xStartA*(1-sm(shapeU/.28))}
  else if(shapeU>=.72&&sTw.xEnd){xT=sTw.xEnd;xa=sm((shapeU-.72)/.28)}
  else{xT='';xa=0}
}else{if(xT!==wx){xa-=dt/.1;if(xa<=0){xa=0;xT=wx;xd=now+150}}else if(xT&&now>xd)xa=Math.min(1,xa+dt/.25)}
const xo=xa*(lv?1:.65);
X.hearts.forEach((h,i)=>{const p=(t*.45+i/3)%1;A(h,{transform:`translate(${[140,162,184][i]} ${108-p*58}) scale(${.6+.15*i})`,opacity:xT=='hearts'?xo*(1-p):0})});
X.zzz.forEach((z,i)=>{const p=(t*.35+i*.3)%1;A(z,{x:[170,184,200][i],y:[100,80,56][i]-p*10,opacity:xT=='zzz'?xo*(1-p*.6):0})});
A(X.bubble,{transform:`translate(-30 ${Math.sin(t*2)*1.5-10})`,opacity:xT=='bubble'?xo:0});A(X.blush,{opacity:xT=='blush'?xo:0});
A(X.q,{opacity:xT=='q'?xo:0,transform:`translate(0 ${Math.sin(t*1.8)*2.5})`});
const sx=(e.f=='shake'?Math.sin(t*34)*.9*k:e.f=='dart'?(Math.sin(t*47)*.7+Math.sin(t*29)*.5)*.7*k:0)+ywS.trb,fy=eo.fy+ywS.fy+wakeFy-VOICE_BOB.y*vBob,tl=(P.tilt||curMod*5)+(e.f=='sweep'?tu*4:tu*4*thkMod)+(sway?Math.sin(t*5.24)*2.2:0)+eo.tl+ywS.tl,bs=(e.f=='breathe'?1+.012*Math.sin(t*1.6):1+mm*MICRO_MOTION.scale*Math.sin(t*1.75))*P.fs*(1+eo.fs);
A(face,{opacity:1,transform:`translate(${sx} ${fy}) rotate(${tl} 160 90) translate(160 90) scale(${bs}) translate(-160 -90)`});
A(gb,{stdDeviation:4*(.8+.3*k)*(emo=='affection'?1+.35*Math.sin(t*10):emo=='angry'?1.5:1)*(1+mm*MICRO_MOTION.glow*Math.sin(t*1.9)+VOICE_BOB.glow*vBob)*ywS.gl})}
raf=requestAnimationFrame(frame);
return{
  setEmotion:(name,level=1)=>{if(!E[name])return;bEmo=name;bLv=Math.max(0,Math.min(2,level|0));if(!fl&&idleStage=='none'&&stbyPhase=='none'&&!wakeRet)go(bEmo,bLv)}, // level 0 soft, 1 normal, 2 strong
  setSpeaking:v=>{spk=v?1:0},      // mouth moves while Cattech talks
  setSpeakLevel:v=>{spkL=v==null?null:Math.max(0,Math.min(1,+v||0))}, // normalized 0..1 audio level or null for random fallback
  setIdle:v=>{idle=v?1:0},         // idle glances / micro-motion / timeline
  setIdlePause:v=>{idlePause=v?1:0;if(idlePause)idleMs=0}, // pause & hold idle clock at 0
  markActivity:()=>{if(stbyPhase!='none')return;const now=performance.now();idleMs=0;cancelYawn(now);if(idleStage=='nap'){idleStage='none';bl={t0:now,c:160,h:90,o:360,slow:1};napWake={t0:now,dur:.75};go(bEmo,bLv)}else if(idleStage=='yawnWait'||idleStage=='yawned'){idleStage='none';if(!fl&&(emo!=bEmo||lv!=bLv))go(bEmo,bLv)}}, // speech wakes yawn/nap and resets idle clock (never wakes standby)
  setMusicSway:v=>{sway=v?1:0},    // head sways while music plays
  setCuriousEyes:v=>{curT=v?1:0},   // gentle curious eye proportion + tilt while speaking a question
  setListening:v=>{lisT=v?1:0},     // reaction: attentive widened centered eyes while listening
  setThinking:v=>{thkT=v?1:0},      // reaction: thinking glance + thought bubble
  flash:(name,ms=1200)=>{if(!E[name]||stbyPhase=='asleep'||stbyPhase=='entering')return;const d=Math.max(0,+ms||0);if(!d)return;const now=performance.now();cancelYawn(now);if(idleStage=='nap'||idleStage=='yawnWait'||idleStage=='yawned'){idleStage='none';idleMs=0}fl={name,until:now+d};if(emo!==name||lv!==1)go(name,1)}, // temporary override reaction (wakes nap, not standby)
  yawn:()=>{if(stbyPhase=='none'&&idleStage!='nap'&&!fl&&!spk&&!lisT&&!thkT&&emo=='neutral'&&!yw)yw={t0:performance.now()}},
  wake:()=>{if(stbyPhase!='asleep'&&stbyPhase!='entering')return;const wasA=stbyPhase=='asleep';stbyPhase='waking';stbyT0=performance.now();idleStage='none';idleMs=0;fl=null;yw=null;ywCanc=null;wakeRet=0;emo='neutral';lv=1;P=vec('neutral',1);sTw=null;cTw=null;bl=null;mW={none:1};mCur='none';mTw=null;mOp=0;mSnapOp=0;xa=0;xT='';if(wasA&&pwrCb)pwrCb(false)},
  onPowerChange:cb=>{pwrCb=cb;if(cb)cb(stbyPhase=='asleep');return()=>{if(pwrCb===cb)pwrCb=null}},
  destroy:()=>{cancelAnimationFrame(raf);raf=0;fl=null;ent=null;sTw=null;cTw=null;mTw=null;yw=null;ywCanc=null;napWake=null;pwrCb=null;while(svg.firstChild)svg.removeChild(svg.firstChild)}
};
}
