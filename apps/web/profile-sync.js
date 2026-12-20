import {storage, snapshot, transact, uid} from './store.js';
import {presets, endpoint, reasoningOptions} from './providers.js';

const maxBytes = 4 * 1024 * 1024;
const mcpKey = 'mygent.mcp.servers.v1';
const localeKey = 'mygent.language';
const locales = new Set('pa mr te ta ur yue jv wuu en uk es fr de pt it pl nl tr ru zh ja ko ar hi bn id vi fa he'.split(' '));
const api = new Map(presets.filter(p => p.baseUrl && p.id!=='ollama').map(p => [p.id,p]));
const encoder = new TextEncoder();
function check(ok) {
  if (!ok) throw Error('Invalid or unsupported workspace profile.');
}
function bounded(value) {
  const json = JSON.stringify(value);
  if (!json || json.length > maxBytes || encoder.encode(json).length > maxBytes) {
    throw Error('The workspace profile exceeds 4 MiB.');
  }
  return json;
}
function fields(obj, keys) {
  const allowed = keys.split(' ');
  check(obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(k=>allowed.includes(k)));
}
function text(value, limit, required = false) {
  check(typeof value === 'string' && value.length <= limit && (!required || value.trim()));
  return value;
}
function array(items, max) {
  check(Array.isArray(items) && items.length <= max);
  return items;
}
function address(raw) {
  text(raw, 512, true);
  const url = new URL(raw);
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  check((url.protocol === 'https:' || (url.protocol === 'http:' && local)) &&
    !url.username && !url.password && !/[?#\\\s]/.test(raw));
  // Avoid copying bearer credentials embedded in a path or an opaque URL.
  check(!/(?:^|\/)(?:sk-|ghp_|token\/|key\/|[a-z0-9_-]{32,})/i.test(decodeURIComponent(url.pathname)));
  return url.href;
}
const modelFields = 'provider baseUrl model label reasoning reasoningLevels modalities maxInput maxOutput';
function profile(a) {
  const preset = api.get(a.provider);
  check(preset && typeof a.baseUrl === 'string');
  const target = new URL(address(a.baseUrl));
  check(target.protocol==='https:' && !/^(?:localhost|127\.|0\.|10\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[|.*\.local$)/i.test(target.hostname));
  endpoint(a,preset);
  const baseUrl = a.baseUrl;
  check(!/^gguf:/i.test(a.model));
  const model = text(a.model,180,true);
  const label = text(a.label,60,true);
  check(!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|(?:^|\s)(?:bearer\s|sk-|ghp_)/i.test(model+' '+label));
  const levels = reasoningOptions({});
  const reasoningLevels = array(a.reasoningLevels ?? [], levels.length);
  const modalities = array(a.modalities ?? [],4);
  check(reasoningLevels.every(l=>levels.includes(l)) && modalities.every(m=>['text','image','audio','video'].includes(m)));
  const reasoning = a.reasoning || 'auto';
  const maxInput = a.maxInput ?? 0, maxOutput = a.maxOutput ?? 0;
  check(levels.includes(reasoning) && [maxInput,maxOutput].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1e9));
  return {provider:a.provider,baseUrl,model,label,reasoning,reasoningLevels,modalities,maxInput,maxOutput};
}
function chatCopy(chat) {
  const copy = snapshot([chat]).chats[0];
  for (const m of copy.messages) delete m.command;
  return copy;
}
// Only include explicit bookmarks. Neither the browser session nor its store is portable.
function library(raw){
  fields(raw,'bookmarks engine bar');
  check(['home','always','never'].includes(raw.bar));
  check(['google','duckduckgo','bing','brave','ecosia'].includes(raw.engine));
  const bookmarks=array(raw.bookmarks,300).map(b=>{
    fields(b,'url title');
    const url=new URL(text(b.url,2048,true));
    check(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash);
    check(!/localhost$|\.local$|^[\d.]+$|^\[/i.test(url.hostname));
    check(!/(?:^|\/)(?:sk-|ghp_|token\/|key\/|[a-z0-9_-]{32,})/i.test(decodeURIComponent(url.pathname)));
    const title=text(b.title,120);
    check(!/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(title));
    return {url:url.href,title};
  });
  return {bar:raw.bar,engine:raw.engine,bookmarks};
}
async function portableLibrary(){
  if(!globalThis.window?.mygentDesktop?.browserLibrary || localStorage.getItem('mygent.syncBookmarks')!=='1')return {};
  const {engine,bar,bookmarks}=await window.mygentDesktop.browserLibrary();
  const clean=safe(bookmarks,b=>library({engine,bar,bookmarks:[b]}).bookmarks[0]);
  return {browser:library({engine,bar,bookmarks:clean})};
}
async function receiveLibrary(remote){
  if(!remote||!globalThis.window?.mygentDesktop?.browserLibrary)return;
  const current=await window.mygentDesktop.browserLibrary();
  const urls=new Set(current.bookmarks.map(b=>b.url));
  const add=remote.bookmarks.filter(b=>!urls.has(b.url)&&urls.add(b.url));
  if(!add.length&&remote.engine===current.engine&&remote.bar===current.bar)return;
  const room=Math.max(0,300-current.bookmarks.length);
  if(!confirm('Merge '+Math.min(room,add.length)+' bookmarks into this browser and use '+remote.engine+' with the bookmarks bar set to '+remote.bar+'?'+
    (add.length>room?'\nSkipped due to the bookmark limit: '+(add.length-room):'')+
    '\n'+add.slice(0,8).map(b=>new URL(b.url).hostname).join('\n')))return;
  await window.mygentDesktop.browserLibrary({...remote,bookmarks:[...current.bookmarks,...add.slice(0,room)]});
}
function validate(data) {
  fields(data, 'kind version projects chats memory instructions skills accounts theme locale mcp browser');
  check(data.kind === 'mygent-profile' && data.version === 1);
  check(data.theme === null || ['light','dark'].includes(data.theme));
  check(data.locale === null || locales.has(data.locale));
  const projects = array(data.projects,2000).map(p=>{
    fields(p,'name memory');
    return {name:text(p.name,80,true), memory:text(p.memory,16000)};
  });
  const chats = array(data.chats,5000).map(c=>{
    fields(c,'title updated messages project memory');
    check(c.project === null || (Number.isInteger(c.project) && c.project>=0 && c.project<projects.length));
    for (const m of array(c.messages,20000)) {
      fields(m,'role content time files elapsed interrupted archivedUsage');
      if (m.archivedUsage !== undefined) for (const u of array(m.archivedUsage,64)) {
        fields(u,'input output complete estimated elapsed cached written reasoning');
      }
    }
    return {...chatCopy(c), project:c.project, memory:text(c.memory,16000)};
  });
  const skills = array(data.skills,1000).map(s=>{
    fields(s,'name body');
    return {name:text(s.name,256,true),body:text(s.body,65536,true)};
  });
  const accounts = array(data.accounts,5000).map(a=>{
    fields(a,modelFields);
    return profile(a);
  });
  const mcp = [...new Set(array(data.mcp,128).map(address))];
  return {kind:data.kind,version:1,projects,chats,memory:text(data.memory,120000),
    instructions:text(data.instructions,8000),skills,accounts,theme:data.theme,locale:data.locale,mcp,...(data.browser===undefined?{}:{browser:library(data.browser)})};
}
function savedList(key) {
  const list = JSON.parse(localStorage.getItem(key) || '[]');
  check(Array.isArray(list));
  return list;
}
function safe(items, convert) {
  const result = [];
  for (const item of items) {
    try { result.push(convert(item)); } catch { /* Skip nonportable local metadata. */ }
  }
  return result;
}

export async function snapshotProfile() {
  const db = await storage();
  let rows;
  try {rows = await transact(db,s=>s.getAll(),'readonly');} finally {db.close();}
  const context = rows.find(r=>r.id==='context') ?? {};
  const accounts = rows.find(r=>r.id==='accounts')?.accounts ?? [];
  const projects = rows.filter(r=>r.kind==='project');
  const indices = new Map(projects.map((p,i)=>[p.id,i]));
  const theme = rows.find(r=>r.id==='theme')?.dark;
  const locale = localStorage.getItem(localeKey);
  // Build from an allowlist. No source IDs, authentication, active routes,
  // tool actions, installed code, review queue or selection state cross over.
  const data = validate({
    kind:'mygent-profile',version:1,
    projects:projects.map(p=>({name:p.name,memory:p.memory||''})),
    chats:rows.filter(r=>Array.isArray(r.messages)).map(c=>({
      ...chatCopy(c),project:indices.get(c.projectId) ?? null,memory:c.memory||'',
    })),
    memory:[context.memory,...savedList('mygent.facts.v1')].filter(v=>typeof v==='string' && v).join('\n'),
    instructions:context.instructions || '',
    skills:(context.skills || []).map(({name,body})=>({name,body})),
    accounts:safe(accounts.filter(a=>!a.oauth && api.has(a.provider)),profile),
    theme:typeof theme === 'boolean' ? theme ? 'dark':'light' : null,
    locale:locales.has(locale)?locale:null,
    mcp:safe(savedList(mcpKey),address),
    ...await portableLibrary(),
  });
  bounded(data);
  return data;
}

// Run the merge against the latest state inside a single read/write transaction.
// Nothing is written by previewProfile, including when a transfer is declined.
async function write(change) {
  const db = await storage();
  try {
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('entries','readwrite'), store=tx.objectStore('entries');
      const req=store.getAll();
      let failure;
      req.onsuccess=()=>{
        try {change(store,req.result);}
        catch (error) { failure=error; tx.abort(); }
      };
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(failure || tx.error);
    });
  } finally {db.close();}
}
const contextDefault = () => ({id:'context',memory:'',instructions:'',skills:[],skill:''});
const signature = value => JSON.stringify(value);
const reviewKind = 'profile-review';

function merge(store, rows, data, marker) {
  const current = new Map(rows.map(r=>[r.id,r]));
  if (current.has(marker)) return;
  const pending = rows.filter(r=>r.kind===reviewKind);
  const context = current.get('context') ?? contextDefault();
  function stage(target, field, value, label) {
    if (!value || target[field]===value || pending.some(p=>p.target===target.id && p.field===field && p.value===value)) return;
    const item = {kind:reviewKind,id:uid(),target:target.id,field,value,label};
    store.add(item,item.id);
    pending.push(item);
  }
  const projects = rows.filter(r=>r.kind==='project');
  const mapped = data.projects.map(p=>{
    const index = projects.findIndex(r=>r.name===p.name && ((r.memory||'')===p.memory ||
      pending.some(n=>n.target===r.id && n.value===p.memory)));
    if (index>=0) return projects.splice(index,1)[0].id;
    const copy = {id:uid(),kind:'project',name:p.name};
    store.add(copy,copy.id);
    stage(copy,'memory',p.memory,'Project · '+p.name);
    return copy.id;
  });
  const chatKey = (chat,projectId) => signature([chatCopy(chat),projectId||'']);
  const seen = new Map(rows.filter(r=>Array.isArray(r.messages)).map(r=>[chatKey(r,r.projectId),r]));
  for (const chat of data.chats) {
    const projectId = chat.project===null ? '' : mapped[chat.project];
    const key = chatKey(chat,projectId);
    if (!seen.has(key)) {
      const copy = {...chatCopy(chat),id:uid(),restored:true,projectId};
      store.add(copy,copy.id);
      seen.set(key,copy);
    }
    stage(seen.get(key),'memory',chat.memory,'Chat · '+chat.title);
  }
  stage(context,'memory',data.memory,'All chats');
  stage(context,'instructions',data.instructions,'Shared instructions');
  const skills = new Set(context.skills.map(({name,body})=>signature({name,body})));
  for (const item of data.skills) {
    if (skills.has(signature(item))) continue;
    context.skills.push({...item,id:uid()});
    skills.add(signature(item));
  }
  if (data.skills.length || pending.some(p=>p.target==='context')) store.put(context,context.id);
  if (data.accounts.length) {
    const accounts = current.get('accounts') ?? {id:'accounts',accounts:[]};
    const existing = new Set(safe(accounts.accounts.filter(a=>!a.oauth),a=>signature(profile(a))));
    for (const account of data.accounts) {
      if (existing.has(signature(account))) continue;
      accounts.accounts.push({...account,id:uid(),enabled:false,fallback:false});
      existing.add(signature(account));
    }
    store.put(accounts,'accounts');
  }
  if (data.theme && !current.has('theme')) store.add({id:'theme',dark:data.theme==='dark'},'theme');
  store.add({id:marker},marker);
}

export async function previewProfile(input) {
  const data = validate(JSON.parse(bounded(input)));
  const hash = await crypto.subtle.digest('SHA-256',encoder.encode(bounded(data)));
  const marker = 'profile-import-' + Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  const summary = [
    data.projects.length+' projects, '+data.chats.length+' archived chats, '+data.skills.length+' inactive skills.',
    data.accounts.length+' disabled API profiles, '+data.mcp.length+' disconnected MCP addresses.',
    'Notes and instructions require separate review. Existing settings are kept. Identical imports are skipped.',
    ...(data.browser?[data.browser.bookmarks.length+' browser bookmarks and search preferences · desktop review required.']:[]),
  ].join('\n');
  return {summary, async apply() {
    await write((store,rows)=>merge(store,rows,data,marker));
    await receiveLibrary(data.browser);
    try {
      if (data.mcp.length) {
        const saved = savedList(mcpKey);
        const existing = new Set(safe(saved,address));
        const added = data.mcp.filter(url=>!existing.has(url));
        if (added.length) localStorage.setItem(mcpKey,JSON.stringify([...saved,...added]));
      }
      if (data.locale && !localStorage.getItem(localeKey)) localStorage.setItem(localeKey,data.locale);
    } catch {
      throw Error('Workspace saved. Browser preferences could not be saved. Free space and import again.');
    }
  }};
}

export async function mountReview(root) {
  const box = document.createElement('section');
  box.className='hub-section';
  const heading = document.createElement('h3');
  heading.textContent='Review imported notes and instructions';
  box.append(heading);
  const db=await storage();
  let items;
  try {items=(await transact(db,s=>s.getAll(),'readonly')).filter(r=>r.kind===reviewKind);}
  finally {db.close();}
  if (!items.length) return;
  const info=document.createElement('p');
  info.textContent='Only append trusted text. It may be included in future model requests. Skills stay inactive until selected in Skills.';
  box.append(info);
  for (const item of items) {
    const row=document.createElement('details'), title=document.createElement('summary');
    const body=document.createElement('pre'), status=document.createElement('small');
    title.textContent=item.label;
    body.textContent=item.value;
    row.append(title,body,status);
    for (const append of [true,false]) {
      const button=document.createElement('button');
      button.textContent=append?'Append and reload':'Discard';
      button.onclick=async()=>{
        if (append && !confirm('Append this text to '+item.label+' and reload? Save drafts first.')) return;
        try {
          await write((store,rows)=>{
            if (!rows.some(r=>r.id===item.id && r.kind===reviewKind)) return;
            if (append) {
              const target=rows.find(r=>r.id===item.target);
              if (!target) throw Error('The destination no longer exists.');
              const value=[target[item.field],item.value].filter(Boolean).join('\n');
              if (value.length>(item.field==='memory'?16000:8000)) throw Error('Too long to append. Copy the relevant lines manually.');
              store.put({...target,[item.field]:value},target.id);
            }
            store.delete(item.id);
          });
          row.remove();
          if (!box.querySelector('details')) box.remove();
          if (append) location.reload();
        } catch(error) {status.textContent=error.message;}
      };
      row.append(button);
    }
    box.append(row);
  }
  root.append(box);
}
