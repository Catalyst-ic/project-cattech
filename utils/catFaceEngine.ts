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
const PUPIL_CFG={wRatio:.16,hRatio:.3,edgePad:.15,gazeGain:1.4,restY:.04,lagSec:.06,drift:.5,darkMix:.3,baseOpacity:.2,highlightOpacity:.08};
const PUPIL_EMOTION={
  neutral:{s:1,o:1},
  happy:{s:1,o:1},
  playful:{s:1,o:1},
  thinking:{s:1,o:1},
  sleepy:{s:.9,o:.5},
  sad:{s:1,o:0},
  worried:{s:1,o:0},
  angry:{s:1,o:0},
  surprised:{s:1,o:0},
  scared:{s:1,o:0},
  curious:{s:1,o:0},
  confused:{s:1,o:0},
  shy:{s:1,o:0},
  affection:{s:0,o:0},
  nap:{s:0,o:0}
};

export const IDLE_YAWN_MS=60000;
export const IDLE_NAP_MS=120000;
export const IDLE_STANDBY_MS=180000;
export const THINK_DELAY_MS=15000;
export const COLOR_LEAD_MS=450;
export const SHAPE_MS=850;
export const COLOR_FADE_MS=1200;
export const COLOR_LEAD_FAST_MS=150;
export const SHAPE_FAST_MS=380;

export function createCatFace(svg){
const id='_'+(++uid);
svg.setAttribute('viewBox','0 0 320 180');
svg.innerHTML=`<defs><filter id="ctg${id}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur id="ctgb${id}" stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter><filter id="ctpb${id}" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="0.8"/></filter></defs><g id="face"><g id="eyes"></g><g id="ex"></g><g id="mo"><path id="mp" fill="none" stroke="#e6fbff" stroke-linecap="round" stroke-linejoin="round"/><path id="mpo" fill="none" stroke="#e6fbff" stroke-linecap="round" stroke-linejoin="round" opacity="0"/><ellipse id="tn" fill="#f87171"/></g></g>`;
const q=s=>svg.querySelector(s),
mk=(t,a,p)=>{const e=document.createElementNS('http://www.w3.org/2000/svg',t);for(const k in a)e.setAttribute(k,a[k]);(p||svg).appendChild(e);return e},
A=(e,a)=>{for(const k in a)e.setAttribute(k,a[k])},
hex=h=>[1,3,5].map(i=>parseInt(h.substr(i,2),16)),
C={cy:'#22d3ee',red:'#ff1f1f',blue:'#7aa2ff',pink:'#f472b6',sad:'#4f9fbd',dim:'#3b8aa0',nap:'#2f6f82',wor:'#38bdd8'},
N={sz:0,rr:1,wd:1,tc:0,ta:0,bc:0,bf:0,la:0,aL:0,aR:0,tcL:0,tcR:0,bcL:0,bcR:0,gx:0,gy:0,pr:0,pq:1,hs:0,ms:1,tilt:0,cur:0,fs:1,pa:.2,pin:0,pyf:0,ps:1,po:1},K=[.55,1,1.4],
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
vec=(e,l,dyn=null)=>{const k=K[l],p=E[e].p||{},pe=PUPIL_EMOTION[e]||{s:1,o:1},v={};for(const n in N)v[n]=n in p?N[n]+(p[n]-N[n])*k:N[n];if(dyn&&dyn.p){for(const n in dyn.p)if(n in N)v[n]=dyn.p[n]}v.rr=Math.min(1,Math.max(.35,v.rr));v.tc=Math.min(.95,v.tc);v.bc=Math.min(.9,v.bc);v.cur=Math.min(1,v.cur);v.pa=dyn&&dyn.p&&'pa' in dyn.p?dyn.p.pa:('pa' in p?p.pa:N.pa);v.ps=dyn&&dyn.p&&'ps' in dyn.p?dyn.p.ps:pe.s;v.po=dyn&&dyn.p&&'po' in dyn.p?dyn.p.po:pe.o;
const c0=hex(C.cy),hasDynC=!!(dyn&&dyn.c),c1=hex(hasDynC?dyn.c:(E[e].c||C.cy)),f=hasDynC?1:Math.min(1,k);v.r=c0[0]+(c1[0]-c0[0])*f;v.g=c0[1]+(c1[1]-c0[1])*f;v.b=c0[2]+(c1[2]-c0[2])*f;return v},
CY_RGB=hex(C.cy),
colStr=(r,g,b)=>Math.hypot(r-CY_RGB[0],g-CY_RGB[1],b-CY_RGB[2])/442,
isCol=(r,g,b)=>colStr(r,g,b)>.03,
sineIO=u=>.5-.5*Math.cos(Math.PI*Math.max(0,Math.min(1,u))),
win=(u,a,b)=>sineIO((u-a)/(b-a)),
GK_EYE=['sz','wd','rr','cur','aL','aR','pin','pyf'],
GK_LID=['tc','ta','bc','bf','la','tcL','tcR','bcL','bcR','hs','pa','pr','pq','gx','gy','ps','po'],
GK_FACE=['tilt','fs'],
overScale=(u,rm)=>{const k=Math.max(0,Math.min(1,u)),s=sineIO(k);return rm||k<=0||k>=1?s:s+.22*Math.sin(Math.PI*sm((k-.4)/.6))},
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
    const open=o>.02?o:0,y0=open>0?-open*1.8:.5,hUp=open>0?3.8+open*1.6:3.8,hDn=open>0?3.4*Math.max(0,1-open*1.45):3.6,
    t=[...splitQ(-14,y0,-9.33,y0+hDn,-4.67,y0,2),...splitQ(-4.67,y0,0,y0-hUp,4.67,y0,2),...splitQ(4.67,y0,9.33,y0+hDn,14,y0,2)],
    b=open>0?splitQ(14,y0,0,y0+open*16,-14,y0,6):revS(-14,y0,t);
    return[-14,y0,...t,...b];
  }
  if(tp=='line'){
    const open=o>.02?o:0,y0=-open*2,
    t=open>0?splitQ(-12,y0,0,y0-open*5,12,y0,6):splitL(-12,0,12,0,6),
    b=open>0?splitQ(12,y0,0,y0+open*12,-12,y0,6):splitL(12,0,-12,0,6);
    return[-12,y0,...t,...b];
  }
  if(tp=='open')return[-16,-4,...splitL(-16,-4,16,-4,6),...splitQ(16,-4,0,14+o*12,-16,-4,6)];
  if(tp=='smirk'){
    const open=o>.02?o:0,y0=-open*1.5,
    t=[...splitL(-12,2+y0,-1,2+y0,3),...splitQ(-1,2+y0,8,2+y0,14,-6+y0,3)],
    b=open>0?splitQ(14,-6+y0,2,5+open*10,-12,2+y0,6):revS(-12,2+y0,t);
    return[-12,2+y0,...t,...b];
  }
  if(tp=='zigzag'){
    const open=o>.02?o:0,y0=-open*1.5,h=open>0?3*(1-Math.min(.6,open*.7)):3.2,
    t=[...l2c(-14,y0+h,-9.33,y0-h),...l2c(-9.33,y0-h,-4.67,y0+h),...l2c(-4.67,y0+h,0,y0-h),...l2c(0,y0-h,4.67,y0+h),...l2c(4.67,y0+h,9.33,y0-h),...l2c(9.33,y0-h,14,y0+h)],
    b=open>0?splitQ(14,y0+h,0,y0+h+open*14,-14,y0+h,6):revS(-14,y0+h,t);
    return[-14,y0+h,...t,...b];
  }
  if(tp=='teeth'){
    const h=4.8+o*3.5,v=h-2.4;
    return[-15,0,
      ...l2c(-15,0,-15,-v),...q2c(-15,-v,-15,-h,-10,-h),...l2c(-10,-h,0,-h),...l2c(0,-h,10,-h),...q2c(10,-h,15,-h,15,-v),...l2c(15,-v,15,0),
      ...l2c(15,0,15,v),...q2c(15,v,15,h,10,h),...l2c(10,h,0,h),...l2c(0,h,-10,h),...q2c(-10,h,-15,h,-15,v),...l2c(-15,v,-15,0)];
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
  if(tp=='wavy')return{sw:2.8+o*1.6,sr:230,sg:251,sb:255,fo:0};
  if(tp=='teeth')return{sw:2.2,sr:230,sg:251,sb:255,fo:1};
  if(tp=='open')return{sw:3+o*2.5,sr:230,sg:251,sb:255,fo:1};
  return{sw:3+o*3,sr:230,sg:251,sb:255,fo:(tp=='tongue'||(tp=='smile'&&o>.2))?1:0};
},
ywPath=k=>{const rx=Math.max(1.5,12*(.2+.8*k)),topY=-14*k,botY=22*k,ym=2*k,ct=rx*.76,cb=rx*.68,st=topY+(ym-topY)*.35,sb=ym+(botY-ym)*.62;return`M0 ${topY}C${ct} ${topY} ${rx} ${st} ${rx} ${ym}C${rx} ${sb} ${cb} ${botY} 0 ${botY}C${-cb} ${botY} ${-rx} ${sb} ${-rx} ${ym}C${-rx} ${st} ${-ct} ${topY} 0 ${topY}Z`},
HP='M0 9C-16-3-9-13-4-13C-1.5-13 0-11 0-9C0-11 1.5-13 4-13C9-13 16-3 0 9Z',
SP='M0-10L2.4-2.4L10 0L2.4 2.4L0 10L-2.4 2.4L-10 0L-2.4-2.4Z';
const eyes=[-1,1].map((s,i)=>{const m=mk('mask',{id:`ctm${id}_${i}`,maskUnits:'userSpaceOnUse',x:0,y:0,width:320,height:180},q('defs')),mt=mk('g',{},m),
o={s,cx:160+s*60,mt,mw:mk('rect',{fill:'#fff'},mt),lt:mk('rect',{fill:'#000'},mt),lb:mk('ellipse',{fill:'#000'},mt),lf:mk('rect',{fill:'#000'},mt)},
f=mk('g',{filter:`url(#ctg${id})`},q('#eyes')),k=mk('g',{mask:`url(#ctm${id}_${i})`},f);
o.et=mk('g',{},k);o.ey=mk('rect',{},o.et);o.pg=mk('g',{},o.et);o.pu=mk('rect',{filter:`url(#ctpb${id})`},o.pg);o.hl=mk('rect',{},o.pg);o.pe=mk('ellipse',{fill:'#000'},o.et);o.hr=mk('path',{d:HP,fill:'#8d1b52'},o.et);
o.dp=mk('g',{opacity:0},o.et);o.dpSlit=mk('ellipse',{fill:'#041319',opacity:0},o.dp);o.dpStar=mk('path',{d:SP,fill:'#fff8dc',opacity:0},o.dp);o.dpSq=mk('rect',{rx:2.5,fill:'#041319',opacity:0},o.dp);o.dpTear=mk('path',{fill:'#e6fbff',opacity:0},o.dp);o.dpHyp=mk('g',{fill:'none',stroke:'#041319','stroke-width':2.2,opacity:0},o.dp);
mk('circle',{cx:0,cy:0,r:10},o.dpHyp);mk('circle',{cx:0,cy:0,r:5},o.dpHyp);
return o}),
ex=q('#ex'),X={hearts:[0,1,2].map(()=>mk('path',{d:HP,fill:'#f472b6'},ex)),
zzz:[12,16,20].map(n=>{const e=mk('text',{'font-weight':700,fill:'#9fdcec','font-size':n,'font-family':'system-ui,sans-serif'},ex);e.textContent='z';return e}),
bubble:mk('g',{stroke:'#bfeaf5','stroke-width':2.5,fill:'none'},ex),blush:mk('g',{stroke:'#f9a8d4','stroke-width':3,'stroke-linecap':'round',fill:'none'},ex),
handsUp:mk('g',{stroke:'#bfeaf5','stroke-width':2.6,'stroke-linecap':'round','stroke-linejoin':'round',fill:'none',opacity:0},ex),
handsDown:mk('g',{stroke:'#bfeaf5','stroke-width':2.6,'stroke-linecap':'round','stroke-linejoin':'round',fill:'none',opacity:0},ex),
q:mk('text',{fill:'#bfeaf5','font-size':34,'font-weight':700,x:166,y:62,'font-family':'system-ui,sans-serif'},ex)};
X.q.textContent='?';
mk('circle',{cx:230,cy:62,r:3},X.bubble);mk('circle',{cx:240,cy:52,r:5},X.bubble);mk('ellipse',{cx:262,cy:32,rx:24,ry:15},X.bubble);
[254,262,270].forEach(x=>mk('circle',{cx:x,cy:32,r:2,fill:'#bfeaf5',stroke:'none'},X.bubble));
const blushL=mk('g',{},X.blush),blushR=mk('g',{},X.blush);
mk('path',{d:'M60 114l5-8M68 115l5-8M76 116l5-8',stroke:'#ff8fb8','stroke-width':2.2,'stroke-linecap':'round',fill:'none'},blushL);
mk('path',{d:'M244 116l-5-8M252 115l-5-8M260 114l-5-8',stroke:'#ff8fb8','stroke-width':2.2,'stroke-linecap':'round',fill:'none'},blushR);
mk('path',{d:'M42 126c0-10 14-10 14 0v8M46 119v-3M49 118v-3M52 119v-3'},X.handsUp);
mk('path',{d:'M264 126c0-10 14-10 14 0v8M268 119v-3M271 118v-3M274 119v-3'},X.handsUp);
mk('path',{d:'M44 146c0 10 14 10 14 0v-6M48 153v3M51 154v3M54 153v3'},X.handsDown);
mk('path',{d:'M262 146c0 10 14 10 14 0v-6M266 153v3M269 154v3M272 153v3'},X.handsDown);
const face=q('#face'),gb=q('#ctgb'+id),mo=q('#mo'),mp=q('#mp'),mpo=q('#mpo'),tn=q('#tn');
let emo='neutral',lv=1,bEmo='neutral',bLv=1,curDyn=null,bDyn=null,curDKey='',P=vec('neutral',1),sTw=null,cTw=null,curDip=1,bl=null,nb=2000,gz={x:0,y:0,tx:0,ty:0,n:0,q:null},pgz={x:0,y:0},mW={none:1},mCur='none',mTw=null,mCurScale=0,lvl=0,spk=0,spkL=null,idle=1,sway=0,curT=0,curMod=0,lisT=0,lisMod=0,thkT=0,thkMod=0,tmpThk=0,thkMem=null,fl=null,ent=null,eo={gx:0,gy:0,fy:0,tl:0,fs:0,sz:0,tc:0,ta:0},idleSince=performance.now(),idlePause=0,idleStage='none',stbyPhase='none',stbyT0=0,pwrCb=null,wakeRet=0,napWake=null,yw=null,ywCanc=null,ywNext=0,yS={m:0,sz:0,gy:0,fy:0,tl:0,tc:0,bc:0,sq:0,gl:1,trb:0},swS=0,lsg=0,xT='',xSc=0,xOp=0,xTw=null,last=0,raf=0;
function trigBlink(now){const s=emo=='affection'||emo=='sleepy';bl={t0:now,c:s?380:90,h:s?150:40,o:s?450:150,slow:s?1:0};nb=now+(s?3500:2400)+Math.random()*3500;if(!s&&Math.random()<.15)nb=now+300}
function startEnt(e,l){const s=ENT[e];if(!s)return;const rm=rmq&&rmq.matches?.5:1;if(e=='neutral'){gz.tx=0;gz.ty=0;gz.q=null;gz.n=performance.now()+900}ent={e,t0:performance.now(),dur:s[0],fn:s[1],a:K[l]*rm,base:{...eo}}}
function foldMouth(to,w){if(to=='none')return;const n={};for(const k in mW){if(k=='none')continue;const v=mW[k]*(1-w);if(v>1e-4)n[k]=v}if(w>1e-4)n[to]=(n[to]||0)+w;if(!Object.keys(n).length)n[to]=1;mW=n}
function evalStwAt(st,now){
  const u=now<st.t0?0:st.dur<=0?1:Math.min(1,(now-st.t0)/st.dur),
  fEye=win(u,0,.8),fLid=win(u,.15,1),fMo=win(u,.25,1),fFace=win(u,0,1);
  for(const n of GK_EYE)P[n]=st.A[n]+(st.B[n]-st.A[n])*fEye;
  for(const n of GK_LID)P[n]=st.A[n]+(st.B[n]-st.A[n])*fLid;
  P.ms=st.A.ms+(st.B.ms-st.A.ms)*fMo;
  for(const n of GK_FACE)P[n]=st.A[n]+(st.B[n]-st.A[n])*fFace;
  const uEye=Math.max(0,Math.min(1,u/.8));
  curDip=1+(st.dipFrom-1)*(1-sineIO(uEye))-st.dipAmp*(Math.sin(Math.PI*uEye)**2);
  mCurScale=st.mSc0+(st.mSc1-st.mSc0)*fMo;
  return{u,fMo};
}
function evalExtraAt(st,u,rm){
  if(st.xStart===st.xEnd){
    if(st.xEnd){const k=win(u,0,.4);xT=st.xEnd;xSc=st.xStartSc+(1-st.xStartSc)*k;xOp=st.xStartOp+(1-st.xStartOp)*k}
    else{xT='';xSc=0;xOp=0}
  }else if(u<=0){xT=st.xStart;xSc=st.xStartSc;xOp=st.xStartOp}
  else if(u<.28&&st.xStart){const k=win(u,0,.28);xT=st.xStart;xSc=st.xStartSc*(1-k);xOp=st.xStartOp*(k>.8?(1-k)/.2:1)}
  else if(u>=.62&&st.xEnd){const k=Math.max(0,Math.min(1,(u-.62)/.38));xT=st.xEnd;xSc=overScale(k,rm);xOp=k>0?1:0}
  else{xT='';xSc=0;xOp=0}
}
function go(e,l,dyn=null){
  if(!E[e])return;
  const dKey=dyn&&dyn.key?dyn.key:'',now=performance.now(),ch=e!==emo||dKey!==curDKey,settledSame=!ch&&!sTw&&!cTw,rmF=rmq&&rmq.matches?1:0,rm=rmF?.5:1;
  if(sTw){const{u,fMo}=evalStwAt(sTw,now);evalExtraAt(sTw,u,rmF);foldMouth(sTw.mTo,fMo);if(sTw.mSc1===0&&mCurScale<=.002){mW={none:1};mCur='none'}}
  else if(mTw){const u=mTw.dur<=0?1:Math.min(1,(now-mTw.t0)/mTw.dur),w=sineIO(u);mCurScale=mTw.sc0+(mTw.sc1-mTw.sc0)*w;foldMouth(mTw.to,w);if(mTw.sc1===0&&mCurScale<=.002){mW={none:1};mCur='none'}mTw=null}
  else{mW={[mCur]:1}}
  if(cTw&&now>=cTw.t0){const u=cTw.dur<=0?1:Math.min(1,(now-cTw.t0)/cTw.dur),f=sineIO(u);P.r=cTw.A[0]+(cTw.B[0]-cTw.A[0])*f;P.g=cTw.A[1]+(cTw.B[1]-cTw.A[1])*f;P.b=cTw.A[2]+(cTw.B[2]-cTw.A[2])*f}
  if(xTw){const u=xTw.dur<=0?1:Math.min(1,(now-xTw.t0)/xTw.dur);if(xTw.phase=='out'){const k=sineIO(u);xSc=xTw.sc0*(1-k);xOp=xTw.op0*(k>.8?(1-k)/.2:1);if(u>=1){xT=xTw.next||'';xSc=0;xOp=0}}else{xSc=overScale(u,rmF);xOp=u>0?1:0}xTw=null}
  emo=e;lv=l;curDyn=dyn;curDKey=dKey;
  const B=vec(e,l,dyn),fast=e=='surprised'||e=='scared',
  cLeadMs=(fast?COLOR_LEAD_FAST_MS:COLOR_LEAD_MS)*rm,sMs=(fast?SHAPE_FAST_MS:SHAPE_MS)*rm,cFadeMs=COLOR_FADE_MS*rm,
  curCol=isCol(P.r,P.g,P.b),tgtCol=isCol(B.r,B.g,B.b),cDiff=Math.hypot(B.r-P.r,B.g-P.g,B.b-P.b);
  let sDelay=0,sDur=sMs,cDelay=0,cDur=0;
  if(settledSame||!ch){if(cDiff>1)cDur=sMs}
  else if(!curCol&&!tgtCol){cDur=0}
  else if(curCol&&tgtCol){if(cDiff>2){cDelay=sMs*.5;cDur=sMs*.5}}
  else if(!curCol&&tgtCol){cDur=cLeadMs;sDelay=cLeadMs*.85}
  else{cDelay=sMs*.85;cDur=cFadeMs}
  const wantM=effSpkNow()?'pill':((dyn&&dyn.m)||E[e].m||'none'),mKeys=Object.keys(mW),hasShape=mCurScale>.002&&!(mKeys.length===1&&mKeys[0]==='none');
  let mTo=wantM,mSc0=mCurScale,mSc1=wantM=='none'?0:1;
  if(wantM=='none'){if(!hasShape){mW={none:1};mCur='none';mTo='none';mSc0=0;mSc1=0}else{mTo='none'}}
  else{if(!hasShape){mW={[wantM]:1};mCur=wantM;mTo=wantM;mSc0=0;mSc1=1}else if(mKeys.length===1&&mKeys[0]===wantM){mCur=wantM}}
  const A={};for(const n in N)A[n]=P[n];
  const dipAmp=(rmF||!ch)?0:(fast?.06:.12),xEnd=(dyn&&dyn.x!==undefined?dyn.x:E[e].x)||((!fl&&!spk&&e==='neutral'&&idleStage==='none'&&thkT)?'bubble':'');
  sTw={A,B,t0:now+sDelay,dur:sDur,dipFrom:curDip,dipAmp,ent:ch?{e,l}:null,mTo,mSc0,mSc1,xStart:xT,xStartSc:xSc,xStartOp:xOp,xEnd};
  if(cDur>0)cTw={A:[P.r,P.g,P.b],B:[B.r,B.g,B.b],t0:now+cDelay,dur:cDur};
  else{P.r=B.r;P.g=B.g;P.b=B.b;cTw=null}
}
function effSpkNow(){return spk}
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
  xSc=Math.max(0,xSc-dt/.15);xOp=xSc<.2?xSc/.2:1;
  const xo=xOp*(lv?1:.65);
  X.hearts.forEach((h,i)=>{const p=(t*.45+i/3)%1;A(h,{transform:`translate(${[140,162,184][i]} ${108-p*58}) scale(${(.6+.15*i)*xSc})`,opacity:xT=='hearts'?xo*(1-p):0})});
  X.zzz.forEach((z,i)=>{const p=(t*.35+i*.3)%1,zx=[170,184,200][i],zy=[100,80,56][i]-p*10;A(z,{x:zx,y:zy,transform:`translate(${zx} ${zy}) scale(${xSc}) translate(${-zx} ${-zy})`,opacity:xT=='zzz'?xo*(1-p*.6):0})});
  A(X.bubble,{transform:`translate(-30 ${Math.sin(t*2)*1.5-10}) translate(248 44) scale(${xSc}) translate(-248 -44)`,opacity:xT=='bubble'?xo:0});
  A(blushL,{transform:`translate(70 111) scale(${xSc}) translate(-70 -111)`});A(blushR,{transform:`translate(250 111) scale(${xSc}) translate(-250 -111)`});A(X.blush,{opacity:xT=='blush'?xo:0});
  A(X.q,{opacity:xT=='q'?xo:0,transform:`translate(0 ${Math.sin(t*1.8)*2.5}) translate(176 48) scale(${xSc}) translate(-176 -48)`});
  if(mCurScale>.002){mCurScale=Math.max(0,mCurScale-dt/.12);const opE=mCurScale<.2?mCurScale/.2:1;A(mp,{opacity:opE});if(tn.getAttribute('opacity')>0)A(tn,{opacity:opE})}else{mp.setAttribute('opacity',0);tn.setAttribute('opacity',0)}
  mpo.setAttribute('opacity',0);
  const col=`rgb(${P.r|0},${P.g|0},${P.b|0})`;
  eyes.forEach((o,i)=>{const c=P.cur,a=i?P.aR:P.aL,W0=46.8*(1+P.sz+a)*P.wd,H0=64.8*(1+P.sz+a),Wp=W0+((i?43.2:46.8)-W0)*c,Hp=H0+((i?21.6:64.8)-H0)*c,
  W=Wp+(4.5-Wp)*p2,H=(Hp+(3.5-Hp)*p1)+(4.5-3.5)*p2,rx=Math.min(W,H)/2,
  ax=i?262.4-W/2:57.6+W/2,cxCenter=i?239:81,cx0=ax+(cxCenter-ax)*p2,cy0=72+((i?3.6:-3.6)*c)*(1-p1),tr=`translate(${cx0} ${cy0})`,tc0=P.tc*(1-p1);
  A(o.mt,{transform:tr});A(o.et,{transform:tr});
  for(const r of[o.mw,o.ey])A(r,{x:-W/2,y:-H/2,width:W,height:H,rx});
  A(o.ey,{fill:col});A(o.lt,{x:-W*.7,y:-H/2+tc0*H-2*H,width:W*1.4,height:2*H,transform:`rotate(${-o.s*P.ta*(1-p1)} 0 ${-H/2+tc0*H})`});
  A(o.lb,{cx:0,cy:H/2+H*.6-P.bc*(1-p1)*H*.62,rx:W*.85,ry:H*.6});A(o.lf,{x:-W,y:H/2-P.bf*(1-p1)*H,width:2*W,height:H});
  A(o.pg,{opacity:0});A(o.pe,{opacity:0});A(o.hr,{opacity:0})});
  A(face,{opacity:Math.max(0,1-p3)});
  return;
}
if(stbyPhase=='waking'){
  const u=(now-stbyT0)/1000;
  if(u>=.7){
    stbyPhase='none';face.removeAttribute('opacity');idleSince=now;ywNext=0;startEnt('neutral',1);
    if(bEmo!='neutral'||bLv!=1||(bDyn&&bDyn.key))wakeRet=now+260;
  }else{
    const p1=sm(u/.16),p2=sm((u-.16)/.22),p3=sm((u-.38)/.32);
    const W=4.5+(46.8-4.5)*p2,H=(4.5-1*p2)+(64.8-3.5)*p3,rx=Math.min(W,H)/2,col=`rgb(${P.r|0},${P.g|0},${P.b|0})`;
    eyes.forEach((o,i)=>{const cxC=i?239:81,cxE=i?262.4-W/2:57.6+W/2,cx0=cxC+(cxE-cxC)*p3,tr=`translate(${cx0} 72)`;
    A(o.mt,{transform:tr});A(o.et,{transform:tr});for(const r of[o.mw,o.ey])A(r,{x:-W/2,y:-H/2,width:W,height:H,rx});
    A(o.ey,{fill:col});A(o.lt,{x:-W*.7,y:-H/2-2*H,width:W*1.4,height:2*H,transform:'rotate(0 0 0)'});
    A(o.lb,{cx:0,cy:H*2,rx:W,ry:H});A(o.lf,{x:-W,y:H,width:2*W,height:H});A(o.pg,{opacity:0});A(o.pe,{opacity:0});A(o.hr,{opacity:0})});
    mp.setAttribute('opacity',0);mpo.setAttribute('opacity',0);tn.setAttribute('opacity',0);
    A(face,{opacity:p1,transform:'translate(0 0)'});A(gb,{stdDeviation:4*(.8+.3*K[lv])});
    return;
  }
}
if(wakeRet&&now>=wakeRet){wakeRet=0;const bDKey=bDyn&&bDyn.key?bDyn.key:'';if(idleStage=='none'&&stbyPhase=='none'&&!fl&&(emo!==bEmo||lv!==bLv||curDKey!==bDKey))go(bEmo,bLv,bDyn)}
if(fl&&now>=fl.until){fl=null;go(bEmo,bLv,bDyn)}
if(stbyPhase=='none'&&!fl){
  if(idlePause||!idle||spk){idleSince=now;ywNext=0}
  else{
    const idleElapsed=Math.max(0,now-idleSince);
    if(idleElapsed>=IDLE_STANDBY_MS&&idleStage!='standby'){
      idleStage='standby';stbyPhase='entering';stbyT0=now;yw=null;ywCanc=null;ywNext=0;tmpThk=0;thkMem=null;
    }else if(idleElapsed>=IDLE_NAP_MS&&idleStage!='nap'&&idleStage!='standby'){
      cancelYawn(now);idleStage='nap';ywNext=0;go('nap',1);
    }else if(idleElapsed>=IDLE_YAWN_MS&&idleStage=='none'){
      idleStage='yawnWait';
      if(emo!='neutral')go('neutral',1);
    }
    if(idleStage=='yawnWait'&&idleElapsed<IDLE_NAP_MS){
      if(emo!='neutral'&&!sTw){go('neutral',1)}
      else if(!spk&&!thkT&&!fl&&emo=='neutral'&&!sTw&&!cTw&&!yw){
        idleStage='yawned';yw={t0:now};ywNext=idleElapsed+10000+Math.random()*14000;
      }
    }else if(idleStage=='yawned'&&ywNext>0&&idleElapsed>=ywNext&&idleElapsed<IDLE_NAP_MS-1500){
      if(!yw&&!ywCanc&&!spk&&!thkT&&emo=='neutral'){
        yw={t0:now};
        ywNext=idleElapsed+10000+Math.random()*14000;
      }
    }
  }
}
const e=E[emo],k=K[lv],ef=(curDyn&&curDyn.f)?(curDyn.f==='none'?undefined:curDyn.f):e.f;
const wantCur=(curT&&emo!='nap'&&emo!='sleepy'&&emo!='curious')?1:0;curMod+=(wantCur-curMod)*Math.min(1,dt*10);
const effSpk=spk,canReact=!fl&&!effSpk&&emo=='neutral'&&idleStage=='none',wantThk=canReact&&!sway&&thkT?1:0,wantLis=!fl&&!effSpk&&!wantThk&&emo!='nap'&&emo!='sleepy'&&idleStage=='none'&&lisT?1:0;
lisMod=wantLis?Math.min(1,lisMod+dt/.16):Math.max(0,lisMod-dt/.28);thkMod+=(wantThk-thkMod)*Math.min(1,dt*9);
const lisE=lisMod*lisMod*(3-2*lisMod);
if(yw&&(effSpk||wantLis||wantThk||fl||emo!='neutral'))cancelYawn(now);
const ywS=evalYawn(now,t);
let shapeU=1,sMorphW=0;
const rmF=rmq&&rmq.matches?1:0;
if(sTw){
  if(now>=sTw.t0){
    const{u,fMo}=evalStwAt(sTw,now);shapeU=u;sMorphW=fMo;
    if(sTw.ent&&u>=.85){const ce=sTw.ent;sTw.ent=null;startEnt(ce.e,ce.l)}
    if(u>=1){for(const n in N)P[n]=sTw.B[n];curDip=1;if(sTw.mSc1===0){mW={none:1};mCur='none';mCurScale=0}else{mW={[sTw.mTo]:1};mCur=sTw.mTo;mCurScale=1}evalExtraAt(sTw,1,rmF);sMorphW=1;sTw=null}
  }else{shapeU=0;sMorphW=0}
}
if(cTw&&now>=cTw.t0){
  const u=cTw.dur<=0?1:Math.min(1,(now-cTw.t0)/cTw.dur),f=sineIO(u);
  P.r=cTw.A[0]+(cTw.B[0]-cTw.A[0])*f;P.g=cTw.A[1]+(cTw.B[1]-cTw.A[1])*f;P.b=cTw.A[2]+(cTw.B[2]-cTw.A[2])*f;
  if(u>=1){P.r=cTw.B[0];P.g=cTw.B[1];P.b=cTw.B[2];cTw=null}
}
let ba=0;
if(!bl&&now>nb&&!e.nob)trigBlink(now);
if(bl){const u=now-bl.t0;if(u<bl.c)ba=u/bl.c;else if(u<bl.c+bl.h)ba=1;else if(u<bl.c+bl.h+bl.o)ba=1-(u-bl.c-bl.h)/bl.o;else bl=null}
if(ent){const u=(now-ent.t0)/1000;if(u>=ent.dur){ent=null;for(const n of EK)eo[n]=0}else{const tp=u>ent.dur*.75?1-sm((u-ent.dur*.75)/(ent.dur*.25)):1,bf=u<.1?1-sm(u/.1):0,T=ent.fn(u,ent.a);for(const n of EK)eo[n]=ent.base[n]*bf+(T[n]||0)*tp}}
let wakeFy=0;if(napWake){const wu=(now-napWake.t0)/1000;if(wu>=napWake.dur)napWake=null;else wakeFy=-3.2*Math.sin(Math.PI*(wu/napWake.dur))}
const gf=(idle&&ef!='freeze'?(ef=='shake'||ef=='droop'||ef=='breathe'||ef=='dart'||ef=='sweep'||ef=='dizzy'?.2:1):0)*(1-.8*thkMod)*(1-lisE)*(1-Math.min(1,ywS.sq*1.8));
if(!idle||ef=='freeze'||wantLis){gz.tx=0;gz.ty=0;gz.q=null;if(wantLis)gz.n=now+900}else if(now>gz.n){const ox=gz.tx,oy=gz.ty;if(gz.q){gz.tx=gz.q.tx;gz.ty=gz.q.ty;gz.n=now+gz.q.d;gz.q=null}else if(!wantLis&&!wantThk&&!yw&&gf>.4&&Math.random()<.2){const hl=400+Math.random()*300,tr=Math.random()<.65;gz.tx=-GAZE_RANGE.x*(.85+Math.random()*.15);gz.ty=(Math.random()*2-1)*GAZE_RANGE.y*.45;gz.q={tx:tr?GAZE_RANGE.x*(.85+Math.random()*.15):0,ty:tr?(Math.random()*2-1)*GAZE_RANGE.y*.45:0,d:1200+Math.random()*2300};gz.n=now+hl}else{gz.n=now+1200+Math.random()*2300;const c=Math.random()<.3;gz.tx=c?0:(Math.random()*2-1)*GAZE_RANGE.x;gz.ty=c?0:(Math.random()*2-1)*GAZE_RANGE.y}if(!bl&&!e.nob&&!yw&&Math.hypot((gz.tx-ox)*gf/GAZE_RANGE.x,(gz.ty-oy)*gf/GAZE_RANGE.y)>.4)trigBlink(now)}
const swT=ef=='sweep'?(Math.sin(t*1.1)>0?1:-1)*11:ef=='dart'?(Math.sin(t*2.6)+Math.sin(t*4.1)>.3?1:-1)*8:ef=='look'?Math.sin(t*.9)*9+Math.sin(t*2.3)*3:ef=='dizzy'?Math.sin(t*4.2)*10:thkMod>.05?(Math.sin(t*1.1)>0?1:-1)*11*thkMod:0;swS+=(swT-swS)*Math.min(1,dt*(ef=='look'||ef=='dizzy'?30:10));const sw=swS*(1-lisE),sg=Math.sin(t*1.1)>0?1:-1;if((ef=='sweep'||wantThk)&&sg!==lsg&&!bl)bl={t0:now,c:90,h:30,o:130,slow:0};lsg=sg;
const gs=1-Math.exp(-dt*GLANCE_SPEED);gz.x+=(gz.tx*gf-gz.x)*gs;gz.y+=(gz.ty*gf-gz.y)*gs;
const mm=idle&&!ef&&!wantThk&&!yw?1:0,dX=mm*(1-lisE)*MICRO_MOTION.drift*Math.sin(t*.7+.4),dY=mm*(1-lisE)*MICRO_MOTION.drift*.65*Math.sin(t*.53+1.9);
const gx=P.gx*(1-lisE)+gz.x*(1-lisE)+dX+sw+eo.gx*(1-lisE),gy=P.gy*(1-lisE)+gz.y*(1-lisE)+dY-20*thkMod+eo.gy*(1-lisE)+ywS.gy+(ef=='dizzy'?Math.cos(t*4.2)*6*(1-lisE):0),jit=ef=='jit'?Math.sin(t*37)*2*(1-lisE):0,tu=Math.max(-1,Math.min(1,gx/14));
const pgTx=gx*.45*PUPIL_CFG.gazeGain*(1-lisE),pgTy=gy*.45*PUPIL_CFG.gazeGain*(1-lisE),pLag=1-Math.exp(-dt/PUPIL_CFG.lagSec);
pgz.x+=(pgTx-pgz.x)*pLag;pgz.y+=(pgTy-pgz.y)*pLag;
const pDrX=mm*(1-lisE)*PUPIL_CFG.drift*Math.sin(t*.93+2.1),pDrY=mm*(1-lisE)*PUPIL_CFG.drift*.7*Math.cos(t*.71+.8);
const tg=effSpk?(spkL!=null?spkL:(Math.sin(t*11)+Math.sin(t*6.7+1)+2)/4*(.55+.45*Math.random())):0;lvl+=(tg-lvl)*(1-Math.exp(-dt/(tg>lvl?.02:.044)));if(tg===0&&lvl<.01)lvl=0;const op=lvl,vBob=idle?lvl:0;
const baLid=bl&&bl.slow?ba:0,bsq=bl&&!bl.slow?ba:0;
const col=`rgb(${P.r|0},${P.g|0},${P.b|0})`,
pDMix=1-PUPIL_CFG.darkMix,pCol=`rgb(${Math.round(P.r*pDMix)},${Math.round(P.g*pDMix)},${Math.round(P.b*pDMix)})`,
hCol=`rgb(${Math.round(P.r+(255-P.r)*.65)},${Math.round(P.g+(255-P.g)*.65)},${Math.round(P.b+(255-P.b)*.65)})`,
ywPupilSc=Math.max(0,1-ywS.sq/.45);
const dynPupil=curDyn&&curDyn.pupil?curDyn.pupil:null;
eyes.forEach((o,i)=>{const a=((i?P.aR:P.aL)+(i?-.22:.07)*curMod)*(1-lisE),lisSz=Math.max(.08,.22-Math.max(0,P.sz)*.6)*lisE,szR=lisSz-.04*thkMod+eo.sz+ywS.sz,c=P.cur*(1-lisE),W0=46.8*(1+P.sz+szR+a)*P.wd*(1+.07*lisE),H0=64.8*(1+P.sz+szR+a),Wp=(W0+((i?43.2:46.8)-W0)*c)*(tu*(i?1:-1)>0?1-.2*Math.abs(tu):1+.06*Math.abs(tu)),Hp=H0+((i?21.6:64.8)-H0)*c,W=Wp*curDip*(1+BLINK_SQUASH.wGrow*bsq+.04*ywS.sq),H=Hp*curDip*(1-(1-BLINK_SQUASH.hMin)*bsq)*(1-ywS.sq),ry=H*.6,rrx=P.rr+((i?.333:1)-P.rr)*c,dy=(i?3.6:-3.6)*c+(i?2.5:-2.5)*curMod*(1-lisE);
let tc=(P.tc*(1+(i?-P.la:P.la))+(i?P.tcR:P.tcL))*(1-.5*lisE)+(ef=='droop'?.12*Math.sin(t*.8):0)+eo.tc+ywS.tc;tc=Math.min(1,Math.max(0,tc,baLid));
const rx=rrx*Math.min(W,H)/2,cx0=Math.max(W/2+2,Math.min(320-W/2-2,(i?262.4-W/2:57.6+W/2)+gx*.45)),cy0=Math.max(H/2+2,Math.min(180-H/2-2,72+dy+gy*.45)),tr=`translate(${cx0} ${cy0})`,ye=-H/2+tc*H,
pSc=Math.max(0,P.ps*ywPupilSc)*(1+.24*lisE),pw=W*PUPIL_CFG.wRatio*pSc,ph=H*PUPIL_CFG.hRatio*pSc,
limX=Math.max(0,W*(.5-PUPIL_CFG.edgePad)-pw/2),limY=Math.max(0,H*(.5-PUPIL_CFG.edgePad)-ph/2),
px=Math.max(-limX,Math.min(limX,(i?-1:1)*(P.pin*(1-lisE))*W+pgz.x+pDrX+jit)),py=Math.max(-limY,Math.min(limY,(P.pyf*(1-lisE)+PUPIL_CFG.restY*(1-.5*lisE))*H+pgz.y+pDrY)),
hLimX=Math.max(0,W/2-W*.125-2),hLimY=Math.max(0,H/2-H*.125-2),
hx=Math.max(-hLimX,Math.min(hLimX,(i?-1:1)*(P.pin*(1-lisE))*W+gx*.5+jit)),hy=Math.max(-hLimY,Math.min(hLimY,(P.pyf*(1-lisE))*H+gy*.5));
A(o.mt,{transform:tr});A(o.et,{transform:tr});
for(const r of[o.mw,o.ey])A(r,{x:-W/2,y:-H/2,width:W,height:H,rx});
A(o.ey,{fill:col});
A(o.lt,{x:-W*.7,y:ye-2*H,width:W*1.4,height:2*H,transform:`rotate(${-o.s*(P.ta+eo.ta)*(1-ba)} 0 ${ye})`});
const ywBc=Math.min(.9,P.bc+(i?P.bcR:P.bcL)+ywS.bc);
A(o.lb,{cx:0,cy:H/2+ry-ywBc*H*.62,rx:W*.85,ry});A(o.lf,{x:-W,y:H/2-P.bf*H,width:2*W,height:H});
const pOp=Math.max(0,Math.min(1,P.po))*PUPIL_CFG.baseOpacity;
if(pw>.2&&ph>.2&&pOp>.002){
  const hh=Math.min(ph*.5,Math.max(.6,pw*.34,ph*.22)),hw=Math.min(hh,Math.max(.6,pw*.34));
  A(o.pg,{transform:`translate(${px} ${py})`,opacity:1});
  A(o.pu,{x:-pw/2,y:-ph/2,width:pw,height:ph,rx:Math.min(pw,ph)/2,fill:pCol,'fill-opacity':pOp});
  A(o.hl,{x:pw*.18-hw/2,y:-ph*.22-hh/2,width:hw,height:hh,rx:Math.min(hw,hh)/2,fill:hCol,'fill-opacity':PUPIL_CFG.highlightOpacity*Math.max(0,Math.min(1,P.po))});
}else{A(o.pg,{opacity:0})}
A(o.pe,{cx:hx,cy:hy,rx:W*.125,ry:H*.125,opacity:P.pa});
A(o.hr,{transform:`translate(${hx} ${hy}) scale(${Math.max(0,P.hs)/16})`,opacity:Math.min(1,P.hs/8)});
if(dynPupil&&dynPupil!=='normal'&&dynPupil!=='heart'&&dynPupil!=='none'){
  const dpOp=Math.max(0,1-ywS.sq*2)*(1-bsq*.5);
  A(o.dp,{transform:`translate(${hx} ${hy})`,opacity:dpOp});
  A(o.dpSlit,{rx:Math.max(1.2,W*.07),ry:Math.max(2,H*.34),opacity:dynPupil==='slit'||dynPupil==='cat'?.82:0});
  A(o.dpStar,{transform:`scale(${(Math.min(W,H)/46)*(1+.08*Math.sin(t*6))})`,opacity:dynPupil==='star'?.95:0});
  const sqS=Math.max(3,Math.min(W,H)*.28);
  A(o.dpSq,{x:-sqS/2,y:-sqS/2,width:sqS,height:sqS,opacity:dynPupil==='square'?.78:0});
  A(o.dpTear,{d:`M${-W*.28} ${H*.24}Q0 ${H*.42} ${W*.28} ${H*.24}Q0 ${H*.31} ${-W*.28} ${H*.24}Z`,opacity:dynPupil==='tear'?.85:0});
  A(o.dpHyp,{transform:`scale(${(Math.min(W,H)/48)*(1+.06*Math.sin(t*7))}) rotate(${(t*90)%360})`,opacity:dynPupil==='hypno'?.75:0});
}else{A(o.dp,{opacity:0})}
});
const ywOp=ywS.m>0.02?Math.min(1,ywS.m*4):0;
if(ywOp>0){
  mpo.setAttribute('opacity',0);mp.removeAttribute('transform');
  A(mp,{d:ywPath(ywS.m),'stroke-width':2.5+1.2*ywS.m,stroke:'#e6fbff',fill:'#0b2d38','fill-opacity':1,opacity:ywOp});
  const tOp=Math.max(0,Math.min(1,(ywS.m-.15)*1.5))*ywOp;
  if(tOp>0)A(tn,{cx:0,cy:22*ywS.m-5*ywS.m,rx:Math.max(1,6.2*ywS.m),ry:Math.max(.8,4.2*ywS.m),opacity:tOp});else tn.setAttribute('opacity',0);
}
let moScale=P.ms;
if(ywOp<=0){
  mpo.setAttribute('opacity',0);mp.removeAttribute('transform');
  const wantM=effSpk?'pill':((curDyn&&curDyn.m)||e.m||'none');
  let mTarget=mCur,mWeight=0;
  if(sTw){
    if(sTw.mSc1>0&&wantM=='none'){sTw.mTo='none';sTw.mSc0=mCurScale;sTw.mSc1=0}
    else if(sTw.mSc1===0&&wantM!='none'){if(mCur=='none'){mW={[wantM]:1};mCur=wantM}sTw.mTo=wantM;sTw.mSc0=mCurScale;sTw.mSc1=1}
    else if(wantM!='none'){sTw.mTo=wantM}
    mTarget=sTw.mTo;mWeight=sMorphW;
  }else{
    if(mTw){
      if(mTw.to!==wantM){
        const u=mTw.dur<=0?1:Math.min(1,(now-mTw.t0)/mTw.dur),w=sineIO(u);
        mCurScale=mTw.sc0+(mTw.sc1-mTw.sc0)*w;foldMouth(mTw.to,w);
        const mKeys=Object.keys(mW),hasShape=mCurScale>.002&&!(mKeys.length===1&&mKeys[0]==='none');
        if(wantM=='none'){mTw={to:'none',t0:now,dur:180*(rmF?.5:1),sc0:mCurScale,sc1:0}}
        else{if(!hasShape)mW={[wantM]:1};mTw={to:wantM,t0:now,dur:180*(rmF?.5:1),sc0:mCurScale,sc1:1}}
      }
      const u=mTw.dur<=0?1:Math.min(1,(now-mTw.t0)/mTw.dur),w=sineIO(u);
      mCurScale=mTw.sc0+(mTw.sc1-mTw.sc0)*w;mWeight=w;mTarget=mTw.to;
      if(u>=1){if(mTw.sc1===0){mW={none:1};mCur='none';mCurScale=0}else{mW={[mTw.to]:1};mCur=mTw.to;mCurScale=1}mTarget=mCur;mWeight=0;mTw=null}
    }else if(wantM!==mCur){
      const dur=180*(rmF?.5:1);
      if(wantM=='none'){mW={[mCur]:1};mTw={to:'none',t0:now,dur,sc0:mCurScale,sc1:0}}
      else if(mCur=='none'){mW={[wantM]:1};mCur=wantM;mCurScale=0;mTw={to:wantM,t0:now,dur,sc0:0,sc1:1}}
      else{mW={[mCur]:1};mTw={to:wantM,t0:now,dur,sc0:mCurScale,sc1:1}}
      mTarget=mTw.to;mWeight=0;
    }
  }
  const cw={};
  if(mTarget=='none'){for(const k2 in mW)if(k2!='none')cw[k2]=mW[k2]}
  else{for(const k2 in mW){if(k2=='none')continue;const v=mW[k2]*(1-mWeight);if(v>1e-4)cw[k2]=v}if(mWeight>1e-4)cw[mTarget]=(cw[mTarget]||0)+mWeight}
  if(!Object.keys(cw).length&&mTarget!='none')cw[mTarget]=1;
  if(cw.pill)moScale=P.ms+(1-P.ms)*Math.min(1,cw.pill);
  if(mCurScale<=.002||!Object.keys(cw).length){mp.setAttribute('opacity',0);tn.setAttribute('opacity',0)}
  else{
    const pts=new Array(74).fill(0);let sw=0,sr=0,sg=0,sb=0,fo=0;
    for(const k2 in cw){
      const w=cw[k2],kp=mPts(k2,op),ks=mStyle(k2,op);
      for(let i=0;i<74;i++)pts[i]+=kp[i]*w;
      sw+=ks.sw*w;sr+=ks.sr*w;sg+=ks.sg*w;sb+=ks.sb*w;fo+=ks.fo*w;
    }
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
    for(let i=0;i<pts.length;i+=2){if(pts[i]<minX)minX=pts[i];if(pts[i]>maxX)maxX=pts[i];if(pts[i+1]<minY)minY=pts[i+1];if(pts[i+1]>maxY)maxY=pts[i+1]}
    const mx=(minX+maxX)*.5,my=(minY+maxY)*.5,uMidX=(pts[20]+pts[56])*.5,uMidY=(pts[21]+pts[57])*.5;
    if(mCurScale<1){for(let i=0;i<pts.length;i+=2){pts[i]=mx+(pts[i]-mx)*mCurScale;pts[i+1]=my+(pts[i+1]-my)*mCurScale}}
    A(mp,{d:mPath(pts),'stroke-width':sw*mCurScale,stroke:`rgb(${sr|0},${sg|0},${sb|0})`,fill:fo>.002?'#e6fbff':'none','fill-opacity':fo>.002?fo:1,opacity:1});
    const tGrinW=(cw.teeth||0)*mCurScale;
    if(tGrinW>.2){
      const gh=4.8+op*3.5;
      A(mpo,{d:`M-13 0H13M-6 ${-gh}V${gh}M0 ${-gh}V${gh}M6 ${-gh}V${gh}`,stroke:'#0b2d38','stroke-width':1.6*mCurScale,opacity:Math.min(1,tGrinW)});
    }
    const twS=(cw.tongue||0)*mCurScale;
    if(twS>.002){
      const settledMidY=op*3,
      tnX=mx+(uMidX+4-mx)*mCurScale,tnY=my+(uMidY+(.5+op*3.5-settledMidY)-my)*mCurScale,
      tnOp=twS<.2?twS/.2:1;
      A(tn,{cx:tnX,cy:tnY,rx:4.5*twS,ry:(3+op)*twS,opacity:tnOp});
    }else tn.setAttribute('opacity',0);
  }
}
A(mo,{transform:`translate(160 126) scale(${moScale})`});
const wx=(curDyn&&curDyn.x!==undefined?curDyn.x:e.x)||(wantThk?'bubble':'');
if(sTw){
  sTw.xEnd=wx;
  evalExtraAt(sTw,shapeU,rmF);
}else{
  if(xTw){
    const u=xTw.dur<=0?1:Math.min(1,(now-xTw.t0)/xTw.dur);
    if(xTw.phase=='out'){
      const k=sineIO(u);xSc=xTw.sc0*(1-k);xOp=xTw.op0*(k>.8?(1-k)/.2:1);
      if(u>=1){if(wx){xT=wx;xSc=0;xOp=0;xTw={phase:'in',t0:now,dur:280*(rmF?.5:1)}}else{xT='';xSc=0;xOp=0;xTw=null}}
    }else{
      xSc=overScale(u,rmF);xOp=u>0?1:0;
      if(wx!==xT){xTw={phase:'out',t0:now,dur:180*(rmF?.5:1),sc0:xSc,op0:xOp,next:wx}}
      else if(u>=1){xSc=1;xOp=1;xTw=null}
    }
  }else if(xT!==wx){
    if(xT){xTw={phase:'out',t0:now,dur:180*(rmF?.5:1),sc0:xSc,op0:xOp,next:wx}}
    else if(wx){xT=wx;xSc=0;xOp=0;xTw={phase:'in',t0:now,dur:280*(rmF?.5:1)}}
  }
}
const xo=xOp*(lv?1:.65);
X.hearts.forEach((h,i)=>{const p=(t*.45+i/3)%1;A(h,{transform:`translate(${[140,162,184][i]} ${108-p*58}) scale(${(.6+.15*i)*xSc})`,opacity:xT=='hearts'?xo*(1-p):0})});
X.zzz.forEach((z,i)=>{const p=(t*.35+i*.3)%1,zx=[170,184,200][i],zy=[100,80,56][i]-p*10;A(z,{x:zx,y:zy,transform:`translate(${zx} ${zy}) scale(${xSc}) translate(${-zx} ${-zy})`,opacity:xT=='zzz'?xo*(1-p*.6):0})});
A(X.bubble,{transform:`translate(-30 ${Math.sin(t*2)*1.5-10}) translate(248 44) scale(${xSc}) translate(-248 -44)`,opacity:xT=='bubble'?xo:0});
A(blushL,{transform:`translate(70 111) scale(${xSc}) translate(-70 -111)`});A(blushR,{transform:`translate(250 111) scale(${xSc}) translate(-250 -111)`});A(X.blush,{opacity:xT=='blush'?xo:0});
A(X.handsUp,{opacity:xT=='hands_up'?xo:0,transform:`translate(0 ${Math.sin(t*4)*2}) translate(160 128) scale(${xSc}) translate(-160 -128)`});
A(X.handsDown,{opacity:xT=='hands_down'?xo:0,transform:`translate(160 144) scale(${xSc}) translate(-160 -144)`});
A(X.q,{opacity:xT=='q'?xo:0,transform:`translate(0 ${Math.sin(t*1.8)*2.5}) translate(176 48) scale(${xSc}) translate(-176 -48)`});
const sx=((ef=='shake'?Math.sin(t*34)*.9*k:ef=='dart'||ef=='shiver'?(Math.sin(t*47)*.7+Math.sin(t*29)*.5)*.7*k:ef=='dizzy'?Math.cos(t*4.2)*3.5:0)*(1-lisE))+ywS.trb,fy=eo.fy*(1-lisE)+ywS.fy+wakeFy-VOICE_BOB.y*vBob+(ef=='bounce'?-Math.abs(Math.sin(t*6))*5.5*(1-lisE):ef=='nod'?Math.sin(t*4.5)*4*(1-lisE):ef=='dizzy'?Math.sin(t*4.2)*2.5*(1-lisE):0),tl=((P.tilt||curMod*5)*(1-.8*lisE))+((ef=='sweep'?tu*4:tu*4*thkMod)+(ef=='dizzy'?Math.sin(t*3)*7:0))*(1-lisE)+(sway?Math.sin(t*5.24)*2.2:0)+eo.tl*(1-lisE)+ywS.tl,bs=(ef=='breathe'?1+.012*Math.sin(t*1.6):ef=='pulse'?1+.04*Math.sin(t*5):1+mm*(1-lisE)*MICRO_MOTION.scale*Math.sin(t*1.75))*P.fs*(1+eo.fs);
A(face,{opacity:1,transform:`translate(${sx} ${fy}) rotate(${tl} 160 90) translate(160 90) scale(${bs}) translate(-160 -90)`});
A(gb,{stdDeviation:4*(.8+.3*k)*(emo=='affection'||ef=='pulse'?1+.35*Math.sin(t*10):emo=='angry'?1.5:1)*(1+mm*(1-lisE)*MICRO_MOTION.glow*Math.sin(t*1.9)+VOICE_BOB.glow*vBob+.18*lisE)*ywS.gl})}
raf=requestAnimationFrame(frame);
return{
  setEmotion:(name:string,level=1,dynOpts:Record<string,any>|null=null)=>{if(!E[name])return;const lvl=Math.max(0,Math.min(2,level|0)),nextDKey=dynOpts&&dynOpts.key?dynOpts.key:'',changed=name!==bEmo||lvl!==bLv||nextDKey!==(bDyn&&bDyn.key?bDyn.key:'');bEmo=name;bLv=lvl;bDyn=dynOpts||null;if(stbyPhase!=='none'||fl||wakeRet){tmpThk=0;thkMem=null;return}const now=performance.now();const wasTmp=tmpThk;tmpThk=0;thkMem=null;if(idleStage!=='none'){if(!changed||name==='nap')return;idleStage='none';idleSince=now;ywNext=0;cancelYawn(now)}else if(!changed&&!wasTmp){return}go(bEmo,bLv,bDyn)}, // level 0 soft, 1 normal, 2 strong
  setSpeaking:v=>{spk=v?1:0;if(spk&&tmpThk){const mem=thkMem;tmpThk=0;thkMem=null;if(stbyPhase==='none'&&!fl){const target=mem||{e:bEmo,l:bLv,d:bDyn};go(target.e,target.l,target.d)}}},      // mouth moves while Cattech talks
  setSpeakLevel:v=>{spkL=v==null?null:Math.max(0,Math.min(1,+v||0))}, // normalized 0..1 audio level or null for random fallback
  setIdle:v=>{idle=v?1:0},         // idle glances / micro-motion / timeline
  setIdlePause:v=>{idlePause=v?1:0;const now=performance.now();idleSince=now;ywNext=0;if(!idlePause||stbyPhase!=='none'||bEmo==='nap')return;cancelYawn(now);const bDKey=bDyn&&bDyn.key?bDyn.key:'';if(idleStage=='nap'){idleStage='none';bl={t0:now,c:160,h:90,o:360,slow:1};napWake={t0:now,dur:.75};go(bEmo,bLv,bDyn)}else if(idleStage=='yawnWait'||idleStage=='yawned'){idleStage='none';if(!fl&&(emo!=bEmo||lv!=bLv||curDKey!==bDKey))go(bEmo,bLv,bDyn)}}, // pause & hold idle clock at 0
  markActivity:()=>{if(stbyPhase!='none')return;const now=performance.now();idleSince=now;ywNext=0;cancelYawn(now);const bDKey=bDyn&&bDyn.key?bDyn.key:'';if(idleStage=='nap'){idleStage='none';bl={t0:now,c:160,h:90,o:360,slow:1};napWake={t0:now,dur:.75};go(bEmo,bLv,bDyn)}else if(idleStage=='yawnWait'||idleStage=='yawned'){idleStage='none';if(!fl&&(emo!=bEmo||lv!=bLv||curDKey!==bDKey))go(bEmo,bLv,bDyn)}}, // speech wakes yawn/nap and resets idle clock (never wakes standby)
  setMusicSway:v=>{sway=v?1:0;if(sway&&tmpThk){const mem=thkMem;tmpThk=0;thkMem=null;if(stbyPhase==='none'&&!fl){const target=mem||{e:bEmo,l:bLv,d:bDyn};go(target.e,target.l,target.d)}}},    // head sways while music plays
  setCuriousEyes:v=>{curT=v?1:0},   // gentle curious eye proportion + tilt while speaking a question
  setListening:v=>{lisT=v?1:0},     // reaction: attentive widened centered eyes while listening
  setThinking:v=>{const next=v?1:0;thkT=next;if(next&&!sway){if(!tmpThk&&stbyPhase==='none'&&!wakeRet&&!spk&&!fl&&emo!=='neutral'&&emo!=='thinking'){thkMem={e:bEmo,l:bLv,d:bDyn};tmpThk=1;go('thinking',1)}}else if(tmpThk){const mem=thkMem;tmpThk=0;thkMem=null;if(stbyPhase==='none'&&!fl){const target=mem||{e:bEmo,l:bLv,d:bDyn};go(target.e,target.l,target.d)}}},      // reaction: thinking glance + thought bubble
  flash:(name,ms=1200,level=1)=>{if(!E[name]||stbyPhase!=='none')return;const d=Math.max(0,+ms||0);if(!d)return;const now=performance.now();tmpThk=0;thkMem=null;cancelYawn(now);if(idleStage=='nap'||idleStage=='yawnWait'||idleStage=='yawned'){idleStage='none';idleSince=now;ywNext=0}fl={name,until:now+d};if(emo!==name||lv!==level||curDKey!=='')go(name,level,null)}, // temporary override reaction (wakes nap, not standby)
  yawn:()=>{if(stbyPhase=='none'&&idleStage!='nap'&&!fl&&!spk&&!thkT&&emo=='neutral'&&!yw)yw={t0:performance.now()}},
  wake:()=>{if(stbyPhase!='asleep'&&stbyPhase!='entering')return;const wasA=stbyPhase=='asleep',now=performance.now();stbyPhase='waking';stbyT0=now;idleStage='none';idleSince=now;fl=null;yw=null;ywCanc=null;ywNext=0;tmpThk=0;thkMem=null;wakeRet=0;emo='neutral';lv=1;curDyn=null;curDKey='';P=vec('neutral',1);sTw=null;cTw=null;curDip=1;bl=null;pgz={x:0,y:0};mW={none:1};mCur='none';mTw=null;mCurScale=0;xSc=0;xOp=0;xT='';xTw=null;if(wasA&&pwrCb)pwrCb(false)},
  onPowerChange:cb=>{pwrCb=cb;if(cb)cb(stbyPhase=='asleep');return()=>{if(pwrCb===cb)pwrCb=null}},
  destroy:()=>{cancelAnimationFrame(raf);raf=0;fl=null;ent=null;sTw=null;cTw=null;mTw=null;xTw=null;yw=null;ywCanc=null;ywNext=0;tmpThk=0;thkMem=null;napWake=null;pwrCb=null;while(svg.firstChild)svg.removeChild(svg.firstChild)}
};
}
