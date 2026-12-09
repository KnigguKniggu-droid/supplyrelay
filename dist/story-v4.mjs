import { seedState, solve, ITEMS } from './engine.mjs';
const root=document.documentElement;
const story=document.getElementById('story');
const stage=story.querySelector('.stage');
const chapters=[...story.querySelectorAll('.chapter')];
const shots=[...story.querySelectorAll('.shot')],media=story.querySelector('.media');
const veil=story.querySelector('.scene-veil');
const progressBar=document.getElementById('story-progress-bar'), sceneIndex=document.getElementById('story-index');
const toggle=document.querySelector('[data-motion-toggle]');
const motionPreference=matchMedia('(prefers-reduced-motion:reduce)');
let paused=motionPreference.matches||matchMedia("(max-width:700px) and (max-height:650px)").matches, frame=0, lastIndex=-1, lastProgress=-1;
const clamp=x=>Math.min(1,Math.max(0,x));
const interp=(a,b,t)=>a+(b-a)*t;
const smooth=x=>{x=clamp(x);return x*x*(3-2*x)};
const ramp=(p,a,b)=>smooth((p-a)/(b-a));
const progress=()=>clamp(-story.getBoundingClientRect().top/Math.max(1,story.offsetHeight-stage.offsetHeight));
const stops=[0,.3,.56,.85];
// The pinned camera is a continuous native-scroll-driven 2D film with original matching stills.
function draw(){
 frame=0;if(paused||document.hidden)return;
 const p=progress();if(Math.abs(p-lastProgress)<.00005)return;lastProgress=p;
 const push=ramp(p,.025,.255), road=ramp(p,.255,.70), close=ramp(p,.70,1);
 shots[0].style.transform='scale('+interp(1,1.76,push)+') translate3d('+interp(0,1,push)+'%,'+interp(0,-3,push)+'%,0)';
 shots[1].style.transform='scale('+interp(1.02,1.26,road)+') translate3d('+interp(0,-2,road)+'%,'+interp(0,-1.5,road)+'%,0)';
 shots[2].style.transform='scale('+interp(1.01,1.14,close)+') translate3d(0,'+interp(0,-1,close)+'%,0)';
 shots[1].style.opacity=p>=.255?'1':'0';
 shots[2].style.opacity=p>=.70?'1':'0';
 const focus=(a,w)=>Math.max(0,1-Math.abs(p-a)/w)**2;
 const blur=16*Math.max(focus(.255,.035),focus(.70,.035));
 media.style.filter=blur>.15?'blur('+blur.toFixed(1)+'px)':'none';
 veil.style.opacity=ramp(p,.17,.3).toFixed(4);
 const fades=[1-ramp(p,.07,.19),ramp(p,.252,.29)*(1-ramp(p,.37,.45)),ramp(p,.43,.52)*(1-ramp(p,.64,.72)),ramp(p,.69,.79)];
 let idx=0;for(let i=1;i<fades.length;i++)if(fades[i]>fades[idx])idx=i;
 if(p>.74)idx=3;
 chapters.forEach((chapter,i)=>{
  const alpha=fades[i];
  chapter.style.opacity=alpha.toFixed(4);
  chapter.style.visibility=alpha>.008?'visible':'hidden';
  chapter.style.transform='translate3d(0,'+(i===0?-22*(1-alpha):22*(1-alpha))+'px,0)';
  chapter.style.pointerEvents=i===idx&&alpha>.65?'auto':'none';
  chapter.inert=i!==idx||alpha<.55;
  chapter.setAttribute('aria-hidden',String(i!==idx||alpha<.55));
 });
 if(idx!==lastIndex){sceneIndex.textContent=String(idx+1).padStart(2,'0');lastIndex=idx}
 progressBar.style.transform='scaleX('+p.toFixed(4)+')';
}
const schedule=()=>{if(!frame&&!paused&&!document.hidden)frame=requestAnimationFrame(draw)};
window.addEventListener('scroll',schedule,{passive:true});
window.addEventListener('resize',()=>{lastProgress=-1;schedule()},{passive:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&frame){cancelAnimationFrame(frame);frame=0}else{lastProgress=-1;schedule()}});
function pause(next,keep=true){
 const current=paused?Math.max(0,chapters.findIndex(c=>c.getBoundingClientRect().top>=-c.offsetHeight/2)):Math.max(0,lastIndex);
 paused=next;root.dataset.motion=next?'paused':'on';
 toggle.setAttribute('aria-pressed',String(next));toggle.title=next?'Resume story motion':'Pause story motion';toggle.querySelector('span').textContent=next?'Resume motion':'Pause motion';
 toggle.querySelector('path').setAttribute('d',next?'M9 5v14l11-7Z':'M9 5v14M15 5v14');
 if(next){if(frame)cancelAnimationFrame(frame);frame=0;chapters.forEach(c=>{c.inert=false;c.removeAttribute('aria-hidden')});if(keep)chapters[current]?.scrollIntoView({block:'start',behavior:'instant'})}
 else{lastProgress=-1;if(keep)scrollTo({top:story.offsetTop+stops[current]*(story.offsetHeight-stage.offsetHeight),behavior:'instant'});draw()}
}
toggle.addEventListener('click',()=>pause(!paused));
motionPreference.addEventListener?.('change',e=>pause(e.matches));
document.querySelectorAll('a[href^="#"]').forEach(a=>a.addEventListener('click',e=>{
 const id=a.hash.slice(1), n=['opening','constraints','comparison','resilience'].indexOf(id);if(n<0)return;
 e.preventDefault();history.replaceState(null,'','#'+id);
 if(paused)chapters[n].scrollIntoView({block:'start',behavior:'instant'});else scrollTo({top:story.offsetTop+stops[n]*(story.offsetHeight-stage.offsetHeight),behavior:'smooth'});
}));
pause(paused,false);
if(location.hash){const i=['#opening','#constraints','#comparison','#resilience'].indexOf(location.hash);if(i>=0)requestAnimationFrame(()=>{if(paused)chapters[i].scrollIntoView();else scrollTo({top:story.offsetTop+stops[i]*(story.offsetHeight-stage.offsetHeight),behavior:'instant'})})}
const state=seedState(),plans={priority:solve(state,'priority'),fifo:solve(state,'fifo')},p=plans.priority.metrics,f=plans.fifo.metrics;
const $=id=>document.getElementById(id),put=(id,v)=>$(id).textContent=v;
const pct=m=>m.criticalRequested?100*m.criticalAllocated/m.criticalRequested:0;
put('scene-request-count',state.requests.length);put('scene-item-count',Object.keys(ITEMS).length);put('scene-vehicle-count',state.vehicles.length);
put('film-priority',p.criticalAllocated+' / '+p.criticalRequested);put('film-fifo',f.criticalAllocated+' / '+f.criticalRequested);
$('film-priority-bar').style.width=pct(p)+'%';$('film-fifo-bar').style.width=pct(f)+'%';
put('film-tradeoff',(pct(p)-pct(f)).toFixed(1)+' percentage-point gain in critical coverage. Urgency first assigns '+p.allocated+' total items vs '+f.allocated+' for first come.');
function policy(mode){const m=plans[mode].metrics;put('film-coverage',pct(m).toFixed(1));put('film-coverage-caption',m.criticalAllocated+' of '+m.criticalRequested+' critical units assigned');document.querySelectorAll('[data-policy]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.policy===mode)));}
document.querySelectorAll('[data-policy]').forEach(b=>b.addEventListener('click',()=>policy(b.dataset.policy)));
policy('priority');
const locked=seedState();locked.committed=plans.priority.lines.filter(l=>l.requestId==='r-005').map(l=>({...l,status:'dispatched'}));
const qty=locked.committed.reduce((n,l)=>n+l.qty,0),before=solve(locked,'priority'),disrupted=structuredClone(locked);
disrupted.vehicles.find(v=>v.id==='v-south').active=false;const after=solve(disrupted,'priority');
const retained=locked.committed.filter(l=>after.lines.some(x=>x.id===l.id&&x.qty===l.qty&&x.vehicleId===l.vehicleId&&x.status===l.status)).reduce((n,l)=>n+l.qty,0);
let outage=false;const action=$('film-outage-button');
function setOutage(){const m=(outage?after:before).metrics;put('film-outage',m.criticalAllocated);put('film-van-status',outage?'Offline':'Available');$('film-van-status').classList.toggle('offline',outage);put('film-locked',(outage?retained:qty)+' units '+(outage?'retained':'committed'));put('film-outage-detail',outage?(before.metrics.criticalAllocated-m.criticalAllocated)+' fewer critical units assigned.':'Held fixed during replanning.');action.setAttribute('aria-pressed',String(outage));action.innerHTML=(outage?'Restore van':'Simulate van outage')+' <span aria-hidden="true"><svg class="inline-arrow" viewBox="0 0 16 16"><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'}
action.addEventListener('click',()=>{outage=!outage;setOutage()});setOutage();
