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
dist=(a,b)=>Math.abs(a.tc-b.tc)+Math.abs(a.bc-b.bc)+3*Math.abs(a.sz-b.sz)+Math.abs(a.ta-b.ta)/25+.6*Math.abs(a.rr-b.rr)+Math.abs(a.wd-b.wd)+Math.abs(a.cur-b.cur)*.8+Math.abs(a.aL-b.aL)+Math.abs(a.aR-b.aR)+Math.abs(a.hs-b.hs)/20+(Math.abs(a.r-b.r)+Math.abs(a.g-b.g)+Math.abs(a.b-b.b))/430,
back=u=>{const x=u-1;return 1+2.5*x*x*x+1.5*x*x},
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
MD={smile:o=>`M-16-4Q0 ${8+o*16} 16-4${o>.2?'Z':''}`,tongue:o=>`M-16-4Q0 ${12+o*12} 16-4Z`,skew:o=>o>.02?`M-9 1Q0 ${-2-o*3} 9 3Q0 ${2+o*11} -9 1Z`:'M-9 1Q0-2 9 3',sq:o=>{if(o<=.001)return'M-1.8-4.5H1.8Q4.5-4.5 4.5-1.8V1.8Q4.5 4.5 1.8 4.5H-1.8Q-4.5 4.5-4.5 1.8V-1.8Q-4.5-4.5-1.8-4.5Z';const h=4.5*(1+o),v=h-2.7;return`M-1.8${-h}H1.8Q4.5${-h} 4.5${-v}V${v}Q4.5 ${h} 1.8 ${h}H-1.8Q-4.5 ${h}-4.5 ${v}V${-v}Q-4.5${-h}-1.8${-h}Z`},frown:o=>o>.02?`M-12 5Q0 ${-5-o*6} 12 5Q0 ${-5+o*9.5} -12 5Z`:'M-12 5Q0-5 12 5',flat:o=>'M-12 0H12',wavy:o=>o>.02?`M-14 ${-o*2}q3.5 ${-5-o*3} 7 0t7 0t7 0t7 0Q0 ${o*14} -14 ${-o*2}Z`:'M-14 0q3.5-5 7 0t7 0t7 0t7 0',pill:o=>'M-10 0H10',o:o=>`M-6 0a6 ${5+o*8} 0 1 0 12 0a6 ${5+o*8} 0 1 0-12 0`},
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
let emo='neutral',lv=1,bEmo='neutral',bLv=1,P=vec('neutral',1),tw=null,bl=null,nb=2000,gz={x:0,y:0,tx:0,ty:0,n:0,q:null},mT='',ma=0,mOld='',mOldA=0,lvl=0,spk=0,spkL=null,idle=1,sway=0,curT=0,curMod=0,lisT=0,lisMod=0,thkT=0,thkMod=0,fl=null,ent=null,entP=null,eo={gx:0,gy:0,fy:0,tl:0,fs:0,sz:0,tc:0,ta:0},yw0=0,ny=20000,swS=0,lsg=0,xT='',xa=0,xd=0,last=0,raf=0;
function trigBlink(now){const s=emo=='affection'||emo=='sleepy';bl={t0:now,c:s?380:90,h:s?150:40,o:s?450:150,slow:s?1:0};nb=now+(s?3500:2400)+Math.random()*3500;if(!s&&Math.random()<.15)nb=now+300}
function startEnt(e,l){const s=ENT[e];if(!s)return;const rm=rmq&&rmq.matches?.5:1;if(e=='neutral'){gz.tx=0;gz.ty=0;gz.q=null;gz.n=performance.now()+900}ent={e,t0:performance.now(),dur:s[0],fn:s[1],a:K[l]*rm,base:{...eo}}}
function go(e,l){if(!E[e])return;const ch=e!==emo;emo=e;lv=l;const B=vec(e,l),big=dist(P,B)>.55,pop=E[e].pop||(e=='happy'&&l==2),now=performance.now(),
run=a=>{tw={A:a,B,t0:performance.now(),dur:pop?260:E[e].d||350,pop}},
apply=()=>{P={...B};tw=null;if(pop){P.sz=B.sz-.14;run({...P})}};
if(big){if(bl){const u=now-bl.t0;if(u<bl.c){bl.cb=apply}else if(u<bl.c+bl.h){bl.cb=0;apply()}else{bl.cb=0;run({...P})}}else{bl={t0:now,c:90,h:40,o:150,slow:0,cb:apply}}}else{if(bl)bl.cb=0;run({...P})}
if(ch){if(bl&&now-bl.t0<bl.c+bl.h)entP={e,l};else{entP=null;startEnt(e,l)}}else if(entP&&entP.e===e){entP.l=l}}
function frame(now){raf=requestAnimationFrame(frame);
if(fl&&now>=fl.until){fl=null;go(bEmo,bLv)}
const dt=Math.min(.05,(now-last)/1000);last=now;const t=now/1000,e=E[emo],k=K[lv];
const wantCur=(curT&&emo!='nap'&&emo!='sleepy'&&emo!='curious')?1:0;curMod+=(wantCur-curMod)*Math.min(1,dt*10);
const effSpk=fl?0:spk,canReact=!fl&&!effSpk&&emo=='neutral',wantThk=canReact&&thkT?1:0,wantLis=canReact&&!wantThk&&lisT?1:0;
lisMod=wantLis?Math.min(1,lisMod+dt/.2):Math.max(0,lisMod-dt/.3);thkMod+=(wantThk-thkMod)*Math.min(1,dt*9);
const lisE=lisMod*lisMod*(3-2*lisMod);
if(tw){const u=Math.min(1,(now-tw.t0)/tw.dur),f=tw.pop?back(u):1-(1-u)**3;for(const n in tw.B)P[n]=tw.A[n]+(tw.B[n]-tw.A[n])*f;if(u>=1)tw=null}
let ba=0;
if(!bl&&now>nb&&!e.nob)trigBlink(now);
if(bl){const u=now-bl.t0;if(u>=bl.c&&bl.cb){const c=bl.cb;bl.cb=0;c()}if(u>=bl.c+bl.h&&entP){const p=entP;entP=null;startEnt(p.e,p.l)}if(u<bl.c)ba=u/bl.c;else if(u<bl.c+bl.h)ba=1;else if(u<bl.c+bl.h+bl.o)ba=1-(u-bl.c-bl.h)/bl.o;else bl=null}else if(entP){const p=entP;entP=null;startEnt(p.e,p.l)}
if(ent){const u=(now-ent.t0)/1000;if(u>=ent.dur){ent=null;for(const n of EK)eo[n]=0}else{const tp=u>ent.dur*.75?1-sm((u-ent.dur*.75)/(ent.dur*.25)):1,bf=u<.1?1-sm(u/.1):0,T=ent.fn(u,ent.a);for(const n of EK)eo[n]=ent.base[n]*bf+(T[n]||0)*tp}}
const gf=(idle?(e.f=='shake'||e.f=='droop'||e.f=='breathe'||e.f=='dart'||e.f=='sweep'?.2:1):0)*(1-.8*thkMod)*(1-lisE);
if(!idle){gz.tx=0;gz.ty=0;gz.q=null}else if(now>gz.n){const ox=gz.tx,oy=gz.ty;if(gz.q){gz.tx=gz.q.tx;gz.ty=gz.q.ty;gz.n=now+gz.q.d;gz.q=null}else if(!wantLis&&!wantThk&&gf>.4&&Math.random()<.2){const hl=400+Math.random()*300,tr=Math.random()<.65;gz.tx=-GAZE_RANGE.x*(.85+Math.random()*.15);gz.ty=(Math.random()*2-1)*GAZE_RANGE.y*.45;gz.q={tx:tr?GAZE_RANGE.x*(.85+Math.random()*.15):0,ty:tr?(Math.random()*2-1)*GAZE_RANGE.y*.45:0,d:1200+Math.random()*2300};gz.n=now+hl}else{gz.n=now+1200+Math.random()*2300;const c=Math.random()<.3;gz.tx=c?0:(Math.random()*2-1)*GAZE_RANGE.x;gz.ty=c?0:(Math.random()*2-1)*GAZE_RANGE.y}if(!bl&&!e.nob&&Math.hypot((gz.tx-ox)*gf/GAZE_RANGE.x,(gz.ty-oy)*gf/GAZE_RANGE.y)>.4)trigBlink(now)}
const swT=e.f=='sweep'?(Math.sin(t*1.1)>0?1:-1)*11:e.f=='dart'?(Math.sin(t*2.6)+Math.sin(t*4.1)>.3?1:-1)*8:e.f=='look'?Math.sin(t*.9)*9+Math.sin(t*2.3)*3:thkMod>.05?(Math.sin(t*1.1)>0?1:-1)*11*thkMod:0;swS+=(swT-swS)*Math.min(1,dt*(e.f=='look'?30:10));const sw=swS,sg=Math.sin(t*1.1)>0?1:-1;if((e.f=='sweep'||wantThk)&&sg!==lsg&&!bl)bl={t0:now,c:90,h:30,o:130,slow:0};lsg=sg;
const gs=1-Math.exp(-dt*GLANCE_SPEED);gz.x+=(gz.tx*gf-gz.x)*gs;gz.y+=(gz.ty*gf-gz.y)*gs;
const mm=idle&&!e.f&&!wantThk?1:0,dX=mm*(1-lisE)*MICRO_MOTION.drift*Math.sin(t*.7+.4),dY=mm*(1-lisE)*MICRO_MOTION.drift*.65*Math.sin(t*.53+1.9);
const gx=P.gx+gz.x*(1-lisE)+dX+sw+eo.gx,gy=P.gy+gz.y*(1-lisE)+dY-8*lisE-20*thkMod+eo.gy,jit=e.f=='jit'?Math.sin(t*37)*2:0,tu=Math.max(-1,Math.min(1,gx/14));
let y=0;if(!yw0&&idle&&emo=='neutral'&&!fl&&!effSpk&&!wantLis&&!wantThk&&now>ny){yw0=now;ny=now+25000+Math.random()*20000}
if(yw0){const u=(now-yw0)/1800;if(u>=1)yw0=0;else y=u<.25?u/.25:u<.7?1:(1-u)/.3}
const tg=effSpk?(spkL!=null?spkL:(Math.sin(t*11)+Math.sin(t*6.7+1)+2)/4*(.55+.45*Math.random())):0;lvl+=(tg-lvl)*(1-Math.exp(-dt/(tg>lvl?.02:.044)));if(tg===0&&lvl<.01)lvl=0;const op=Math.max(lvl,y),vBob=idle&&!fl?lvl:0;
const baLid=bl&&bl.slow?ba:0,bsq=bl&&!bl.slow?ba:0;
const col=`rgb(${P.r|0},${P.g|0},${P.b|0})`;
eyes.forEach((o,i)=>{const a=(i?P.aR:P.aL)+(i?-.22:.07)*curMod,szR=.1*lisE-.04*thkMod+eo.sz,c=P.cur,W0=46.8*(1+P.sz+szR+a)*P.wd,H0=64.8*(1+P.sz+szR+a),Wp=(W0+((i?43.2:46.8)-W0)*c)*(tu*(i?1:-1)>0?1-.2*Math.abs(tu):1+.06*Math.abs(tu)),Hp=H0+((i?21.6:64.8)-H0)*c,W=Wp*(1+BLINK_SQUASH.wGrow*bsq),H=Hp*(1-(1-BLINK_SQUASH.hMin)*bsq),ry=H*.6,rrx=P.rr+((i?.333:1)-P.rr)*c,dy=(i?3.6:-3.6)*c+(i?2.5:-2.5)*curMod;
let tc=P.tc*(1+(i?-P.la:P.la))+(e.f=='droop'?.12*Math.sin(t*.8):0)+.4*y+eo.tc;tc=Math.min(1,Math.max(0,tc,baLid));
const rx=rrx*Math.min(W,H)/2,cx0=Math.max(W/2+2,Math.min(320-W/2-2,(i?262.4-W/2:57.6+W/2)+gx*.45)),cy0=Math.max(H/2+2,Math.min(180-H/2-2,72+dy+gy*.45)),tr=`translate(${cx0} ${cy0})`,ye=-H/2+tc*H,lim=Math.max(0,W/2-W*.125-2),limy=Math.max(0,H/2-H*.125-2),
px=Math.max(-lim,Math.min(lim,(i?-1:1)*P.pin*W+gx*.5+jit)),py=Math.max(-limy,Math.min(limy,P.pyf*H+gy*.5));
A(o.mt,{transform:tr});A(o.et,{transform:tr});
for(const r of[o.mw,o.ey])A(r,{x:-W/2,y:-H/2,width:W,height:H,rx});
A(o.ey,{fill:col});
A(o.lt,{x:-W*.7,y:ye-2*H,width:W*1.4,height:2*H,transform:`rotate(${-o.s*(P.ta+eo.ta)*(1-ba)} 0 ${ye})`});
A(o.lb,{cx:0,cy:H/2+ry-P.bc*H*.62,rx:W*.85,ry});A(o.lf,{x:-W,y:H/2-P.bf*H,width:2*W,height:H});
A(o.pu,{cx:px,cy:py,rx:W*.125,ry:H*.125,'fill-opacity':P.pa});
A(o.hr,{transform:`translate(${px} ${py}) scale(${Math.max(0,P.hs)/16})`,opacity:Math.min(1,P.hs/8)})});
const want=y>.05?'o':(E[emo].m||(effSpk?'pill':''));
const setMouth=(el,tp,o,sx,sy)=>{if(!tp||o<=0){el.setAttribute('opacity',0);return}A(el,{d:MD[tp](op),'stroke-width':tp=='pill'?4+op*14:tp=='sq'?1.5:3+op*3,stroke:tp=='sq'?'#a5f3fc':'#e6fbff',fill:tp=='tongue'||(tp=='smile'&&op>.2)?'#e6fbff':'none',opacity:o});if(sx!==1||sy!==1)el.setAttribute('transform',`scale(${sx} ${sy})`);else el.removeAttribute('transform')};
if(want!==mT){if(!want){ma-=dt/.1;mOldA=Math.max(0,mOldA-dt/.1);if(ma<=0){ma=0;mT='';mOld='';mOldA=0}}else if(mT){const prevOldOp=mOld?mOldA*(1-ma):0;if(want===mOld&&mOld){const nextMa=prevOldOp;mOld=mT;mOldA=ma;mT=want;ma=nextMa}else{if(ma>=prevOldOp){mOld=mT;mOldA=ma}else{mOldA=prevOldOp}mT=want;ma=0}}else{mOld='';mOldA=0;mT=want;ma=0}}else if(mT){ma=Math.min(1,ma+dt/.15);if(ma>=1){mOld='';mOldA=0}}
const ms=ma*ma*(3-2*ma),mOldOp=mOld?mOldA*(1-ms):0,isMorph=!!(mOld&&mOldOp>0&&mT);
if(isMorph){setMouth(mpo,mOld,mOldOp,1+.12*ms,1-.35*ms);setMouth(mp,mT,ms,.88+.12*ms,.65+.35*ms)}else{mpo.setAttribute('opacity',0);setMouth(mp,mT,mT?ma:0,1,1)}
const tnOp=mT=='tongue'?(isMorph?ms:ma):(mOld=='tongue'?mOldOp:0);
if(tnOp>0)A(tn,{cx:4,cy:.5+op*3.5,rx:4.5,ry:3+op,opacity:tnOp});else tn.setAttribute('opacity',0);
A(mo,{transform:`translate(160 126) scale(${P.ms})`});
const wx=e.x||(wantThk?'bubble':'');if(xT!==wx){xa-=dt/.1;if(xa<=0){xa=0;xT=wx;xd=now+150}}else if(xT&&now>xd)xa=Math.min(1,xa+dt/.25);
const xo=xa*(lv?1:.65);
X.hearts.forEach((h,i)=>{const p=(t*.45+i/3)%1;A(h,{transform:`translate(${[140,162,184][i]} ${108-p*58}) scale(${.6+.15*i})`,opacity:xT=='hearts'?xo*(1-p):0})});
X.zzz.forEach((z,i)=>{const p=(t*.35+i*.3)%1;A(z,{x:[170,184,200][i],y:[100,80,56][i]-p*10,opacity:xT=='zzz'?xo*(1-p*.6):0})});
A(X.bubble,{transform:`translate(-30 ${Math.sin(t*2)*1.5-10})`,opacity:xT=='bubble'?xo:0});A(X.blush,{opacity:xT=='blush'?xo:0});
A(X.q,{opacity:xT=='q'?xo:0,transform:`translate(0 ${Math.sin(t*1.8)*2.5})`});
const sx=e.f=='shake'?Math.sin(t*34)*.9*k:e.f=='dart'?(Math.sin(t*47)*.7+Math.sin(t*29)*.5)*.7*k:0,fy=eo.fy-VOICE_BOB.y*vBob,tl=(P.tilt||curMod*5)+(e.f=='sweep'?tu*4:tu*4*thkMod)+(sway?Math.sin(t*5.24)*2.2:0)+eo.tl,bs=(e.f=='breathe'?1+.012*Math.sin(t*1.6):1+mm*MICRO_MOTION.scale*Math.sin(t*1.75))*P.fs*(1+eo.fs);
A(face,{transform:`translate(${sx} ${fy}) rotate(${tl} 160 90) translate(160 90) scale(${bs}) translate(-160 -90)`});
A(gb,{stdDeviation:4*(.8+.3*k)*(emo=='affection'?1+.35*Math.sin(t*10):emo=='angry'?1.5:1)*(1+mm*MICRO_MOTION.glow*Math.sin(t*1.9)+VOICE_BOB.glow*vBob)})}
raf=requestAnimationFrame(frame);
return{
  setEmotion:(name,level=1)=>{if(!E[name])return;bEmo=name;bLv=Math.max(0,Math.min(2,level|0));if(!fl)go(bEmo,bLv)}, // level 0 soft, 1 normal, 2 strong
  setSpeaking:v=>{spk=v?1:0},      // mouth moves while Cattech talks
  setSpeakLevel:v=>{spkL=v==null?null:Math.max(0,Math.min(1,+v||0))}, // normalized 0..1 audio level or null for random fallback
  setIdle:v=>{idle=v?1:0},         // idle glances / random yawn
  setMusicSway:v=>{sway=v?1:0},    // head sways while music plays
  setCuriousEyes:v=>{curT=v?1:0},   // gentle curious eye proportion + tilt while speaking a question
  setListening:v=>{lisT=v?1:0},     // reaction: attentive widened centered eyes while listening
  setThinking:v=>{thkT=v?1:0},      // reaction: thinking glance + thought bubble
  flash:(name,ms=1200)=>{if(!E[name])return;const d=Math.max(0,+ms||0);if(!d)return;fl={name,until:performance.now()+d};if(emo!==name||lv!==1)go(name,1)}, // temporary override reaction
  yawn:()=>{yw0=performance.now()},
  destroy:()=>{cancelAnimationFrame(raf);raf=0;fl=null;ent=null;entP=null;while(svg.firstChild)svg.removeChild(svg.firstChild)}
};
}
