import { seedState, solve, ITEMS } from './engine.mjs';
const seed=seedState();
const plans={priority:solve(seed,'priority'),fifo:solve(seed,'fifo')};
const p=plans.priority.metrics,f=plans.fifo.metrics;
const format=n=>Number(n).toLocaleString('en-US');
const percent=m=>m.criticalRequested?m.criticalAllocated/m.criticalRequested*100:0;
const sum=(values,key='qty')=>values.reduce((n,x)=>n+Number(x[key]||0),0);
const byId=id=>document.getElementById(id);
const set=(id,value)=>byId(id).textContent=value;
set('seed-requests',seed.requests.length);set('seed-categories',Object.keys(ITEMS).length);set('seed-vehicles',seed.vehicles.length);
set('priority-label',p.criticalAllocated+' / '+p.criticalRequested+' ('+percent(p).toFixed(1)+'%)');
set('fifo-label',f.criticalAllocated+' / '+f.criticalRequested+' ('+percent(f).toFixed(1)+'%)');
byId('priority-bar').style.width=percent(p)+'%';byId('fifo-bar').style.width=percent(f)+'%';
set('priority-total',p.allocated);set('fifo-total',f.allocated);set('gain',(percent(p)-percent(f)).toFixed(1));
const locked=seedState();
locked.committed=plans.priority.lines.filter(l=>l.requestId==='r-005').map(l=>({...l,status:'dispatched'}));
const lockedQty=sum(locked.committed);
const before=solve(locked,'priority');
const outage=structuredClone(locked);outage.vehicles.find(v=>v.id==='v-south').active=false;
const after=solve(outage,'priority');
const retained=locked.committed.every(l=>after.lines.some(x=>x.id===l.id&&x.qty===l.qty&&x.vehicleId===l.vehicleId&&x.status===l.status));
let scene='overview', mode='priority', isOutage=false;
const ns='http://www.w3.org/2000/svg';
const S=(kind,attributes,content=null)=>{const e=document.createElementNS(ns,kind);for(const [key,value] of Object.entries(attributes))e.setAttribute(key,String(value));if(content!==null)e.textContent=content;return e};
const critical=seed.requests.filter(r=>r.urgency===3);
const itemKeys=Object.keys(ITEMS),vehicles=seed.vehicles;
const nodes=byId('scene-nodes'),paths=byId('scene-paths');
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const names=critical.map(r=>r.name);
const rowYs=[100,185,270,355,440],sourceYs=[100,208,316,424];
function addText(group,x,y,copy,cls='node-label',anchor='start'){group.append(S('text',{x,y,class:cls,'text-anchor':anchor},copy))}
function drawNode(x,y,w,h,name,sub,style=''){
  const g=S('g',{class:'network-node '+style});
  g.append(S('path',{d:'M '+x+' '+(y-h/2)+' h '+w+' v '+h+' h '+(-w)+' Z',class:'node-shape'}));
  addText(g,x+12,y-3,name,'node-label');
  addText(g,x+12,y+15,sub,'node-detail');
  nodes.append(g);
}
function addPath(x1,y1,x2,y2,quantity,commit=false){
  if(!quantity)return;
  const mid=(x1+x2)/2;
  const line=S('path',{d:'M '+x1+' '+y1+' C '+mid+' '+y1+', '+mid+' '+y2+', '+x2+' '+y2,fill:'none',class:commit?'scene-line committed':'scene-line','stroke-width':Math.min(7,1.2+Math.sqrt(quantity)*.85)});
  paths.append(line);
}
function draw(plan,state){
  const lines=plan.lines;
  nodes.replaceChildren();paths.replaceChildren();
  addText(nodes,20,30,'Inventory','column-label');
  addText(nodes,269,30,'Recipients','column-label');
  addText(nodes,560,30,'Vehicles','column-label');
  const groups=critical.map(r=>({name:r.name,ids:[r.id]}));
  groups.push({name:'Other requests',ids:seed.requests.filter(r=>r.urgency!==3).map(r=>r.id)});
  for(let g=0;g<groups.length;g++){
    const assigned=lines.filter(l=>groups[g].ids.includes(l.requestId));
    for(let i=0;i<itemKeys.length;i++){const qty=sum(assigned.filter(l=>l.item===itemKeys[i]));addPath(183,sourceYs[i],269,rowYs[g],qty,scene==='outage'&&g===0)}
    for(let v=0;v<vehicles.length;v++){const qty=sum(assigned.filter(l=>l.vehicleId===vehicles[v].id));addPath(471,rowYs[g],560,rowYs[v],qty,scene==='outage'&&g===0)}
  }
  for(let i=0;i<itemKeys.length;i++){
    const k=itemKeys[i],available=state.inventory[k],assigned=sum(lines.filter(l=>l.item===k));
    drawNode(20,sourceYs[i],163,48,ITEMS[k].label,(available-assigned)+' remaining / '+available);
  }
  for(let g=0;g<groups.length;g++){
    const ids=groups[g].ids,assigned=sum(lines.filter(l=>ids.includes(l.requestId))),demand=seed.requests.filter(r=>ids.includes(r.id)).reduce((n,r)=>n+Object.values(r.demand).reduce((a,b)=>a+b,0),0);
    drawNode(269,rowYs[g],202,48,g<4?names[g]:groups[g].name,assigned+' / '+demand+' assigned',scene==='outage'&&g===0?'locked':g<4?'critical':'');
  }
  for(let v=0;v<vehicles.length;v++){
    const item=state.vehicles[v],used=sum(lines.filter(l=>l.vehicleId===item.id),'cu');
    drawNode(560,rowYs[v],160,48,item.name,(!item.active?'Offline':used+' / '+item.capacity+' CU'),!item.active?'offline':'');
  }
  const m=plan.metrics;set('scene-summary',m.criticalAllocated+' of '+m.criticalRequested+' critical units assigned');
  set('scene-mode',scene==='outage'?(isOutage?'South Van offline':lockedQty+' units committed'):(mode==='priority'?'Urgency first':'First come first served'));
  if(!reducedMotion.matches && paths.animate){paths.getAnimations?.().forEach(a=>a.cancel());paths.animate([{opacity:.22},{opacity:1}],{duration:230,easing:'ease-out'})}
}
function render(){
  const useOutage=scene==='outage';
  const plan=useOutage?(isOutage?after:before):plans[mode];
  const state=useOutage?(isOutage?outage:locked):seed;
  set('scene-title',useOutage?'Reallocation after a vehicle outage':scene==='policy'?'Policy comparison':'Allocation network');
  draw(plan,state);
}
function changeMode(next){
  mode=next;scene='policy';const m=plans[mode].metrics;
  set('coverage-value',percent(m).toFixed(1)+'%');set('coverage-count',m.criticalAllocated+' of '+m.criticalRequested+' critical units');
  byId('choose-priority').setAttribute('aria-pressed',String(mode==='priority'));byId('choose-fifo').setAttribute('aria-pressed',String(mode==='fifo'));
  render();
}
function changeOutage(next){
  isOutage=next;scene='outage';const m=next?after.metrics:before.metrics;
  set('shock-result',m.criticalAllocated+' / '+m.criticalRequested);
  set('shock-status',next?(retained?lockedQty+' committed units retained. '+(before.metrics.criticalAllocated-m.criticalAllocated)+' fewer critical units assigned.':'Commitment check failed.'):'South Van available; '+lockedQty+' item units committed.');
  byId('shock-run').disabled=next;byId('shock-reset').disabled=!next;render();
}
byId('choose-priority').addEventListener('click',()=>changeMode('priority'));
byId('choose-fifo').addEventListener('click',()=>changeMode('fifo'));
byId('shock-run').addEventListener('click',()=>changeOutage(true));
byId('shock-reset').addEventListener('click',()=>changeOutage(false));
const chapters=[...document.querySelectorAll('[data-scene]')];
// Scroll selects the corresponding real planning state. No scroll lock or animation loop.
if('IntersectionObserver' in window){
  const observer=new IntersectionObserver(entries=>{
    const visible=entries.filter(x=>x.isIntersecting).sort((a,b)=>b.intersectionRatio-a.intersectionRatio)[0];
    if(visible && visible.target.dataset.scene!==scene){scene=visible.target.dataset.scene;render()}
  },{rootMargin:'-24% 0px -40% 0px',threshold:0});
  chapters.forEach(x=>observer.observe(x));
}
render();

// A small, scroll-coupled push into the depot illustration on desktop. It never
// interrupts native scrolling or obscures the copy, and is bypassed for reduced motion.
const opening=document.querySelector('.opening'),art=opening.querySelector('svg');
let heroFrame=0;
function paintHero(){
  heroFrame=0;
  if(reducedMotion.matches || innerWidth<=740){art.style.transform='';return}
  const rect=opening.getBoundingClientRect();
  const t=Math.max(0,Math.min(1,-rect.top/Math.max(1,rect.height)));
  art.style.transform='translateY('+(-20*t)+'px) scale('+(1+t*.045)+')';
}
function scheduleHero(){if(!heroFrame)heroFrame=requestAnimationFrame(paintHero)}
window.addEventListener('scroll',scheduleHero,{passive:true});
window.addEventListener('resize',scheduleHero,{passive:true});
reducedMotion.addEventListener?.('change',scheduleHero);
scheduleHero();
