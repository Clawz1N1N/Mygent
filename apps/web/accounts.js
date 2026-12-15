import {$, node, button} from "./ui.js";
import {uid} from "./store.js";
import {presets} from "./providers.js";

function defaultAccount(preset) {
  return {...preset, provider:preset.id,id:uid(),enabled:true,fallback:false};
}
export function initAccounts(saved, persist) {
  const secrets = new Map();
  const accounts = saved?.accounts ?? presets.slice(0,2).map(defaultAccount);
  let selected = saved?.selected ?? accounts[0]?.id;
  let editing;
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
    if (!chosen()) picker.add(new Option("Вибрати модель",""));
    picker.add(new Option("＋ Моделі й акаунти","settings"));
    $("choice").textContent=picker.selectedOptions[0].text;
    const targets=route().map(a=>a.provider==="codex"?"ChatGPT (Codex CLI)":a.baseUrl?new URL(a.baseUrl).host:"на пристрої");
    $("destination").textContent=targets.length?"Запит до моделі → "+targets.join(" → "):"Додайте або увімкніть акаунт";
    $("destination").classList.toggle("remote",targets.length>1 || !!chosen()?.baseUrl);
    $("picker").title=$("destination").textContent;

    $("accounts").replaceChildren();
    accounts.forEach((a,i)=>{
      const row=node("div",null,"row");
      const open=node("button");
      const status=[a.modelLabel||a.model];
      if (!a.enabled) status.push("вимкнено");
      if (a.fallback) status.push("резерв");
      if (secrets.has(a.id)) status.push("ключ у пам’яті");
      open.append(node("strong",a.label),node("small",status.join(" · ")));
      open.onclick=()=>editor(a);
      row.append(open);
      for(const offset of [-1,1]) {
        const move=button(offset<0?"up":"down",offset<0?"Перемістити вгору":"Перемістити вниз",()=>{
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
  });
  window.addEventListener("mygent-models",async()=>{
    if(!accounts.some(a=>a.provider==="local-hf")) return;
    const list=await installed().catch(()=>null);
    if(!list) return;
    for(const a of accounts) {
      if(a.provider==="local-hf"&&!list.some(m=>m.id===a.model)) a.enabled=false;
    }
    update();
  });

  $("model").onchange=()=>{
    if ($("model").value==="settings") {
      $("settings").showModal();
      draw();
    } else {
      selected=$("model").value;
      update();
    }
  };
  $("add").onclick=()=>editor(defaultAccount(presets[2]));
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
      picker.replaceChildren(new Option("Завантаження…",""));
      installed().catch(()=>[]).then(list=>{
        if(current!==revision)return;
        picker.replaceChildren();
        if(!list.length) picker.add(new Option("Спершу встановіть модель у каталозі",""));
        for(const m of list)picker.add(new Option(m.label,m.id,false,m.id===a.model));
      });
    }
    $("base").value=a.baseUrl;
    $("base").readOnly=a.provider!=="custom";
    $("baseLabel").hidden=$("keyLabel").hidden=local||["browser","codex"].includes(a.provider);
    $("secret").value="";
    $("fallback").checked=a.fallback;
    $("enabled").checked=a.enabled;
  }
  function editor(a) {
    editing=a;
    populate(a);
    $("secret").value=secrets.get(a.id)||"";
    $("remove").hidden=!accounts.includes(a);
    $("edit").showModal();
  }
  $("edit").onclose=()=>$("secret").value="";
  $("provider").onchange=()=>populate(defaultAccount(presets.find(p=>p.id===$("provider").value)));
  $("base").oninput=()=>$("secret").value="";
  $("remove").onclick=()=>{
    if(!confirm("Видалити цей акаунт?")) return;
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
        return alert("Вкажіть HTTPS або локальну HTTP-адресу без облікових даних, параметрів і фрагмента.");
      }
    }
    const label=$("nickname").value.trim(), model=provider==="local-hf"?$("localModel").value:$("modelName").value.trim();
    if (!label || !model) return alert("Вкажіть назву й модель.");
    const cliProfile=provider==="codex"?$("cliProfile").value.trim():"";
    if(cliProfile&&!/^[a-zA-Z0-9_-]{1,40}$/.test(cliProfile))return alert("Вкажіть ідентифікатор профілю з латиниці, цифр, - або _.");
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
    Object.assign(editing,{provider,label,model,baseUrl,cliProfile,enabled:$("enabled").checked,fallback:$("fallback").checked});
    if(provider==="local-hf")editing.modelLabel=$("localModel").selectedOptions[0].text;
    else delete editing.modelLabel;
    if(!accounts.includes(editing)) {
      accounts.push(editing);
      if (editing.enabled && !editing.fallback) selected=editing.id;
    }
    $("edit").close();
    update();
  };
  draw();
  route.accounts=()=>accounts.map(({id,label,model,modelLabel,provider,enabled,cliProfile})=>({id,label,model:modelLabel||model,provider,enabled,cliProfile}));
  route.profiles=()=>accounts.filter(a=>a.enabled).map(a=>({...a,key:secrets.get(a.id)||""}));
  return route;
}
