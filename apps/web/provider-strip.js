import {$,node} from './ui.js';
import {isSubscription,presets} from './providers.js';
import {providerMark} from './oauth.js';
import {checkAPI} from './api-discovery.js';

const names=new Map(presets.map(p=>[p.id,p.label]));
names.set('codex','ChatGPT');
names.set('antigravity','Antigravity');
names.set('custom','Custom API');
const pending={state:'pending',message:'Checking…'};
const clock=at=>new Date(at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});

function quota(session) {
  const {checking,status,at,error}=session||{};
  if(checking)return pending;
  if(!status)return {state:'unknown',message:error||'Quota unavailable'};
  const windows=[];
  for(const group of [status,...(status.additional||[])]) {
    for(const w of [group.primary,group.secondary]) {
      if(!Number.isFinite(w?.usedPercent))continue;
      const mins=w.windowDurationMins;
      const label=w.description||(mins===10080?'Week':mins%60===0?mins/60+'h':mins?mins+'m':'Quota');
      const value=Math.max(0,Math.min(100,Math.round((100-w.usedPercent)*100)/100))+'%';
      const reset=w.resetsAt>0?' · Resets '+new Date(w.resetsAt*1000).toLocaleString():'';
      windows.push({compact:group===status||['antigravity','copilot'].includes(status.login)?label+' '+value:'',
        details:(group.name?group.name+' · ':'')+label+' · '+value+' left'+reset});
    }
  }
  const signed=['antigravity','chatgpt','copilot'].includes(status.login);
  const blocked=status.ordinaryUsageAllowed===false;
  const ready=status.ordinaryUsageAllowed===true||(status.login==='antigravity'&&!status.quotaUnavailable)||(status.login==='copilot'&&status.additional?.some(g=>g.primary?.usedPercent<100));
  const state=!signed||blocked?'error':ready?'ok':'unknown';
  const message=status.login==='copilot'?('GitHub · '+(status.username||'Signed in')+(ready?'':' · availability unknown')):!signed?'Sign in required':blocked?'Requests blocked':!ready?'Signed in · access unconfirmed':
    status.login==='antigravity'?'Quota received':'Requests permitted';
  return {state,message,at,windows};
}

function action(label,fn) {
  const button=node('button',label);
  button.onclick=fn;
  return button;
}

// Each CLI profile or distinct in-memory key has one indicator. Discard the
// grouping keys immediately. DOM handlers retain only non-secret metadata.
function accounts(route) {
  const seen=new Map();
  for(const a of route.profiles()) {
    if(['browser','local-hf'].includes(a.provider))continue;
    const id=JSON.stringify([a.provider,a.baseUrl,a.cliProfile||'',a.key||a.id]);
    const group=isSubscription(a.provider)?a.provider+'@'+(a.cliProfile||''):id;
    if(!seen.has(group))seen.set(group,{id:a.id,label:a.label,provider:a.provider,cliProfile:a.cliProfile,
      ids:[],models:[],hasKey:!!a.key,host:a.baseUrl?new URL(a.baseUrl).host:''});
    seen.get(group).models.push(a.model);
    seen.get(group).ids.push(a.id);
  }
  return [...seen.values()];
}

export function initProviderStrip(route) {
  const host=$('providerStrip');
  if(!host)return;
  const list=node('div',null,'providerList'), panel=node('section',null,'providerPanel');
  panel.hidden=true;
  panel.id='providerDetails';
  const add=action('＋',()=>{close();route.edit()});
  add.title='Connect a provider';
  add.setAttribute('aria-label',add.title);
  const expand=action('›',()=>{
    const expanded=host.classList.toggle('expanded');
    expand.setAttribute('aria-expanded',String(expanded));
    expand.textContent=expanded?'‹':'›';
  });
  expand.setAttribute('aria-label','Expand providers');
  expand.setAttribute('aria-expanded','false');
  host.append(expand,list,add,panel);
  let profiles=[],active,pinned=false;
  const health=new Map();
  const status=a=>isSubscription(a.provider)?quota(route.subscription?.(a)):health.get(a.id)||pending;
  function close() {
    pinned=false;
    active=null;
    panel.hidden=true;
    for(const chip of list.children)chip.setAttribute('aria-expanded','false');
  }
  function check(a) {
    if(isSubscription(a.provider))return route.subscription?.(a,true);
    const source=route.profiles().find(item=>item.id===a.id);
    if(!source)return;
    const ticket={...pending};
    health.set(a.id,ticket);
    checkAPI(source).then(result=>{
      if(health.get(a.id)!==ticket)return;
      health.set(a.id,{...result,at:Date.now()});
      draw();
    });
  }
  function show(chip) {
    active=chip.dataset.provider;
    for(const item of list.children)item.setAttribute('aria-expanded',String(item===chip));
    panel.replaceChildren(node('strong',names.get(active)));
    for(const a of profiles.filter(a=>a.provider===active)) {
      const s=status(a), row=node('div',null,'providerDetail');
      const edit=action(a.label,()=>{close();route.edit(a.id)});
      edit.title='Edit account';
      const retry=action('Retry',()=>{check(a);draw()});
      retry.disabled=s.state==='pending';
      const limits=action('Limits',()=>{close();window.dispatchEvent(new CustomEvent('mygent:edit-limit',{detail:JSON.stringify(['provider',a.provider])}))})
      row.append(edit,retry,limits,node('small',[a.host,...a.models].filter(Boolean).join(' · ')),
        node('small',s.message+(s.at?' · '+clock(s.at):'')));
      for(const w of s.windows||[])row.append(node('small',w.details));
      panel.append(row);
    }
    panel.hidden=false;
    panel.style.left=Math.max(0,Math.min(chip.getBoundingClientRect().left-host.getBoundingClientRect().left,
      host.clientWidth-panel.offsetWidth))+'px';
  }
  function draw() {
    const groups=new Map();
    for(const a of profiles) {
      if(!groups.has(a.provider))groups.set(a.provider,[]);
      groups.get(a.provider).push(a);
    }
    host.hidden=!profiles.length&&!$('limitsLink');
    if(!groups.has(active))close();
    for(const item of [...list.children])if(!groups.has(item.dataset.provider))item.remove();
    for(const [provider,items] of groups) {
      let chip=[...list.children].find(el=>el.dataset.provider===provider);
      if(!chip) {
        chip=action('',()=>{
          if(pinned&&active===provider)return close();
          pinned=true;
          show(chip);
        });
        chip.className='providerChip';
        chip.dataset.provider=provider;
        chip.setAttribute('aria-controls',panel.id);
        chip.setAttribute('aria-expanded','false');
        chip.onpointerenter=e=>{if(!pinned&&e.pointerType==='mouse')show(chip)};
        list.append(chip);
      }
      const label=names.get(provider)||provider;
      chip.replaceChildren(providerMark(provider),node('span',label,'providerLabel'));
      const info=[label];
      for(const a of items) {
        const s=status(a), dot=node('i',null,'providerDot');
        dot.dataset.state=s.state;
        const text=s.windows?.map(w=>w.compact).filter(Boolean).join(' · ');
        const indicator=node('span',null,'providerIndicator');
        indicator.append(dot);
        if(text)indicator.append(text+' left');
        chip.append(indicator);
        info.push([a.label,s.message,text&&text+' left'].filter(Boolean).join(' · '));
      }
      chip.setAttribute('aria-label',info.join(' · '));
      if(active===provider)show(chip);
    }
  }
  function sync() {
    const previous=profiles;
    profiles=accounts(route);
    for(const id of health.keys())if(!profiles.some(a=>a.id===id))health.delete(id);
    for(const a of profiles)if(!previous.some(b=>b.id===a.id&&b.hasKey===a.hasKey))check(a);
    draw();
  }
  route.healthChanged=draw;
  route.httpStatus=(id,code)=>{
    const a=profiles.find(a=>a.ids.includes(id));
    if(!a)return;
    health.set(a.id,{state:code<400?'ok':'error',message:'Last request · HTTP '+code,at:Date.now()});
    draw();
  };
  host.onpointerleave=e=>{if(e.pointerType==='mouse'&&!pinned)close()};
  document.addEventListener('pointerdown',e=>{if(!host.contains(e.target))close()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
  host.addEventListener('focusout',e=>{if(e.relatedTarget&&!host.contains(e.relatedTarget))close()});
  window.addEventListener('mygent:accounts-changed',sync);
  window.addEventListener('mygent:signed-in',e=>{
    const {provider,profile=''}=typeof e.detail==='string'?{provider:e.detail}:e.detail;
    for(const a of profiles)if(a.provider===provider&&(a.cliProfile||'')===profile)check(a);
  });
  window.addEventListener('online',()=>{profiles.forEach(check);draw()});
  setInterval(()=>{
    if(document.hidden)return;
    for(const a of profiles)if(isSubscription(a.provider))check(a);
  },300000);
  sync();
}
