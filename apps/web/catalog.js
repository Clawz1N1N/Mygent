import { starters } from "./catalog-data.js";
import { downloadModel, fileURL, installed, limitation, modelId, publicRequest, removeModel, validRepo } from "./engine.js";

const hub="https://huggingface.co/";
const number=new Intl.NumberFormat("uk-UA",{maximumFractionDigits:2});
const size=n=>n>=1e9 ? number.format(n/1e9)+" ГБ" : number.format(n/1e6)+" МБ";
const params=n=>!n?"Параметри невідомі":number.format(n/(n>=1e9?1e9:1e6))+(n>=1e9?"B":"M");
const metric=n=>Number.isSafeInteger(n) && n>=0?n:0;

function withinSize(row,max) {
  if(!max)return true;
  if(!(row.params>0 && row.params<=max*1e9))return false;
  // Hub occasionally reports a companion vision encoder instead of the LLM.
  if(/^(clip|siglip|mmproj)$/i.test(row.architecture))return false;
  const name=row.id.split("/").at(-1);
  for(const [,billions] of name.matchAll(/(?:^|[-_.])(\d+(?:\.\d+)?)b(?=[-_.]|$)/gi)){
    if(Number(billions)>max && Number(billions)*1e9>row.params*1.25)return false;
  }
  return true;
}
export function filterModels(rows,{search="",max=9,sort="default",architecture=""}={}) {
  const needle=search.trim().toLowerCase();
  const output=rows.filter(row=>
    withinSize(row,max) &&
    (!architecture || row.architecture===architecture) &&
    [row.id,row.architecture].some(s=>s?.toLowerCase().includes(needle)));
  if(sort==="name") output.sort((a,b)=>a.id.localeCompare(b.id));
  if(sort==="params") output.sort((a,b)=>(a.params||Infinity)-(b.params||Infinity));
  if(["likes","downloads"].includes(sort)) output.sort((a,b)=>metric(b[sort])-metric(a[sort]));
  return output;
}

async function query(url,signal) {
  const response=await fetch(url,{...publicRequest,signal,redirect:"error"});
  if(!response.ok) throw Error("Hugging Face · HTTP "+response.status);
  return response.json();
}

export async function searchHub(search,sort,signal) {
  const url=new URL("api/models",hub);
  url.search=new URLSearchParams({
    filter:"gguf",pipeline_tag:"text-generation",search:search.trim(),
    limit:"50",sort:sort==="likes"?"likes":"downloads",direction:"-1"
  });
  for(const field of ["gguf","sha","downloads","likes","gated","private"]) url.searchParams.append("expand[]",field);
  const results=await query(url,signal);
  return results.filter(r=>validRepo(r.id)&&!r.gated&&!r.private&&/^[0-9a-f]{40}$/.test(r.sha))
    .map(({id,sha,gguf,likes,downloads})=>({
      id,sha,params:metric(gguf?.total),architecture:String(gguf?.architecture||"").slice(0,48),
      likes:metric(likes),downloads:metric(downloads)
    }));
}

export async function getFiles(repo,signal) {
  if(!validRepo(repo.id)||!/^[0-9a-f]{40}$/.test(repo.sha)) throw Error("Невідома версія.");
  const meta=await query(hub+"api/models/"+repo.id+"/revision/"+repo.sha+"?blobs=true",signal);
  if(meta.sha!==repo.sha || meta.id!==repo.id || meta.gated || meta.private) throw Error("Репозиторій недоступний.");
  const files=[];
  for(const f of meta.siblings||[]){
    const file={path:f.rfilename,bytes:f.size,sha256:f.lfs?.sha256};
    try {fileURL(repo,file);} catch {continue;}
    files.push(file);
  }
  const preferred=f=>Number(/[-.]q4_k_m\.gguf$/i.test(f.path));
  return files.sort((a,b)=>preferred(b)-preferred(a)||a.bytes-b.bytes);
}

function element(tag,text,cls) {
  const el=document.createElement(tag);
  if(text) el.textContent=text;
  if(cls) el.className=cls;
  return el;
}
function button(text,fn,cls) {
  const el=element("button",text,cls);
  el.type="button";
  el.onclick=fn;
  return el;
}
function choices(label,options) {
  const el=element("select");
  el.setAttribute("aria-label",label);
  for(const [value,text] of options) el.add(new Option(text,value));
  return el;
}
function message(e) {
  if(e.name==="AbortError") return "Скасовано.";
  if(e.name==="QuotaExceededError") return "Бракує місця. Видаліть непотрібні моделі.";
  if(e instanceof TypeError) return "Немає доступу до Hugging Face. Перевірте підключення та дозволи мережі.";
  if(e instanceof DOMException) return "Сховище браузера недоступне.";
  return e.message;
}

const mounted=new WeakSet();
export function mountCatalog(root) {
  if(mounted.has(root)) return;
  mounted.add(root);
  root.classList.add("catalog");
  let rows=starters,saved=[],source="Добірка",active,searchTask,native;
  const picked=new Map();
  const search=element("input");
  search.type="search";
  search.placeholder="Назва чи автор · LFM3, Qwen…";
  search.maxLength=120;
  search.setAttribute("aria-label","Пошук моделі");
  const max=choices("Межа параметрів",[[9,"До 9B"],[0.5,"До 500M"],[1,"До 1B"],[2,"До 2B"],[4,"До 4B"],[7,"До 7B"],[0,"Усі розміри"]]);
  const sort=choices("Сортування",[["default","Початковий порядок"],["params","Менші спершу"],["downloads","За завантаженнями"],["likes","За вподобаннями"],["name","За назвою"]]);
  const arch=choices("Архітектура",[]);
  const toolbar=element("div",null,"cat-toolbar");
  const filters=element("div",null,"cat-filters");
  const info=element("div",null,"cat-info");
  const status=element("div",null,"cat-status");
  status.setAttribute("role","status");
  const grid=element("div",null,"cat-grid");
  const transfer=element("div",null,"cat-progress");
  const progress=element("progress"),counter=element("span");
  progress.setAttribute("aria-label","Завантаження моделі");
  transfer.hidden=true;
  transfer.append(counter,progress,button("Скасувати",()=>active?.abort()));
  const local=button("На пристрої",()=>switchSource("На пристрої"));
  const online=button("Шукати на HF",remote,"cat-primary");
  toolbar.append(search,online);
  filters.append(button("Добірка",()=>switchSource("Добірка")),local,max,arch,sort);
  root.append(toolbar,filters,info,transfer,status,grid,element("p",
    "Лише текстові моделі GGUF. Пошук на HF передає запит Hugging Face. Завантажуйте файли від довірених авторів за їхніми ліцензіями. Для запуску потрібна додаткова оперативна пам’ять. Сумісність залежить від пристрою.","cat-note"));
  search.oninput=max.onchange=sort.onchange=arch.onchange=render;
  search.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();remote();}};

  function changeRows(next) {
    rows=next;
    const previous=arch.value;
    arch.replaceChildren(new Option("Усі архітектури",""));
    for(const name of [...new Set(next.map(r=>r.architecture).filter(Boolean))].sort()) arch.add(new Option(name,name));
    if(next.some(r=>r.architecture===previous)) arch.value=previous;
    render();
  }
  function switchSource(label) {
    searchTask?.abort();
    search.value=arch.value=status.textContent="";
    source=label;
    changeRows(label==="Добірка"?starters:saved.map(({repo,file})=>({...repo,files:[file]})));
  }
  async function refresh() {
    try {saved=await installed();}
    catch(e) {status.textContent=message(e);}
    local.textContent="На пристрої · "+saved.length;
    if(source==="На пристрої") changeRows(saved.map(({repo,file})=>({...repo,files:[file]})));
    else render();
  }
  async function remote() {
    searchTask?.abort();
    const controller=searchTask=new AbortController();
    status.textContent="Шукаю на Hugging Face…";
    try {
      const data=await searchHub(search.value,sort.value,controller.signal);
      controller.signal.throwIfAborted();
      source="Hugging Face";
      arch.value=status.textContent="";
      changeRows(data);
    } catch(e) {if(!controller.signal.aborted) status.textContent=message(e);}
  }
  async function install(repo,file) {
    if(active) return;
    const controller=active=new AbortController();
    status.textContent="";
    transfer.hidden=false;
    progress.max=file.bytes;
    progress.value=0;
    counter.textContent="З’єднання · "+file.path;
    render();
    try {
      await downloadModel(repo,file,{signal:controller.signal,onProgress(bytes,total){
        progress.value=bytes;
        counter.textContent=bytes===total?"Перевіряю та зберігаю…":size(bytes)+" / "+size(total);
      }});
      status.textContent="Встановлено · "+file.path+". Натисніть «Використати», щоб перейти до чату.";
    } catch(e) {status.textContent=message(e);}
    finally {
      active=null;
      transfer.hidden=true;
      await refresh();
    }
  }

  function card(repo) {
    const panel=element("article",null,"cat-card");
    const [author,name]=repo.id.split("/");
    const link=element("a",author+" ↗");
    link.href=hub+repo.id;
    link.target="_blank";
    link.rel="noopener noreferrer";
    panel.append(link,element("strong",name.replace(/-gguf$/i,"")),
      element("span",[params(repo.params),repo.architecture,"↓ "+number.format(repo.downloads),"♥ "+number.format(repo.likes)].filter(Boolean).join(" · "),"cat-meta"));
    const area=element("div",null,"cat-action");
    panel.append(area);
    if(!repo.files) {
      const inspect=button("Вибрати файл GGUF",async()=>{
        inspect.disabled=true;
        inspect.textContent="Читаю список…";
        try {
          repo.files=await getFiles(repo);
          panel.replaceWith(card(repo));
        } catch(e) {
          inspect.textContent="Повторити";
          inspect.disabled=false;
          status.textContent=message(e);
        }
      });
      area.append(inspect);
      return panel;
    }
    if(!repo.files.length) {
      area.textContent="Немає цілісного GGUF із SHA-256.";
      return panel;
    }
    const select=choices("Файл "+name,repo.files.map(f=>[f.sha256,size(f.bytes)+" · "+f.path]));
    const current=picked.get(repo.id) || repo.files.find(f=>saved.some(m=>m.id===modelId(f)))?.sha256;
    if(repo.files.some(f=>f.sha256===current)) select.value=current;
    panel.insertBefore(select,area);
    select.onchange=()=>{
      picked.set(repo.id,select.value);
      actions();
    };
    function actions(){
      const file=repo.files[select.selectedIndex];
      select.title=file.path+" · SHA-256 "+file.sha256;
      const id=modelId(file),reason=limitation(repo,file);
      area.replaceChildren();
      if(saved.some(m=>m.id===id)) {
        area.append(button("Використати",()=>{
          root.closest("dialog")?.close();
          window.dispatchEvent(new CustomEvent("mygent:model-installed",{detail:{model:id}}));
        },"cat-primary"),button("Видалити",async()=>{
          if(!confirm("Видалити з пристрою "+file.path+"?")) return;
          try {await removeModel(id);await refresh();status.textContent="Модель видалено.";}
          catch(e) {status.textContent=message(e);}
        }));
      } else if(reason) area.append(element("span",reason,"cat-meta"));
      else {
        const start=button("Встановити · "+size(file.bytes),()=>install(repo,file),"cat-primary");
        start.disabled=!!active;
        area.append(start);
      }
      if(native) {
        area.append(button("У файли",async e=>{
          const btn=e.currentTarget;
          btn.disabled=true;
          try {status.textContent=await native.downloadNativeModel(fileURL(repo,file),file);}
          catch(error){status.textContent=message(error);}
          finally {btn.disabled=false;}
        }));
      }
    }
    actions();
    return panel;
  }
  function render() {
    const visible=filterModels(rows,{search:search.value,max:Number(max.value),sort:sort.value,architecture:arch.value});
    info.textContent=source+" · "+visible.length+" з "+rows.length+(source==="Hugging Face"?" · перші 50 результатів":"");
    grid.replaceChildren(...visible.map(card));
    if(!visible.length) grid.append(element("p","Збігів немає. Змініть фільтри або виконайте пошук на HF."));
  }
  changeRows(starters);
  refresh();
  import("./mobile.js").then(m=>{if(m.supportsNativeModels()){native=m;render();}}).catch(()=>{});
}
