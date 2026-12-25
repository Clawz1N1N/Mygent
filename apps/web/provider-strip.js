import {refreshBalance,balanceFor} from './balance.js'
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
  for(const a of (route.allProfiles||route.profiles)()) {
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

const tr=(en,uk)=>document.documentElement.lang==='uk'?uk:en
const money=n=>n.toLocaleString(undefined,{maximumFractionDigits:6})
function price(v){
  return (v.amounts||[v]).map(r=>money(r.remaining)+' '+r.currency).join(' / ')
}
export function usageDetails(ids,chats) {
  const used=[], members=new Set(ids)
  let input=0,output=0,cache=0,unknown=false,estimated=false,elapsed=0,generated=0,count=0
  for(const chat of chats){
    const before=count
    for(const message of chat.messages||[])for(const record of Array.isArray(message.usage)?message.usage:[]){
      if(!members.has(record?.accountId))continue
      count++
      if(Number.isFinite(record.input))input+=record.input
      if(Number.isFinite(record.output))output+=record.output
      if(Number.isFinite(record.cached))cache+=record.cached
      else unknown=true
      if(record.estimated?.length)estimated=true
      if(Number.isFinite(record.elapsed)&&record.elapsed>0&&Number.isFinite(record.output)){
        generated+=record.output
        elapsed+=record.elapsed
      }
    }
    if(count>before)used.push(chat)
  }
  return {input,output,cache,unknown,estimated,count,used,speed:elapsed?generated*1000/elapsed:null}
}
export function initProviderStrip(route,{chats=()=>[],current=()=>null}={}) {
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
  const cooldowns=new Map()
  const status=a=>{
    const base=isSubscription(a.provider)?quota(route.subscription?.(a)):health.get(a.id)||pending
    const waits=a.ids.map(id=>cooldowns.get(id)).filter(v=>v&&v.until>Date.now())
    if(!waits.length)return base
    const state=waits.every(v=>v.kind==='quota')?'quota':'error'
    const message=waits.map(v=>v.model+' · '+(v.kind==='payment'?tr('Top up required','Поповніть баланс'):
      (v.kind==='quota'?tr('Limit','Ліміт'):tr('Retry','Повтор'))+' · '+clock(v.until))).join(' / ')
    return {...base,message,state:waits.length===a.ids.length?state:'partial'}
  }
  window.addEventListener('mygent:cooldown',e=>{
    const v=e.detail
    if(!v)cooldowns.clear()
    else if(v.until>Date.now())cooldowns.set(v.id,v)
    else cooldowns.delete(v.id)
    draw()
  })
  function close() {
    pinned=false;
    active=null;
    panel.hidden=true;
    for(const chip of list.children)chip.setAttribute('aria-expanded','false');
  }
  const sourceFor=a=>(route.allProfiles||route.profiles)().find(item=>item.id===a.id)
  const billing=a=>balanceFor(sourceFor(a))
  function check(a,force=false) {
    if(isSubscription(a.provider))return route.subscription?.(a,true);
    const source=sourceFor(a);
    if(!source)return;
    refreshBalance(source,force===true,a.ids).then(value=>{if(value)draw()})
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
      const retry=action('Retry',()=>{check(a,true);draw()});
      retry.disabled=s.state==='pending';
      const limits=action('Limits',()=>{close();window.dispatchEvent(new CustomEvent('mygent:edit-limit',{detail:JSON.stringify(['provider',a.provider])}))})
      row.append(edit,retry,limits,node('small',[a.host,...a.models].filter(Boolean).join(' · ')),
        node('small',s.message+(s.at?' · '+clock(s.at):'')));
      for(const w of s.windows||[])row.append(node('small',w.details));
      const value=billing(a)
      if(value){
        row.append(node('small',tr('Balance','Баланс')+' · '+price(value)+' · '+clock(value.at)))
        if(value.spent!=null)row.append(node('small',tr('Provider usage across account','Витрати всього акаунта')+' · '+money(value.spent)+' '+value.currency))
      }else if(['deepseek','openrouter'].includes(a.provider))row.append(node('small',tr('Balance unavailable','Баланс недоступний')))
      const disabled=a.ids.some(id=>route.excluded?.(id))
      const toggle=action(disabled?tr('Enable in this chat','Увімкнути в чаті'):tr('Disable in this chat','Вимкнути в чаті'),()=>route.toggleChat(a.ids))
      toggle.dataset.chatAccount=a.id
      toggle.setAttribute('aria-pressed',String(!disabled))
      toggle.title=tr('Applies to new turns','Діє з наступного запиту')
      if(route.setPriority){
        for(const [i,id] of a.ids.entries()){
          const priority=route.priority(id)
          const controls=node('div',null,'row')
          const less=action('−',()=>route.setPriority(id,priority-1))
          less.disabled=priority===0
          const more=action('+',()=>route.setPriority(id,priority+1))
          const title=a.models[i]+' · '+tr('Backup priority','Пріоритет резерву')+' '+priority
          less.setAttribute('aria-label',title+' −')
          more.setAttribute('aria-label',title+' +')
          controls.append(node('small',title),less,more)
          row.append(controls)
        }
        row.append(node('small',tr('Higher goes first among approved backups on the next turn.','Вищий пріоритет діє серед дозволених резервів з наступного запиту.')))
      }
      const stats=usageDetails(a.ids,chats())
      const all=node('details'), summary=node('summary',tr('Chats used','Використано в чатах')+' · '+stats.used.length)
      all.append(summary)
      for(const c of stats.used)all.append(node('div',(c===current()?'● ':'')+c.title))
      row.append(toggle,node('small',tr('Requests','Запити')+' '+stats.count+' · '+(stats.estimated?'≈ ':'')+
        tr('Input','Вхід')+' '+stats.input+' · '+tr('Output','Вихід')+' '+stats.output+' · '+tr('Cache','Кеш')+' '+
        (stats.unknown?(stats.cache?'≥'+stats.cache:'—'):stats.cache)),
        node('small',tr('Average incl. latency','Середня з урахуванням затримки')+' · '+
        (stats.speed==null?'—':stats.speed.toFixed(1)+' '+tr('tokens/s','токенів/с'))),all)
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
        indicator.dataset.state=s.state;
        if(a.ids.some(id=>route.excluded?.(id))){
          indicator.classList.add('excluded')
          indicator.append(tr('Off','Вимк.'))
          info.push(tr('Disabled in this chat','Вимкнено в чаті'))
        }
        const balance=billing(a)
        if(balance)indicator.append(price(balance))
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
    for(const a of profiles)if(!previous.some(b=>b.id===a.id&&b.hasKey===a.hasKey&&b.ids.join()===a.ids.join()))check(a);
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
    for(const a of profiles){
      if(isSubscription(a.provider))check(a)

    }
  },300000);
  const credits=()=>Promise.all(profiles.filter(a=>a.hasKey&&['openrouter','deepseek'].includes(a.provider))
    .map(a=>refreshBalance(sourceFor(a),false,a.ids))).then(rows=>{if(rows.length)draw()})
  setInterval(()=>{if(!document.hidden)credits()},60000)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)credits()})
  sync();
}
