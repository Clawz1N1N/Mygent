import { starters } from "./catalog-data.js";
import { downloadModel, fileURL, installed, limitation, modelId, publicRequest, removeModel, validRepo } from "./engine.js";

const hub="https://huggingface.co/";
const number=new Intl.NumberFormat("en-US",{maximumFractionDigits:2});
const size=n=>n>=1e9 ? number.format(n/1e9)+" GB" : number.format(n/1e6)+" MB";
const params=n=>!n?"Unknown size":number.format(n/(n>=1e9?1e9:1e6))+(n>=1e9?"B":"M");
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
  if(sort==="largest") output.sort((a,b)=>metric(b.params)-metric(a.params));
  if(["likes","downloads"].includes(sort)) output.sort((a,b)=>metric(b[sort])-metric(a[sort]));
  return output;
}

const pageSize=100, pagesPerScan=5;
async function request(url,signal) {
  const response=await fetch(url,{...publicRequest,signal,redirect:"error"});
  if(!response.ok) throw Error("Hugging Face · HTTP "+response.status);
  return response;
}

// Keep the cursor only. Never visit a URL or adopt filter changes supplied by a Link header.
function nextCursor(link) {
  const href=link?.match(/<([^>]+)>\s*;\s*rel="?next"?/i)?.[1];
  if(!href)return "";
  const next=new URL(href,hub);
  const cursor=next.searchParams.get("cursor");
  if(next.origin!==new URL(hub).origin||next.pathname!=="/api/models"||!cursor||cursor.length>8192)
    throw Error("Unexpected Hugging Face pagination link.");
  return cursor;
}

export async function hubPage({search="",sort="downloads",max=9,cursor=""}={},signal) {
  const url=new URL("api/models",hub);
  const order=new Map([["params","num_parameters"],["largest","num_parameters"],["likes","likes"],["name","id"]]);
  url.search=new URLSearchParams({
    filter:"gguf",gated:"false",limit:String(pageSize),sort:order.get(sort)||"downloads",
    direction:sort==="params"||sort==="name"?"1":"-1"
  });
  if(search.trim())url.searchParams.set("search",search.trim());
  if(max>0)url.searchParams.set("num_parameters","min:1,max:"+Math.round(max*1e9));
  if(cursor)url.searchParams.set("cursor",cursor);
  for(const field of ["gguf","sha","downloads","likes","gated","private"]) url.searchParams.append("expand",field);
  const response=await request(url,signal);
  const results=await response.json();
  if(!Array.isArray(results))throw Error("Unexpected Hugging Face response.");
  const rows=results.filter(r=>validRepo(r?.id)&&!r.gated&&!r.private&&/^[0-9a-f]{40}$/.test(r.sha))
    .map(({id,sha,gguf,likes,downloads})=>({
      id,sha,params:metric(gguf?.total),architecture:String(gguf?.architecture||"").slice(0,48),
      likes:metric(likes),downloads:metric(downloads)
    }));
  return {rows,scanned:results.length,cursor:nextCursor(response.headers.get("Link"))};
}

export async function searchHub(search,sort,signal) {
  return (await hubPage({search,sort},signal)).rows;
}

export async function getFiles(repo,signal) {
  if(!validRepo(repo.id)||!/^[0-9a-f]{40}$/.test(repo.sha)) throw Error("Unknown revision.");
  const meta=await (await request(hub+"api/models/"+repo.id+"/revision/"+repo.sha+"?blobs=true",signal)).json();
  if(meta.sha!==repo.sha || meta.id!==repo.id || meta.gated || meta.private) throw Error("Repository unavailable.");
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
  if(e.name==="AbortError") return "Canceled.";
  if(e.name==="QuotaExceededError") return "Not enough storage. Remove unused models.";
  if(e instanceof TypeError) return "Cannot reach Hugging Face. Check your network access.";
  if(e instanceof DOMException) return "Browser storage is unavailable.";
  return e.message;
}

const mounted=new WeakSet();
export function mountCatalog(root) {
  if(mounted.has(root)) return;
  mounted.add(root);
  root.classList.add("catalog");
  let rows=[],saved=[],source="Hugging Face",active,searchTask,native,debounce;
  let cursor="",scanned=0,shown=48,query,failed=false;
  const dialog=root.closest("dialog");
  const visible=()=>root.isConnected&&(!dialog||dialog.open);
  const picked=new Map(),seen=new Set(),cursors=new Set(),inspecting=new WeakSet();
  const search=element("input");
  search.type="search";
  search.placeholder="Search Hugging Face by model or author";
  search.maxLength=120;
  search.setAttribute("aria-label","Search models");
  const slider=element("input"),max=element("input"),any=element("input");
  slider.type="range";
  max.type="number";
  any.type="checkbox";
  for(const input of [max,slider]){
    input.min="0.001";
    input.max=input===slider?"16":"10000";
    input.step="0.001";
    input.value="9";
  }
  slider.setAttribute("aria-label","Maximum parameters");
  max.setAttribute("aria-label","Maximum billions of parameters");
  const limit=()=>any.checked?0:Number(max.value);
  const sizeBar=element("div",null,"cat-size");
  const all=element("label");
  all.append(any," Any size");
  sizeBar.append(element("span","Up to"),slider,max,element("span","B parameters"),all);
  const sort=choices("Sort models",[["downloads","Most downloads"],["likes","Most likes"],["params","Smallest first"],["largest","Largest first"],["name","Name A–Z"]]);
  const arch=choices("Architecture",[]);
  const toolbar=element("div",null,"cat-toolbar");
  const filters=element("div",null,"cat-filters");
  const info=element("div",null,"cat-info");
  const status=element("div",null,"cat-status");
  status.setAttribute("role","status");
  const network=element("div",null,"cat-status");
  network.setAttribute("role","status");
  const grid=element("div",null,"cat-grid");
  const transfer=element("div",null,"cat-progress");
  const progress=element("progress"),counter=element("span");
  progress.setAttribute("aria-label","Model download");
  transfer.hidden=true;
  transfer.append(counter,progress,button("Cancel",()=>active?.abort()));
  const local=button("On device",()=>switchSource("On device"));
  const demos=button("Offline examples",()=>switchSource("Offline examples"));
  const online=button("Search Hub",()=>remote(),"cat-primary");
  const more=button("Scan next 500",()=>remote(true));
  const stop=button("Pause scan",()=>{cancel();failed=!cursor;render();});
  const summary=element("div",null,"cat-summary");
  summary.append(info,stop,more);
  toolbar.append(search,online);
  filters.append(local,demos,arch,sort);
  root.append(toolbar,sizeBar,filters,summary,network,transfer,status,grid,element("p",
    "Hub search sends your query to Hugging Face. Check the author's license before installing. Text chat supports compatible single-file GGUF models up to 3 GiB. Parameter count and download size differ.","cat-note"));

  function cancel(){
    clearTimeout(debounce);
    searchTask?.abort();
    searchTask=null;
  }
  function filterChanged(){
    shown=48;
    if(source==="Hugging Face"){
      cancel();
      if(visible()&&(any.checked||max.validity.valid&&max.value))debounce=setTimeout(()=>remote(),450);
    }
    render();
  }
  search.oninput=filterChanged;
  sort.onchange=filterChanged;
  arch.onchange=()=>{shown=48;render();};
  search.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();remote();}};
  slider.oninput=()=>{max.value=slider.value;filterChanged();};
  max.required=true;
  max.oninput=()=>{
    if(max.validity.valid){
      slider.max=String(Math.max(16,Math.ceil(Number(max.value))));
      slider.value=max.value;
      filterChanged();
    }else cancel();
  };
  any.onchange=()=>{max.disabled=slider.disabled=any.checked;filterChanged();};

  function changeRows(next) {
    rows=next;
    const previous=arch.value;
    arch.replaceChildren(new Option("All architectures",""));
    for(const name of [...new Set(next.map(r=>r.architecture).filter(Boolean))].sort()) arch.add(new Option(name,name));
    if(next.some(r=>r.architecture===previous)) arch.value=previous;
    render();
  }
  function localRows(){
    return saved.map(({repo,file})=>({...repo,files:[file]}));
  }
  function switchSource(label) {
    cancel();
    if(!max.validity.valid)max.value=slider.value;
    search.value=arch.value=status.textContent=network.textContent="";
    search.placeholder="Filter "+label.toLowerCase();
    source=label;
    shown=48;
    changeRows(label==="Offline examples"?starters:localRows());
  }
  async function refresh() {
    try {saved=await installed();}
    catch(e) {status.textContent=message(e);}
    local.textContent="On device · "+saved.length;
    if(source==="On device") changeRows(localRows());
    else render();
  }
  async function remote(resume=false) {
    if(!visible()||!max.reportValidity())return;
    cancel();
    const controller=searchTask=new AbortController();
    const signal=controller.signal;
    if(!resume){
      source="Hugging Face";
      search.placeholder="Search Hugging Face by model or author";
      query={search:search.value,sort:sort.value,max:limit()};
      rows=[];
      cursor=arch.value="";
      scanned=0;
      shown=48;
      seen.clear();
      cursors.clear();
      grid.scrollTop=0;
    }
    failed=false;
    network.textContent="";
    render();
    try{
      for(let page=0;page<pagesPerScan&&visible();page++){
        const result=await hubPage({...query,cursor},AbortSignal.any([signal,AbortSignal.timeout(20000)]));
        signal.throwIfAborted();
        if(!visible())break;
        if(result.cursor&&cursors.has(result.cursor)){
          cursor="";
          throw Error("Hugging Face returned a repeated page. Run the search again.");
        }
        cursor=result.cursor;
        cursors.add(cursor);
        scanned+=result.scanned;
        for(const repo of result.rows){
          if(seen.has(repo.id))continue;
          seen.add(repo.id);
          rows.push(repo);
        }
        changeRows(rows);
        if(!cursor)break;
      }
    }catch(e){
      if(!signal.aborted){
        network.textContent=e.name==="TimeoutError"?"Hugging Face timed out. Retry the scan.":message(e);
        failed=true;
      }
    }finally{
      if(searchTask===controller){searchTask=null;render();}
    }
  }
  async function install(repo,file) {
    if(active) return;
    const controller=active=new AbortController();
    status.textContent="";
    transfer.hidden=false;
    progress.max=file.bytes;
    progress.value=0;
    counter.textContent="Connecting · "+file.path;
    render();
    try {
      await downloadModel(repo,file,{signal:controller.signal,onProgress(bytes,total){
        progress.value=bytes;
        counter.textContent=bytes===total?"Verifying and saving…":size(bytes)+" / "+size(total);
      }});
      status.textContent="Installed · "+file.path+". Assign it as dispatcher or choose it for chat.";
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
    if(repo.local)link.textContent='Imported GGUF'
    else link.href=hub+repo.id;
    link.target="_blank";
    link.rel="noopener noreferrer";
    panel.append(link,element("strong",name.replace(/-gguf$/i,"")),
      element("span",[params(repo.params),repo.architecture,"↓ "+number.format(repo.downloads),"♥ "+number.format(repo.likes)].filter(Boolean).join(" · "),"cat-meta"));
    const area=element("div",null,"cat-action");
    panel.append(area);
    if(!repo.files) {
      const inspect=button(inspecting.has(repo)?"Loading files…":"Choose GGUF file",async()=>{
        inspecting.add(repo);
        inspect.disabled=true;
        inspect.textContent="Loading files…";
        try {
          repo.files=await getFiles(repo);
        } catch(e) {
          status.textContent=message(e);
        } finally {
          inspecting.delete(repo);
          render();
        }
      });
      inspect.disabled=inspecting.has(repo);
      area.append(inspect);
      return panel;
    }
    if(!repo.files.length) {
      area.textContent="No single GGUF file with a SHA-256 digest.";
      return panel;
    }
    const select=choices("File "+name,repo.files.map(f=>[f.sha256,size(f.bytes)+" · "+f.path]));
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
        area.append(button("Set as dispatcher",()=>{
          root.closest("dialog")?.close();
          window.dispatchEvent(new CustomEvent("mygent:dispatcher-model",{detail:{model:id}}));
        },"cat-primary"),button("Use in chat",()=>{
          root.closest("dialog")?.close();
          window.dispatchEvent(new CustomEvent("mygent:model-installed",{detail:{model:id}}));
        }),button("Remove",async()=>{
          if(!confirm("Remove from this device? "+file.path+"?")) return;
          try {await removeModel(id);await refresh();status.textContent="Model removed.";}
          catch(e) {status.textContent=message(e);}
        }));
      } else if(reason) area.append(element("span",reason,"cat-meta"));
      else {
        const start=button("Install · "+size(file.bytes),()=>install(repo,file),"cat-primary");
        start.disabled=!!active;
        area.append(start);
      }
      if(native&&!repo.local) {
        area.append(button("Save to files",async e=>{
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
    const hubMode=source==="Hugging Face";
    sizeBar.hidden=source==="On device";
    local.setAttribute("aria-pressed",String(source==="On device"));
    demos.setAttribute("aria-pressed",String(source==="Offline examples"));
    const matches=filterModels(rows,{search:hubMode?"":search.value,max:sizeBar.hidden?0:limit(),sort:sort.value,architecture:arch.value});
    const count=matches.length;
    info.textContent=source+" · "+number.format(count)+" matches · "+number.format(hubMode?scanned:rows.length)+" scanned"+
      (searchTask?" · Loading…":hubMode&&cursor?" · More available":"");
    const current=query&&query.search===search.value&&query.max===limit()&&query.sort===sort.value;
    more.hidden=!hubMode||!!searchTask||!current||(!cursor&&!failed);
    more.textContent=failed?"Retry scan":"Scan next "+(pagesPerScan*pageSize);
    stop.hidden=!searchTask;
    grid.replaceChildren(...matches.slice(0,shown).map(card));
    if(shown<count)grid.append(button("Show more · "+shown+" of "+count,()=>{shown+=48;render();},"cat-show"));
    if(!count&&!searchTask) grid.append(element("p",source==="On device"&&!rows.length?
      "No models installed on this device.":"No matches. Adjust the filters or search the Hub."));
  }

  // The shell mounts this component once, then reopens the same dialog.
  if(dialog){
    const observer=new MutationObserver(()=>{
      if(!dialog.open){cancel();render();}
      else if(source==="Hugging Face"&&!rows.length)remote();
    });
    observer.observe(dialog,{attributes:true,attributeFilter:["open"]});
  }
  changeRows([]);
  refresh();
  if(!navigator.onLine)switchSource("On device");
  else if(visible())remote();
  import("./mobile.js").then(m=>{if(m.supportsNativeModels()){native=m;render();}}).catch(()=>{});
}
