import {forgetBalance} from './balance.js'
import {$, node, button} from "./ui.js";
import {uid} from "./store.js";
import {presets, reasoningOptions, isSubscription} from "./providers.js";
import {modelLimits} from "./model-limits.js";
import {subscriptionCatalog, fetchModels, attachDiscovery, populateCapabilities, readCapabilities} from "./api-discovery.js";
import {canSubscribe,officialPage,disconnectDesktop} from './subscription-link.js'
import {initOAuth} from "./oauth.js";
import {t} from "./lang.js";
import {registerKeyShare} from "./key-share.js";
import {mountModelAlerts} from "./model-alerts.js";

const local = ["browser", "local-hf"];
const tabFor = a => local.includes(a.provider) ? "local" : isSubscription(a.provider) || a.oauth ? "oauth" : "api";

function defaultAccount(preset) {
  const model=preset.id==="browser"||isSubscription(preset.id)?preset.model:"";
  return {...preset, model, provider:preset.id,id:uid(),enabled:true,fallback:false};
}
export function initAccounts(saved, persist) {
  const secrets = new Map();
  const typedKeys = new Set(), receivedKeys = new Set();
  let enteredInApi = false;
  const forgetLabel=node("label",null,"row"), forget=node("input");
  forget.type="checkbox";
  forgetLabel.append(forget,"Forget this API key when saving");
  $("keyLabel").after(forgetLabel);
  const accounts = saved?.accounts ?? [];
  const selectionChanged=mountModelAlerts(()=>accounts.filter(a=>a.enabled));
  // Only retire the exact unchanged v0.2 pair. Keep edited and additional accounts.
  if(accounts.length===2&&accounts.every((a,i)=>a.enabled&&!a.fallback&&
    a.provider===["browser","ollama"][i]&&a.label===["Модель браузера","Ollama"][i]&&
    a.baseUrl===["","http://127.0.0.1:11434/v1"][i]&&a.model===["LanguageModel","llama3.2"][i]&&
    Object.keys(a).length===7))accounts.length=0;
  let selected = saved?.selected ?? accounts[0]?.id;
  let editing, tab="api";
  const currentProfile=target=>accounts.find(a=>a.id===target.id&&tabFor(a)==="api"&&
    ["provider","baseUrl","model","label","enabled"].every(k=>a[k]===target[k]));
  registerKeyShare({
    list:()=>accounts.filter(a=>tabFor(a)==="api").map(({id,label,provider,model,baseUrl,enabled})=>({
      id,label,provider,model,baseUrl,enabled,typed:typedKeys.has(id),hasKey:secrets.has(id)
    })),
    send:(source,deliver)=>{
      if(!currentProfile(source)||!typedKeys.has(source.id)||!secrets.has(source.id))throw Error();
      return deliver(secrets.get(source.id));
    },
    accept:(target,key)=>{
      const a=currentProfile(target);
      if(!a||a.enabled!==false||secrets.has(a.id)!==target.hasKey||$("edit").open)return false;
      forgetBalance(a.id);secrets.set(a.id,key);
      typedKeys.delete(a.id);
      receivedKeys.add(a.id);
      draw();
      window.dispatchEvent(new Event("mygent:accounts-changed"));
      return true;
    }
  });
  $("secret").addEventListener("input",()=>{
    enteredInApi=tab==="api"&&!editing?.oauth&&!!$("secret").value.trim();
  });
  const tabs=[...document.querySelectorAll("#settings [data-tab]")];
  const pages=[...document.querySelectorAll("#settings [data-page]")];
  function page(name) {
    for(const el of pages) el.classList.toggle("active",el.dataset.page===name);
    for(const el of document.querySelectorAll("#settings [data-screen]")) el.hidden=el.dataset.screen!==name;
  }
  $("models").onclick=()=>{
    page("models");
    $("settings").showModal();
  };
  for(const el of pages) el.onclick=()=>page(el.dataset.page);
  for(const [i,el] of tabs.entries()) {
    el.onclick=()=>{tab=el.dataset.tab;draw();if(tab==="local")showInstalled()};
    el.onkeydown=e=>{
      if(!["ArrowLeft","ArrowRight"].includes(e.key))return;
      e.preventDefault();
      const next=tabs[(i+(e.key==="ArrowLeft"?-1:1)+tabs.length)%tabs.length];
      next.click();
      next.focus();
    };
  }
  let currentChat=()=>null, draft={}
  const target=()=>currentChat()||draft
  const exclusion=a=>isSubscription(a.provider)?'profile:'+a.provider+':'+(a.cliProfile||''):'model:'+a.id
  const blocked=()=>{
    const ids=target().excludedAccounts
    return new Set(Array.isArray(ids)?ids:[])
  }
  // Persist only local references. Include siblings added with the same in-memory key.
  function excluded(){
    const ids=blocked(),keys=new Set()
    for(const a of accounts)if(ids.has(exclusion(a))&&secrets.get(a.id))keys.add(JSON.stringify([a.provider,a.baseUrl,secrets.get(a.id)]))
    if(keys.size)for(const a of accounts)if(secrets.get(a.id)&&keys.has(JSON.stringify([a.provider,a.baseUrl,secrets.get(a.id)])))ids.add(exclusion(a))
    return ids
  }
  const available=()=>{
    const skip=excluded()
    return accounts.filter(a=>a.enabled&&!skip.has(exclusion(a)))
  }
  const chosen=()=>available().find(a=>a.id===selected)
  route.chatScope=get=>{currentChat=get}
  route.refreshChat=()=>{
    draw()
    window.dispatchEvent(new Event("mygent:accounts-changed"))
  }
  route.priority=id=>{
    const p=target().routePriorities?.[id]
    return Number.isSafeInteger(p)&&p>=0?p:0
  }
  route.setPriority=(id,priority)=>{
    if(!Number.isSafeInteger(priority)||priority<0||!accounts.some(a=>a.id===id))return
    const chat=target()
    chat.routePriorities={...chat.routePriorities,[id]:priority}
    if(chat.id)persist(chat)
    route.refreshChat()
  }
  route.adoptChat=chat=>{
    if(draft.routePriorities)chat.routePriorities=draft.routePriorities
    if(draft.excludedAccounts?.length)chat.excludedAccounts=draft.excludedAccounts
    draft={}
  }
  route.excluded=id=>{
    const a=accounts.find(a=>a.id===id)
    return !!a&&excluded().has(exclusion(a))
  }
  route.toggleChat=ids=>{
    const group=accounts.filter(a=>ids.includes(a.id))
    const skip=excluded(),remove=group.some(a=>skip.has(exclusion(a)))
    for(const a of group)if(remove)skip.delete(exclusion(a));else skip.add(exclusion(a))
    const chat=target()
    chat.excludedAccounts=[...skip]
    if(chat.id)persist(chat)
    route.refreshChat()
  }
  function route() {
    const first = chosen();
    if (!first) return [];
    return [first,...available().filter(a=>a!==first && a.fallback).sort((a,b)=>route.priority(b.id)-route.priority(a.id))]
      .map(a=>({...a,key:secrets.get(a.id)||""}));
  }

  const members=(provider,profile)=>accounts.filter(a=>a.provider===provider&&(a.cliProfile||"")===profile);
  const legacy=a=>isSubscription(a.provider)&&a.model===presets.find(p=>p.id===a.provider)?.model;
  const titleFor=a=>legacy(a)?"Automatic":a.modelLabel||a.model;
  const localized=(en,uk)=>document.documentElement.lang==="uk"?uk:en;
  function profileTitle(provider,profile,label) {
    const name=presets.find(p=>p.id===provider)?.label;
    if(label&&label!==name&&!/^(ChatGPT · Codex CLI|Google Antigravity CLI)( · .*)?$/.test(label))return label;
    const kind=profile?localized("Private account","Особистий акаунт"):localized("Device account","Акаунт пристрою");
    return name+" · "+kind+(profile&&profile!=="Mygent"?" "+profile.slice(0,9):"");
  }
  for(const a of accounts)if(isSubscription(a.provider))a.label=profileTitle(a.provider,a.cliProfile,a.label);
  function applyCapabilities(item,row,previous) {
    item.model=row.model;
    if(row.variants)item.variants=row.variants;
    else delete item.variants;
    item.reasoningLevels=row.reasoningLevels||[];
    const previousLevel=Object.keys(row.variants||{}).find(level=>row.variants[level]===previous);
    if(!item.reasoningLevels.includes(item.reasoning))
      item.reasoning=previousLevel||(row.variants?Object.keys(row.variants)[0]:"auto");
  }
  // Preserve the selected variant's ID, limits and historical usage when
  // migrating earlier catalogs. Other IDs remain available for old records.
  for(const profile of new Set(accounts.filter(a=>a.provider==="antigravity").map(a=>a.cliProfile||""))){
    const active=members("antigravity",profile).filter(a=>!a.retired);
    for(const row of subscriptionCatalog("antigravity",{models:active.map(a=>a.model)})){
      if(!row.variants)continue;
      const siblings=active.filter(a=>Object.values(row.variants).includes(a.model));
      const chosen=siblings.find(a=>a.id===selected)||siblings.find(a=>a.enabled)||siblings[0];
      applyCapabilities(chosen,row,chosen.model);
      for(const a of siblings)if(a!==chosen){a.wasEnabled=a.enabled;a.retired=true;a.enabled=false}
    }
  }
  const identity=(provider,profile,info)=>{
    const label=(info?.displayName||info?.username||"").trim().slice(0,254);
    if(!label)return;
    let changed=false;
    for(const a of members(provider,profile))if(label!==a.label){a.label=label;changed=true}
    if(changed)update();
  };
  const loading=new Map(),expanded=new Set();
  async function loadCatalog(provider,cliProfile="",activate=true,login){
    const key=provider+"@"+cliProfile;
    if(loading.has(key))return loading.get(key);
    const request=(async()=>{
      const rows=await fetchModels({provider,cliProfile},AbortSignal.timeout(45000));
      if(!rows.length)throw Error("This account returned no models.");
      const existing=members(provider,cliProfile);
      const old=existing.find(legacy);
      const label=profileTitle(provider,cliProfile,rows[0].displayName||login?.displayName||login?.username||existing.find(a=>!legacy(a))?.label);
      const available=new Set(rows.map(r=>r.model));
      let first;
      for(const row of rows){
        const {model}=row;
        let a=existing.find(a=>a.model===model);
        if(!a){
          if(old&&legacy(old)){a=old;a.model=model;delete a.modelLabel}
          else{a={...create(provider),model,cliProfile};accounts.push(a)}
        }
        a.label=label;
        applyCapabilities(a,row,a.model);
        if(a.retired){a.enabled=a.wasEnabled;delete a.retired;delete a.wasEnabled}
        if(a.enabled)first??=a;
      }
      // Retain IDs for accounting without dispatching to removed models.
      for(const a of existing)if(!available.has(a.model)&&!a.retired){
        a.wasEnabled=a.enabled;a.retired=true;a.enabled=false;
      }
      if(activate&&first){selected=first.id;expanded.add(key)}
      update();
      return rows.length;
    })().finally(()=>loading.delete(key));
    loading.set(key,request);
    return request;
  }
  function appendEffort(row,item){
    if(!item.reasoningLevels?.length)return;
    const name=localized("Reasoning","Міркування");
    const label=node("label",name,"modelEffort"),control=node("select");
    control.setAttribute("aria-label",item.model+" "+name);
    for(const level of reasoningOptions(item))
      control.add(new Option(level==="auto"?t("auto"):level,level,false,level===(item.reasoning||"auto")));
    control.onchange=()=>{item.reasoning=control.value;update()};
    label.append(control);
    row.append(label);
  }
  function subscriptionGroup(box,group,key,a){
    const provider=a.provider,profile=a.cliProfile||"";
    const heading=node("div",null,"row");
    const title=node("strong",a.label);
    title.title=a.label;
    const refresh=node("button",localized("Fetch models","Оновити моделі"));
    const feedback=node("small","");
    feedback.setAttribute("role","status");
    refresh.onclick=async()=>{
      refresh.disabled=true;
      feedback.textContent="Fetching models…";
      try{expanded.add(key);await loadCatalog(provider,profile,false)}
      catch(error){feedback.textContent=error.message;refresh.disabled=false}
    };
    const remove=node("button",localized("Disconnect","Від’єднати"));
    remove.onclick=()=>{
      if(!confirm("Remove this account and its models from Mygent? The provider login will remain on this device."))return;
      if(officialPage())disconnectDesktop(provider,profile)
      for(const item of members(provider,profile))accounts.splice(accounts.indexOf(item),1);
      update();
    };
    heading.append(title)
    if(officialPage()&&['codex','antigravity'].includes(provider)&&!canSubscribe(provider,profile)){
      const reconnect=node('button',localized('Reconnect','Під’єднати'))
      reconnect.onclick=()=>window.dispatchEvent(new CustomEvent('mygent:reconnect',{detail:{provider,profile}}))
      heading.append(reconnect)
    }
    heading.append(refresh,remove);
    const all=members(provider,profile).filter(item=>!item.retired);
    const details=node("details",null,"subscriptionCatalog");
    details.open=expanded.has(key);
    details.ontoggle=()=>{if(details.isConnected)details.open?expanded.add(key):expanded.delete(key)};
    const active=all.find(a=>a.id===selected);
    const count=all.filter(a=>!legacy(a)).length;
    details.append(node("summary",localized(count+(count===1?" model":" models"),"Моделей · "+count)+(active?" · "+titleFor(active):"")));
    for(const item of all){
      if(legacy(item))continue;
      const row=node("div",null,"subscriptionModel");
      const use=node("button",item.model);
      use.title="Use "+item.model;
      use.setAttribute("aria-pressed",String(item===active));
      use.onclick=()=>{item.enabled=true;selected=item.id;update()};
      row.append(use);
      for(const [prop,name] of [["enabled",localized("Enabled","Активна")],["fallback",localized("Backup","Резервна")]]){
        const control=node("label"),input=node("input");
        input.type="checkbox";input.checked=item[prop];
        input.setAttribute("aria-label",item.model+" "+name);
        input.onchange=()=>{item[prop]=input.checked;update()};
        control.append(input,name);row.append(control);
      }
      appendEffort(row,item);
      row.append(modelLimits(item));
      details.append(row);
    }
    group.append(heading,feedback,details);box.append(group);
  }
  function draw() {
    if (!accounts.some(a=>a.id===selected&&a.enabled)) selected=accounts.find(a=>a.enabled)?.id;
    selectionChanged(chosen());
    const picker=$("model");
    picker.replaceChildren();
    for(const a of available()) {
      const label=a.provider==="browser"?a.label:isSubscription(a.provider)?titleFor(a)+" · "+a.label:a.label+" · "+titleFor(a);
      picker.add(new Option(label,a.id,false,a.id===selected));
    }
    if (!chosen()) picker.add(new Option(t("noModels"),"",false,true));
    picker.add(new Option("＋ "+t("add"),"settings"));
    $("choice").textContent=chosen()&&isSubscription(chosen().provider)?titleFor(chosen()):picker.selectedOptions[0].text;
    const targets=route().map(a=>a.provider==="codex"?"ChatGPT (Codex CLI)":a.provider==="antigravity"?"Google Antigravity CLI":a.provider==="copilot"?"GitHub Copilot":a.baseUrl?new URL(a.baseUrl).host:"on device");
    $("destination").textContent=targets.length?"Destination → "+targets.join(" → "):"Add or enable a model";
    $("destination").classList.toggle("remote",targets.length>1 || !!chosen()?.baseUrl);
    $("picker").title=$("destination").textContent;

    for(const el of tabs) {
      const active=el.dataset.tab===tab;
      el.setAttribute("aria-selected",String(active));
      el.tabIndex=active?0:-1;
    }
    $("localOptions").hidden=tab!=="local";
    $("oauthOptions").hidden=tab!=="oauth";
    $("add").hidden=tab!=="api";
    $("addRuntime").hidden=tab!=="api";
    const effort=$("effort"), current=chosen();
    effort.hidden=!current||(isSubscription(current.provider)&&!current.reasoningLevels?.length)||["browser","local-hf"].includes(current.provider);
    effort.replaceChildren();
    if (!effort.hidden) for(const level of reasoningOptions(current)) {
      effort.add(new Option(level==="auto"?t("auto"):level,level,false,level===(current.reasoning||"auto")));
    }
    const host=$("oauthOptions");
    $("accounts").replaceChildren(...(tab==="oauth"?[host]:[]));
    if(tab!=="oauth")$("accounts").before(host);
    for(const box of host.querySelectorAll(".linkedAccounts"))box.replaceChildren();
    const groups=new Map();
    accounts.forEach((a,i)=>{
      if(tabFor(a)!==tab)return;
      const row=node("div",null,"row");
      const open=node("button");
      const status=[(i+1)+" · "+(a.modelLabel||a.model)];
      if (!a.enabled) status.push("disabled");
      if (a.fallback) status.push("backup");
      if (secrets.has(a.id)) status.push("key in memory");
      open.append(node("strong",a.label),node("small",status.join(" · ")));
      open.onclick=()=>editor(a);
      row.append(open);
      for(const offset of [-1,1]) {
        const move=button(offset<0?"up":"down",offset<0?"Move up":"Move down",()=>{
          accounts.splice(i+offset,0,accounts.splice(i,1)[0]);
          update();
        });
        move.disabled=!accounts[i+offset];
        row.append(move);
      }
      if(!isSubscription(a.provider)&&tab!=="local"){
        row.classList.add("apiModel");
        appendEffort(row,a);
        row.append(modelLimits(a));
      }
      const box=tab==="oauth"&&[...host.querySelectorAll("[data-oauth-provider]")].find(c=>c.dataset.oauthProvider===a.provider)?.querySelector(".linkedAccounts");
      if(!box){$("accounts").append(row);return}
      const key=a.provider+"@"+(a.cliProfile||"");
      if(isSubscription(a.provider)){
        if(!groups.has(key)){
          const group=node("section",null,"linkedProfile");
          groups.set(key,group);
          subscriptionGroup(box,group,key,a);
        }
        return;
      }
      if(!groups.has(key)){
        const group=node("section",null,"linkedProfile"), heading=node("div",null,"row");
        heading.append(node("b",a.cliProfile||a.label));
        const add=node("button","＋ Model");
        add.type="button";
        add.onclick=()=>{
          if(a.oauth&&!secrets.has(a.id))return alert("Sign in again before adding another model.");
          const next={...create(a.provider),label:a.label,cliProfile:a.cliProfile||"",oauth:!!a.oauth};
          if(a.oauth)secrets.set(next.id,secrets.get(a.id));
          editor(next);
        };
        heading.append(add);
        group.append(heading);
        groups.set(key,group);
        box.append(group);
      }
      groups.get(key).append(row);
    });
  }
  function update() {
    draw();
    persist({id:"accounts",accounts,selected});
    window.dispatchEvent(new Event("mygent:accounts-changed"));
  }

  async function installed() {
    const {localModels}=await import("./engine.js");
    return localModels();
  }
  async function showInstalled() {
    const target=$("installedModels");
    const models=await installed().catch(()=>[]);
    target.replaceChildren();
    for(const model of models) {
      if(accounts.some(a=>a.provider==="local-hf"&&a.model===model.id))continue;
      const add=node("button","＋ "+model.label);
      add.onclick=()=>window.dispatchEvent(new CustomEvent("mygent:model-installed",{detail:{model:model.id}}));
      target.append(add);
    }
  }
  window.addEventListener("mygent:model-installed",async event=>{
    const model=event.detail?.model;
    const list=await installed().catch(()=>[]);
    const local=list.find(item=>item.id===model);
    if(!local)return;
    let a=accounts.find(a=>a.provider==="local-hf"&&a.model===model);
    if(!a) {
      a=defaultAccount(presets.find(p=>p.id==="local-hf"));
      a.model=model;
      accounts.push(a);
    }
    a.enabled=true;
    a.modelLabel=local.label;
    selected=a.id;
    update();
    if(tab==="local")showInstalled();
  });
  window.addEventListener("mygent-models",async()=>{
    if(!accounts.some(a=>a.provider==="local-hf")) return;
    const list=await installed().catch(()=>null);
    if(!list) return;
    for(const a of accounts) {
      if(a.provider==="local-hf"&&!list.some(m=>m.id===a.model)) a.enabled=false;
    }
    update();
    if(tab==="local")showInstalled();
  });

  $("model").onchange=()=>{
    if ($("model").value==="settings") {
      page("models");
      $("settings").showModal();
      draw();
    } else {
      selected=$("model").value;
      update();
    }
  };
  const create=provider=>defaultAccount(presets.find(p=>p.id===provider));
  $("effort").onchange=()=>{
    const a=chosen();
    if(a) {a.reasoning=$("effort").value;update()}
  };
  $("addRuntime").title="Connect a local Ollama API";
  $("add").after($("addRuntime"));
  $("add").onclick=()=>editor(create("openai"));
  $("addRuntime").onclick=()=>editor(create("ollama"));
  $("addBrowser").onclick=()=>editor(create("browser"));
  presets.forEach(p=>{
    const option=new Option(p.label,p.id);
    if(p.id==="anthropic"||isSubscription(p.id))option.hidden=true;
    $("provider").add(option);
  });
  let revision=0;
  function populate(a) {
    const current=++revision, local=a.provider==="local-hf";
    $("provider").value=a.provider;
    $("nickname").value=a.label;
    $("cliLabel").hidden=a.provider!=="codex";
    $("cliProfile").value=a.cliProfile||"";
    $("modelName").value=a.model;
    $("modelName").readOnly=local||a.provider==="browser";
    $("modelName").parentElement.hidden=local;
    $("localModelLabel").hidden=!local;
    const picker=$("localModel");
    picker.disabled=!local;
    if(local) {
      picker.replaceChildren(new Option("Loading…",""));
      installed().catch(()=>[]).then(list=>{
        if(current!==revision)return;
        picker.replaceChildren();
        if(!list.length) picker.add(new Option("Install a model from the catalog first",""));
        for(const m of list)picker.add(new Option(m.label,m.id,false,m.id===a.model));
      });
    }
    $("base").value=a.baseUrl;
    $("base").readOnly=a.provider!=="custom";
    $("baseLabel").hidden=$("keyLabel").hidden=$("modelName").readOnly||isSubscription(a.provider);
    $("modelName").title=isSubscription(a.provider)?"Use default or enter a model ID from your provider. Custom IDs require the local subscription host.":"";
    $("secret").value="";
    $("secret").placeholder="";
    forgetLabel.hidden=true;
    forget.checked=false;
    enteredInApi=false;
    $("fallback").checked=a.fallback;
    $("enabled").checked=a.enabled;
    populateCapabilities(a);
  }
  function editor(a) {
    editing=a;
    populate(a);
    $("provider").disabled=a.oauth===true||isSubscription(a.provider);
    $("cliProfile").readOnly=isSubscription(a.provider);
    if(a.oauth) $("keyLabel").hidden=true;
    else if((receivedKeys.has(a.id)||typedKeys.has(a.id))&&secrets.has(a.id)){
      $("secret").placeholder="Key in memory · re-enter to discover models or replace";
      forgetLabel.hidden=false;
    }else $("secret").value=secrets.get(a.id)||"";
    populateCapabilities(a);
    $("remove").hidden=!accounts.includes(a);
    $("edit").showModal();
  }
  $("edit").onclose=()=>{ $("secret").value=""; if(editing?.oauth&&!accounts.includes(editing))secrets.delete(editing.id); };
  const oauthKey=provider=>editing?.oauth&&provider===editing.provider?secrets.get(editing.id):undefined;
  attachDiscovery({oauthKey,addModels:async models=>{
    const added=[];
    for (const {key,...model} of models) {
      const a={...model,id:uid(),oauth:editing.oauth===true && model.provider===editing.provider};
      if(key)secrets.set(a.id,key);
      if(key&&enteredInApi&&tabFor(a)==="api")typedKeys.add(a.id);
      added.push(a);
    }
    accounts.push(...added);
    const first=added.find(a=>a.enabled&&!a.fallback);
    if(first) selected=first.id;
    tab=tabFor(added[0]);
    update();
  }});
  $("provider").onchange=()=>populate(defaultAccount(presets.find(p=>p.id===$("provider").value)));
  $("base").oninput=()=>{$("secret").value="";enteredInApi=false};
  $("remove").onclick=()=>{
    if(!confirm("Remove this account?")) return;
    forgetBalance(editing.id);secrets.delete(editing.id);
    typedKeys.delete(editing.id);
    receivedKeys.delete(editing.id);
    accounts.splice(accounts.indexOf(editing),1);
    $("edit").close();
    update();
  };
  $("account").onsubmit=e=>{
    e.preventDefault();
    const provider=$("provider").value;
    const baseUrl=$("base").value.trim();
    if(provider==="custom") {
      try {
        const url=new URL(baseUrl);
        if(url.username||url.password||url.search||url.hash||
          !(url.protocol==="https:" || (url.protocol==="http:" && ["localhost","127.0.0.1"].includes(url.hostname)))) throw Error();
      } catch {
        return alert("Use HTTPS or local HTTP without credentials, a query or a fragment.");
      }
    }
    const label=$("nickname").value.trim(), model=provider==="local-hf"?$("localModel").value:$("modelName").value.trim();
    if (!label || !model) return alert("Enter a name and model ID.");
    if(isSubscription(provider)&&model!==presets.find(p=>p.id===provider).model&&!/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,119}$/.test(model))return alert("Enter the exact subscription model ID.");
    const cliProfile=provider==="codex"?$("cliProfile").value.trim():"";
    if(cliProfile&&!/^[a-zA-Z0-9_-]{1,40}$/.test(cliProfile))return alert("Use letters, digits, hyphens or underscores for the profile ID.");
    const keepKey=!forgetLabel.hidden&&!forget.checked&&!$("secret").value.trim()&&
      editing.provider===provider&&editing.baseUrl===baseUrl&&
      (typedKeys.has(editing.id)||(receivedKeys.has(editing.id)&&editing.model===model&&editing.label===label));
    const key=keepKey?secrets.get(editing.id):oauthKey(provider)||($("keyLabel").hidden||forget.checked?"":$("secret").value.trim());
    if(editing.provider!==provider||editing.baseUrl!==baseUrl||(editing.cliProfile||"")!==cliProfile||
      (secrets.has(editing.id)&&secrets.get(editing.id)!==key)) {
      forgetBalance(editing.id);secrets.delete(editing.id);
      typedKeys.delete(editing.id);
      receivedKeys.delete(editing.id);
      const nextId=uid();
      if(selected===editing.id)selected=nextId;
      editing.id=nextId;
    }
    if(key) secrets.set(editing.id,key);
    else secrets.delete(editing.id);
    if(provider!==editing.provider)delete editing.oauth;
    if(enteredInApi&&key&&!keepKey&&!editing.oauth)typedKeys.add(editing.id);
    if(editing.provider!==provider||editing.model!==model) {
      delete editing.reasoningLevels;
      delete editing.supportsReasoning;
    }
    Object.assign(editing,readCapabilities(),{provider,label,model,baseUrl,cliProfile,enabled:$("enabled").checked,fallback:$("fallback").checked});
    if(provider==="local-hf")editing.modelLabel=$("localModel").selectedOptions[0].text;
    else delete editing.modelLabel;
    if(!accounts.includes(editing)) {
      accounts.push(editing);
      if (editing.enabled && !editing.fallback) selected=editing.id;
    }
    tab=tabFor(editing);
    $("edit").close();
    update();
  };
  initOAuth({
    show:()=>{
      page("models");
      tab="oauth";
      if(!$("settings").open)$("settings").showModal();
      draw();
    },
    configure:loadCatalog,
    profileLabel:(id,provider)=>members(provider,id)[0]?.label,
    connect:(provider,key,cliProfile="",login)=>{
      if(isSubscription(provider))return loadCatalog(provider,cliProfile,true,login);
      const matches=accounts.filter(a=>a.provider===provider&&(isSubscription(provider)?(a.cliProfile||"")===cliProfile:a.oauth));
      if(matches.length) {
        if(key)for(const a of matches){forgetBalance(a.id);secrets.set(a.id,key)}
        if(matches[0].enabled)selected=matches[0].id;
        update();
      } else {
        const a={...create(provider),oauth:true};
        secrets.set(a.id,key);
        editor(a);
        populateCapabilities(a);
      }
    },
  });
  draw();
  if(officialPage())window.addEventListener('mygent:desktop-disconnected',()=>draw())
  route.identity=identity;
  const needsCatalog=a=>legacy(a)||(a.provider==="codex"&&!a.retired&&!Array.isArray(a.reasoningLevels));
  for(const a of accounts.filter(needsCatalog))if(location.hostname==="127.0.0.1")
    setTimeout(()=>{
      if(accounts.includes(a)&&needsCatalog(a))loadCatalog(a.provider,a.cliProfile||"",false).catch(()=>{});
    },1800);
  route.edit=id=>{
    const a=accounts.find(item=>item.id===id);
    page("models");
    tab=a?tabFor(a):"oauth";
    draw();
    if(!$("settings").open)$("settings").showModal();
    if(a&&isSubscription(a.provider)){
      expanded.add(a.provider+"@"+(a.cliProfile||""));draw();
      document.querySelector('#oauthOptions [data-oauth-provider="'+a.provider+'"]')?.scrollIntoView({block:'nearest'});
    }else if(a)editor(a);
  };
  route.accounts=()=>accounts.map(({id,label,model,modelLabel,provider,enabled,cliProfile})=>({id,label,model:modelLabel||model,provider,enabled,cliProfile}));
  route.profiles=()=>available().map(a=>({...a,priority:route.priority(a.id),key:secrets.get(a.id)||""}));
  route.allProfiles=()=>accounts.filter(a=>a.enabled).map(a=>({...a,key:secrets.get(a.id)||""}));
  return route;
}
