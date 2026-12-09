import Lenis from './vendor/lenis.mjs';
import {seedState,solve} from './engine.mjs';
const root=document.documentElement,story=document.querySelector('#story'),stage=story.querySelector('.stage'),scene=document.querySelector('#photo-stage'),world=document.querySelector('#photo-world'),photo=document.querySelector('#reference-photo');
const chapters=[...story.querySelectorAll('.chapter')],moduleEls=[...world.querySelectorAll('.photo-module')],pins=[...document.querySelectorAll('.photo-pin')],explodedHeading=document.querySelector('#exploded-heading'),tilt=document.querySelector('#photo-tilt'),tiltName=document.querySelector('#tilt-name'),status=document.querySelector('#photo-status'),toggle=document.querySelector('[data-motion-toggle]'),bar=document.querySelector('#story-progress-bar'),index=document.querySelector('#story-index');
const deliveryFlow=document.querySelector('#delivery-flow');
const names=['Supply depot','Community hub','Receiving neighborhood'];
const destinations={opening:0,exploded:.21,constraints:.39,comparison:.63,resilience:.91};
const labels=['opening','constraints','comparison','resilience'];
const moduleData=[
 {start:[468,625],end:[306,535],anchor:[540,565],w:570,h:440},
 {start:[860,540],end:[836,535],anchor:[876,486],w:530,h:460},
 {start:[1285,510],end:[1366,535],anchor:[1312,467],w:585,h:440},
];
const motion=matchMedia('(prefers-reduced-motion: reduce)'),compact=matchMedia('(max-width: 720px), (max-height: 620px)'),clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v)),lerp=(a,b,p)=>a+(b-a)*p,smooth=t=>{t=clamp(t);return t*t*(3-2*t)},ramp=(p,a,b)=>smooth((p-a)/(b-a)),mixLog=(a,b,t)=>Math.exp(lerp(Math.log(a),Math.log(b),t));
let preferenceOverride=null,manuallyPaused=false,paused=motion.matches||compact.matches,lenis=null,raf=0,visible=true,dirty=true,lastP=-1,step=0,lastStep=-1,px=0,py=0,hx=0,hy=0,dx=0,dy=0,sdx=0,sdy=0,drag=null;
// The full photograph replaces the small blurred copy only once it has decoded.
const lqip=document.querySelector('#photo-lqip');let photoLoaded=false;
const photoDone=()=>{photoLoaded=true;photo.classList.add('is-loaded');dirty=true;kick()};
// decode() can stay pending for seconds on a hidden image, so the photograph is shown after 600 ms at the latest.
const photoDecode=()=>{let shown=false;const show=()=>{if(!shown){shown=true;photoDone()}};photo.decode().catch(()=>{}).then(show);setTimeout(show,600)};
if(photo.complete&&photo.naturalWidth)photoDecode();else{photo.addEventListener('load',photoDecode,{once:true});photo.addEventListener('error',photoDone,{once:true})}
// The three exploded photographs are only needed once the reader starts to scroll, so they load after the first paint and the aerial hero stays first.
const moduleImgs=[...world.querySelectorAll('.photo-module img[data-src]')];let modulesReady=false,modulesLoading=false;
function loadModules(){if(modulesLoading||paused)return;modulesLoading=true;
 Promise.all(moduleImgs.map(img=>{img.sizes=img.dataset.sizes;img.srcset=img.dataset.srcset;img.src=img.dataset.src;return img.decode().catch(()=>{})})).then(()=>{modulesReady=true;dirty=true;kick()})}
const whenIdle=window.requestIdleCallback?cb=>requestIdleCallback(cb,{timeout:2000}):cb=>setTimeout(cb,400);
if(document.readyState==='complete')whenIdle(loadModules);else addEventListener('load',()=>whenIdle(loadModules),{once:true});
addEventListener('scroll',()=>loadModules(),{passive:true});
const span=()=>Math.max(1,story.offsetHeight-stage.offsetHeight),progress=()=>clamp(-story.getBoundingClientRect().top/span());
function startLenis(){if(lenis||paused)return;lenis=new Lenis({autoRaf:false,lerp:.080,smoothWheel:true,syncTouch:false,autoResize:true,overscroll:true,anchors:false,prevent:el=>el.closest?.('[data-lenis-prevent]')!=null});root.dataset.scrollEngine='lenis'}
function stopLenis(){lenis?.destroy();lenis=null;delete root.dataset.scrollEngine}
function go(id,instant=false){if(!(id in destinations))return;const i=labels.indexOf(id);
 if(paused){(id==='exploded'?explodedHeading:chapters[Math.max(0,i)]).scrollIntoView({block:'start',behavior:'instant'});return}
 const y=story.offsetTop+destinations[id]*span();
 if(lenis)lenis.scrollTo(y,{immediate:instant,duration:instant?0:1.35,easing:t=>1-Math.pow(1-t,3)});else window.scrollTo({top:y,behavior:'instant'});
}
const pose=(cx,cy,s,sx,sy)=>({cx,cy,s,sx,sy});
function interpolate(a,b,t){return pose(lerp(a.cx,b.cx,t),lerp(a.cy,b.cy,t),mixLog(a.s,b.s,t),lerp(a.sx,b.sx,t),lerp(a.sy,b.sy,t))}
function pinPosition(el,x,y,exploded){el.classList.toggle('is-exploded',exploded);el.style.transform='translate3d('+x.toFixed(2)+'px,'+y.toFixed(2)+'px,0)'+(exploded?' translateX(-50%)':' translateY(-50%)')}
function update(p){
 const W=stage.clientWidth,H=stage.clientHeight;if(!W||!H)return;const mobile=W<=720,fit=Math.min(W/1672,H/941),e=ramp(p,.07,.205),zoom=ramp(p,.23,.365),toHub=ramp(p,.455,.600),toHomes=ramp(p,.685,.87);
 // The photo and isolated pieces share one continuous world-coordinate camera. All positions are derived from the source image.
 const intro=pose(836,470.5,fit,W*.5,H*.51);
 const overview=pose(836,470.5,fit*.96,W*.5,H*.43);
 const gutter=clamp(W*.046,24,72),canvasInset=Math.max(0,(W-1600)/2),copyWidth=W<=1030?clamp(W*.35,252,330):clamp(W*.306,270,430),left=canvasInset+gutter+copyWidth+24,right=W-canvasInset-gutter*.65;
 // Each building gets a second, closer move: after it is framed whole, the camera pushes toward the part the copy talks about (loading bays, glazed hall, front doors).
 const detail=[[330,575],[847,558],[1395,557]],grow=[.13,.26,.24],dive=[ramp(p,.34,.45),ramp(p,.575,.68),ramp(p,.85,.97)];
 const focus=(i,d=0)=>{const m=moduleData[i],s=Math.min((right-left)*.97/m.w,H*.79/m.h)*(1+grow[i]*(W<1500?.5:1)*d);return pose(lerp(m.end[0],detail[i][0],d),lerp(m.end[1],detail[i][1],d),s,lerp((left+right)/2,left+(right-left)*.55,d),lerp(H*.53,H*.55,d))};
 let cam=interpolate(intro,overview,e);cam=interpolate(cam,focus(0,dive[0]),zoom);cam=interpolate(cam,focus(1,dive[1]),toHub);cam=interpolate(cam,focus(2,dive[2]),toHomes);cam.s*=1-.16*Math.max(Math.sin(Math.PI*toHub),Math.sin(Math.PI*toHomes));
 // Minimal pointer motion is a depth illusion, not rotation of a synthetic 3D object.
 const motionGain=zoom*.65;const tx=cam.sx-cam.cx*cam.s+hx*3.5*motionGain,ty=cam.sy-cam.cy*cam.s+hy*2.5*motionGain;
 world.style.transform='translate3d('+tx.toFixed(3)+'px,'+ty.toFixed(3)+'px,0) scale('+cam.s.toFixed(5)+')';
 // Slowly push the source photo into the district, then lift the photoreal pieces from their corresponding locations.
 const sourceOpacity=modulesReady?1-ramp(p,.095,.205):1,photoTransform='scale('+(1+e*.105).toFixed(5)+') translateY('+(e*40).toFixed(2)+'px)';
 photo.style.opacity=sourceOpacity.toFixed(4);photo.style.transform=photoTransform;lqip.style.opacity=photoLoaded?'0':sourceOpacity.toFixed(4);lqip.style.transform=photoTransform;
 const lift=ramp(p,.075,.205),cutouts=modulesReady?ramp(p,.09,.185):0,weight0=1-toHub,weight1=toHub-toHomes,weight2=toHomes;
 const weights=[lerp(1,weight0,zoom),lerp(1,weight1,zoom),lerp(1,weight2,zoom)];
 moduleData.forEach((m,i)=>{
  const x=lerp(m.start[0],m.end[0],lift),y=lerp(m.start[1],m.end[1],lift);
  const scale=lerp(.82,.92,lift)+zoom*.08*weights[i],focusWeight=zoom*weights[i],fieldTilt=(hx*2.5+sdx)*focusWeight,verticalTilt=(-hy*1.6+sdy)*focusWeight;
  const parx=hx*4*focusWeight,pary=hy*2*focusWeight;
  moduleEls[i].style.opacity=(cutouts*weights[i]).toFixed(4);
  moduleEls[i].style.transform='translate3d('+(x-m.w/2+parx).toFixed(2)+'px,'+(y-m.h/2+pary).toFixed(2)+'px,0) scale('+scale.toFixed(4)+') perspective(1300px) rotateY('+fieldTilt.toFixed(3)+'deg) rotateX('+verticalTilt.toFixed(3)+'deg)';
  const isExploded=p>=.13,ax=isExploded?x:m.anchor[0],ay=isExploded?y+m.h*.42:m.anchor[1];
  const sx=tx+ax*cam.s,sy=ty+ay*cam.s;
  pins[i].hidden=!photoLoaded||mobile||p>.12||sx<18||sx>W-130||sy<100||sy>H-110;
  if(!pins[i].hidden)pinPosition(pins[i],sx,sy,isExploded);
 });
 // Copy arrives once the artwork has cleared its column and stays until the artwork reaches it. The exploded headline sits above the artwork, so it holds until the depot copy takes over.
 const heroFade=1-ramp(p,.09,.105),explodedFade=ramp(p,.105,.13)*(1-ramp(p,.315,.34));
 const fades=[heroFade,ramp(p,.33,.352)*(1-ramp(p,.47,.495)),ramp(p,.555,.58)*(1-ramp(p,.715,.74)),ramp(p,.825,.85)];
 step=p<.30?0:p<.53?1:p<.765?2:3;
 // The hub headline outlasts its data panel, because the photo passes under the panel first.
 const textFades=[fades[0],fades[1],ramp(p,.555,.58)*(1-ramp(p,.74,.762)),ramp(p,.768,.79)];
 chapters.forEach((ch,i)=>{const a=textFades[i],panel=ch.querySelector('.data-panel');if(panel){const b=fades[i];panel.style.opacity=b.toFixed(4);panel.classList.toggle('is-away',b<.59);}ch.style.opacity=a.toFixed(4);ch.style.visibility='visible';ch.classList.toggle('is-away',a<.59);ch.style.transform='translate3d(0,'+((1-a)*(i===0?-12:14))+'px,0)';});
 explodedHeading.style.opacity=explodedFade.toFixed(4);explodedHeading.style.transform='translateY('+((1-explodedFade)*12)+'px)';explodedHeading.setAttribute('aria-hidden',String(explodedFade<.59));
 const flowFade=ramp(p,.145,.20)*(1-ramp(p,.235,.29));deliveryFlow.hidden=flowFade<.005;deliveryFlow.style.opacity=flowFade.toFixed(3);deliveryFlow.inert=flowFade<.60;deliveryFlow.setAttribute('aria-hidden',String(flowFade<.60));
 tilt.hidden=step===0||fades[step]<.6;status.hidden=step!==3||!outage||fades[3]<.6;scene.classList.toggle('is-detail',step>0);
 if(lastStep!==step){lastStep=step;index.textContent=String(step+1).padStart(2,'0');tiltName.textContent='Adjust view';document.querySelectorAll('.site-nav nav a').forEach(a=>{if(a.hash==='#'+labels[step])a.setAttribute('aria-current','step');else a.removeAttribute('aria-current')})}
 bar.style.transform='scaleX('+p.toFixed(5)+')';root.dataset.view=step?names[step-1].toLowerCase().replaceAll(' ','-'):(p>.12?'exploded':'overview');
}
function tick(t){raf=0;if(document.hidden||paused)return;lenis?.raf(t);let p=progress();
 if(visible){hx+=(px-hx)*.105;hy+=(py-hy)*.105;sdx+=(dx-sdx)*.14;sdy+=(dy-sdy)*.14;const settling=Math.abs(px-hx)+Math.abs(py-hy)+Math.abs(dx-sdx)+Math.abs(dy-sdy)>.001;if(dirty||Math.abs(p-lastP)>.0001||settling){update(p);lastP=p;dirty=false}}
 raf=requestAnimationFrame(tick);
}
function kick(){if(!raf&&!paused&&!document.hidden)raf=requestAnimationFrame(tick)}
function staticMode(next,keep=true){const n=paused?Math.max(0,chapters.findIndex(c=>c.getBoundingClientRect().top>=-c.offsetHeight*.5)):step;
 paused=next;root.dataset.motion=next?'paused':'on';toggle.setAttribute('aria-pressed',String(next));toggle.querySelector('span').textContent=next?'Resume motion':'Pause motion';toggle.title=next?'Resume photographic motion':'Pause photographic motion';toggle.querySelector('path').setAttribute('d',next?'M9 5v14l11-7Z':'M9 5v14M15 5v14');
 toggle.hidden=compact.matches;
 if(next){deliveryFlow.hidden=false;deliveryFlow.inert=false;deliveryFlow.setAttribute('aria-hidden','false');explodedHeading.setAttribute('aria-hidden','false');stopLenis();if(raf)cancelAnimationFrame(raf);raf=0;chapters.forEach(c=>{c.inert=false;c.removeAttribute('aria-hidden')});story.querySelectorAll('.chapter,.chapter .data-panel').forEach(el=>{el.classList.remove('is-away');if(el.classList.contains('data-panel'))el.style.opacity=''});if(keep)go(labels[n],true)}
 else{root.dataset.photoReady='true';loadModules();startLenis();dirty=true;lastP=-1;if(keep)go(labels[n],true);kick();}
}
toggle.addEventListener('click',()=>{manuallyPaused=!paused;preferenceOverride=manuallyPaused;staticMode(manuallyPaused||compact.matches)});motion.addEventListener('change',()=>{preferenceOverride=null;staticMode(manuallyPaused||motion.matches||compact.matches)});compact.addEventListener('change',()=>staticMode(manuallyPaused||(preferenceOverride??motion.matches)||compact.matches));
// Faded chapters stay in the tab order. Focusing one moves the story to it, so keyboard users reach every control.
chapters.forEach((ch,i)=>ch.addEventListener('focusin',e=>{if(!paused&&(ch.classList.contains('is-away')||e.target.closest('.data-panel.is-away')))go(labels[i],true)}));
for(const a of document.querySelectorAll('a[href^="#"]'))a.addEventListener('click',e=>{const id=a.hash.slice(1);if(!(id in destinations))return;e.preventDefault();history.replaceState(null,'',a.hash);go(id)});
for(const pin of [...pins,...deliveryFlow.querySelectorAll('button')])pin.addEventListener('click',()=>{const id=labels[Number(pin.dataset.target)];history.replaceState(null,'','#'+id);go(id)});
scene.addEventListener('pointermove',e=>{if(paused||e.pointerType==='touch')return;const r=stage.getBoundingClientRect();px=clamp((e.clientX-r.left)/r.width*2-1,-1,1);py=clamp((e.clientY-r.top)/r.height*2-1,-1,1);if(drag&&drag.id===e.pointerId){dx=clamp(drag.x+(e.clientX-drag.sx)*.033,-10,10);dy=clamp(drag.y-(e.clientY-drag.sy)*.026,-7,7);dirty=true}});
scene.addEventListener('pointerleave',()=>{if(!drag)px=py=0});
scene.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'||e.button!==0||step===0)return;drag={id:e.pointerId,sx:e.clientX,sy:e.clientY,x:dx,y:dy};scene.setPointerCapture(e.pointerId);scene.classList.add('is-dragging')});
function release(e){if(!drag)return;drag=null;scene.classList.remove('is-dragging');if(scene.hasPointerCapture(e.pointerId))scene.releasePointerCapture(e.pointerId)};
scene.addEventListener('pointerup',release);scene.addEventListener('pointercancel',release);
tilt.querySelectorAll('button').forEach(b=>b.addEventListener('click',()=>{const v=Number(b.dataset.tilt);if(v===0)dx=dy=0;else dx=clamp(dx+v*4,-10,10);dirty=true}));
new ResizeObserver(()=>{dirty=true;kick()}).observe(stage);
new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;if(visible){dirty=true;kick()}},{rootMargin:'30px'}).observe(stage);
document.addEventListener('visibilitychange',()=>{if(document.hidden&&raf){cancelAnimationFrame(raf);raf=0}else{dirty=true;kick()}});
window.addEventListener('pagehide',()=>{if(raf)cancelAnimationFrame(raf);raf=0;stopLenis()});
window.addEventListener('pageshow',e=>{if(e.persisted&&!paused){startLenis();dirty=true;kick()}});
const state=seedState(),plans={priority:solve(state,'priority'),fifo:solve(state,'fifo')},p=plans.priority.metrics,f=plans.fifo.metrics;
const $=id=>document.getElementById(id),put=(id,v)=>$(id).textContent=v;
const pct=m=>m.criticalRequested?100*m.criticalAllocated/m.criticalRequested:0;
put('overview-stock',Object.values(state.inventory).reduce((a,b)=>a+b,0));put('overview-demand',p.requested);put('overview-plan',p.allocated);
put('hero-stock',Object.values(state.inventory).reduce((a,b)=>a+b,0));put('hero-demand',p.requested);put('hero-vehicles',state.vehicles.length);put('scene-stock',Object.values(state.inventory).reduce((a,b)=>a+b,0));put('scene-demand',p.requested);put('scene-capacity',p.totalCU);
put('film-priority',p.criticalAllocated+' / '+p.criticalRequested);put('film-fifo',f.criticalAllocated+' / '+f.criticalRequested);
$('film-priority-bar').style.transform='scaleX('+(pct(p)/100)+')';$('film-fifo-bar').style.transform='scaleX('+(pct(f)/100)+')';
put('film-tradeoff','Urgency first assigns '+(p.criticalAllocated-f.criticalAllocated)+' more critical units (+'+(pct(p)-pct(f)).toFixed(1)+' percentage points), but '+(f.allocated-p.allocated)+' fewer units overall.');
function policy(mode){const m=plans[mode].metrics;put('film-coverage',pct(m).toFixed(1));put('film-coverage-caption',m.criticalAllocated+' of '+m.criticalRequested+' critical units assigned');document.querySelectorAll('[data-policy]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.policy===mode)));}
document.querySelectorAll('[data-policy]').forEach(b=>b.addEventListener('click',()=>policy(b.dataset.policy)));
policy('priority');
const locked=seedState();locked.committed=plans.priority.lines.filter(l=>l.requestId==='r-005').map(l=>({...l,status:'dispatched'}));
const qty=locked.committed.reduce((n,l)=>n+l.qty,0),before=solve(locked,'priority'),disrupted=structuredClone(locked);
disrupted.vehicles.find(v=>v.id==='v-south').active=false;const after=solve(disrupted,'priority');
const retained=locked.committed.filter(l=>after.lines.some(x=>x.id===l.id&&x.qty===l.qty&&x.vehicleId===l.vehicleId&&x.status===l.status)).reduce((n,l)=>n+l.qty,0);
let outage=false;const action=$('film-outage-button');
function setOutage(){dirty=true;const m=(outage?after:before).metrics;put('film-outage',m.criticalAllocated);put('film-van-status',outage?'Offline':'Available');$('film-van-status').classList.toggle('offline',outage);put('film-locked',(outage?retained:qty)+' units '+(outage?'retained':'committed'));put('film-outage-detail',outage?(before.metrics.criticalAllocated-m.criticalAllocated)+' fewer critical units assigned.':'Held fixed during replanning.');action.setAttribute('aria-pressed',String(outage));action.textContent=outage?'Restore South Van':'Take South Van offline'}
action.addEventListener('click',()=>{outage=!outage;setOutage()});setOutage();
// Render the source image before enabling the camera, then load and composite the isolated photographic objects.
root.dataset.enhanced='true';if(paused){staticMode(true,false)}else{root.dataset.motion='on';update(progress());root.dataset.photoReady='true';startLenis();kick()}
if(location.hash&&location.hash.slice(1) in destinations)requestAnimationFrame(()=>go(location.hash.slice(1),true));
