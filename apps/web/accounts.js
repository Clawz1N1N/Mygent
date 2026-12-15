import {$, node, button} from "./ui.js";
import {uid} from "./store.js";
import {presets, reasoningOptions} from "./providers.js";
import {attachDiscovery, populateCapabilities, readCapabilities} from "./api-discovery.js";
import {initOAuth} from "./oauth.js";
import {t} from "./lang.js";

const local = ["browser", "ollama", "local-hf"];
const tabFor = a => local.includes(a.provider) ? "local" : a.provider==="codex" || a.oauth ? "oauth" : "api";

function defaultAccount(preset) {
  const model=["browser","codex"].includes(preset.id)?preset.model:"";
  return {...preset, model, provider:preset.id,id:uid(),enabled:true,fallback:false};
}
export function initAccounts(saved, persist) {
  const secrets = new Map();
  const accounts = saved?.accounts ?? [];
  let selected = saved?.selected ?? accounts[0]?.id;
  let editing, tab="api";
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
  const chosen = ()=>accounts.find(a=>a.enabled && a.id===selected);
  function route() {
    const first = chosen();
    if (!first) return [];
    return [first,...accounts.filter(a=>a!==first && a.enabled && a.fallback)]
      .map(a=>({...a,key:secrets.get(a.id)||""}));
  }

  function draw() {
    if (!chosen()) selected=accounts.find(a=>a.enabled)?.id;
    const picker=$("model");
    picker.replaceChildren();
    for(const a of accounts.filter(a=>a.enabled)) {
      const label=a.provider==="browser"?a.label:a.label+" · "+(a.modelLabel||a.model);
      picker.add(new Option(label,a.id,false,a.id===selected));
    }
    if (!chosen()) picker.add(new Option(t("noModels"),""));
    picker.add(new Option("＋ "+t("add"),"settings"));
    $("choice").textContent=picker.selectedOptions[0].text;
    const targets=route().map(a=>a.provider==="codex"?"ChatGPT (Codex CLI)":a.baseUrl?new URL(a.baseUrl).host:"on device");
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
    const effort=$("effort"), current=chosen();
    effort.hidden=!current||["browser","local-hf","codex"].includes(current.provider);
    effort.replaceChildren();
    if (!effort.hidden) for(const level of reasoningOptions(current)) {
      effort.add(new Option(level==="auto"?"Auto":level,level,false,level===(current.reasoning||"auto")));
    }
    $("accounts").replaceChildren();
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
      $("accounts").append(row);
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
  $("add").onclick=()=>editor(create(tab==="local"?"ollama":tab==="oauth"?"codex":"openai"));
  $("addRuntime").onclick=()=>editor(create("ollama"));
  $("addBrowser").onclick=()=>editor(create("browser"));
  presets.forEach(p=>$("provider").add(new Option(p.label,p.id)));
  let revision=0;
  function populate(a) {
    const current=++revision, local=a.provider==="local-hf";
    $("provider").value=a.provider;
    $("nickname").value=a.label;
    $("cliLabel").hidden=a.provider!=="codex";
    $("cliProfile").value=a.cliProfile||"";
    $("modelName").value=a.model;
    $("modelName").readOnly=local||["browser","codex"].includes(a.provider);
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
    $("baseLabel").hidden=$("keyLabel").hidden=local||["browser","codex"].includes(a.provider);
    $("secret").value="";
    $("fallback").checked=a.fallback;
    $("enabled").checked=a.enabled;
    populateCapabilities(a);
  }
  function editor(a) {
    editing=a;
    populate(a);
    $("secret").value=secrets.get(a.id)||"";
    populateCapabilities(a);
    $("remove").hidden=!accounts.includes(a);
    $("edit").showModal();
  }
  $("edit").onclose=()=>$("secret").value="";
  attachDiscovery({addModels:async models=>{
    const added=[];
    for (const {key,...model} of models) {
      const a={...model,id:uid(),oauth:editing.oauth===true && model.provider==="openrouter"};
      if(key)secrets.set(a.id,key);
      added.push(a);
    }
    accounts.push(...added);
    const first=added.find(a=>a.enabled&&!a.fallback);
    if(first) selected=first.id;
    tab=tabFor(added[0]);
    update();
  }});
  $("provider").onchange=()=>populate(defaultAccount(presets.find(p=>p.id===$("provider").value)));
  $("base").oninput=()=>$("secret").value="";
  $("remove").onclick=()=>{
    if(!confirm("Remove this account?")) return;
    secrets.delete(editing.id);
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
    const cliProfile=provider==="codex"?$("cliProfile").value.trim():"";
    if(cliProfile&&!/^[a-zA-Z0-9_-]{1,40}$/.test(cliProfile))return alert("Use letters, digits, hyphens or underscores for the profile ID.");
    const key=$("keyLabel").hidden?"":$("secret").value.trim();
    if(editing.provider!==provider||editing.baseUrl!==baseUrl||(editing.cliProfile||"")!==cliProfile||
      (secrets.has(editing.id)&&secrets.get(editing.id)!==key)) {
      secrets.delete(editing.id);
      const nextId=uid();
      if(selected===editing.id)selected=nextId;
      editing.id=nextId;
    }
    if(key) secrets.set(editing.id,key);
    else secrets.delete(editing.id);
    if(provider!=="openrouter")delete editing.oauth;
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
    connect:(provider,key)=>{
      const matches=accounts.filter(a=>a.provider===provider&&(provider==="codex"?!a.cliProfile:a.oauth));
      if(matches.length) {
        if(key)for(const a of matches)secrets.set(a.id,key);
        if(matches[0].enabled)selected=matches[0].id;
        update();
      } else if(provider==="codex") {
        const profile=create(provider);
        accounts.push(profile);
        selected=profile.id;
        update();
      } else {
        const a={...create(provider),oauth:true};
        editor(a);
        $("secret").value=key;
        populateCapabilities(a);
      }
    },
  });
  draw();
  route.accounts=()=>accounts.map(({id,label,model,modelLabel,provider,enabled,cliProfile})=>({id,label,model:modelLabel||model,provider,enabled,cliProfile}));
  route.profiles=()=>accounts.filter(a=>a.enabled).map(a=>({...a,key:secrets.get(a.id)||""}));
  return route;
}
