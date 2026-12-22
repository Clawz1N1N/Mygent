import {b64,un64} from './backup.js'
const workspaceFormat='mygent-workspace-v1'
/** Transports for explicit transfers and opt-in session-only schedules. */
export const cloudTargets = [
  { id: 'google', label: 'Google Drive', hint: 'ID файлу для читання або заміни. Залиште порожнім для нового файлу. Потрібен токен Google Drive.' },
  { id: 'onedrive', label: 'OneDrive', hint: 'Токен Microsoft Graph. Файл у корені диска, URL залиште порожнім.' },
  { id: 'dropbox', label: 'Dropbox', hint: 'Токен Dropbox. Файл у корені доступної теки, URL залиште порожнім.' },
  { id: 'webdav', label: 'WebDAV', hint: 'Повна адреса файлу. За потреби вкажіть токен Bearer або Basic із префіксом.' },
  { id: 's3', label: 'S3', hint: 'Підписана HTTPS-адреса для однієї операції PUT або GET. Залиште токен порожнім.' },
  { id: 'custom', label: 'Власне сховище / NAS', hint: 'Повна адреса файлу для PUT і GET, за потреби токен Bearer.' },
];

const limit = 8 * 1024 * 1024;
class CloudError extends Error {}

function checkedArchive(text,formats=['mygent-archive-v1',workspaceFormat]) {
  if (typeof text !== 'string' || text.length > limit || new TextEncoder().encode(text).length > limit) {
    throw new CloudError('Потрібна зашифрована копія розміром до 8 МіБ.');
  }
  let archive;
  try { archive = JSON.parse(text); } catch {}
  if (!formats.includes(archive?.format) || Object.keys(archive).length !== 4 ||
      !['salt', 'iv', 'ciphertext'].every(name =>
        typeof archive[name] === 'string' && /^[a-zA-Z0-9+/]+={0,2}$/.test(archive[name])) ||
      !/^[a-zA-Z0-9+/]{22}==$/.test(archive.salt) || archive.iv.length !== 16 ||
      archive.ciphertext.length < 24 || archive.ciphertext.length % 4 !== 0) {
    throw new CloudError('Невірний формат зашифрованої копії Mygent.');
  }
  // A parsed, reserialized object cannot carry extra plaintext fields via duplicate JSON keys.
  return JSON.stringify(archive);
}

function checkedUrl(value, localAllowed = false) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new CloudError('Вкажіть повну адресу файлу.'); }
  const local = localAllowed && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  if ((parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) ||
      parsed.username || parsed.password || parsed.hash || parsed.pathname === '/') {
    throw new CloudError('Вкажіть HTTPS-адресу файлу без логіна, пароля та фрагмента.');
  }
  return parsed;
}

async function read(response, max = limit) {
  if (Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    throw new CloudError('Завелика відповідь сховища.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.length;
      if (bytes > max) throw new CloudError('Завелика відповідь сховища.');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function retryDelay(header,now=Date.now()){
  if(!header)return 0
  const delay=/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-now
  return Number.isFinite(delay)?Math.max(0,delay):0
}

async function send(url, method, headers, body, signal) {
  const response = await fetch(url, {
    method, headers, body, signal, redirect: 'error', referrerPolicy: 'no-referrer',
    credentials: 'omit', cache: 'no-store',
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new CloudError('Сховище повернуло HTTP ' + response.status + '. Перевірте адресу та права.'),{status:response.status,retryMs:retryDelay(response.headers.get('Retry-After'))});
  }
  return response;
}

async function googleDrive(id, upload, filename, body, auth, signal, folder) {
  if ((id || !upload) && !/^[\w-]{1,256}$/.test(id)) throw new CloudError('Вкажіть ID файлу Google Drive.');
  const root = 'https://www.googleapis.com';
  if (!upload) return send(root + '/drive/v3/files/' + id + '?alt=media', 'GET', auth, undefined, signal);
  const path = '/upload/drive/v3/files' + (id ? '/' + id : '');
  const metadata = JSON.stringify(id ? {} : { name: filename,parents:folder?[folder]:undefined });
  // Resumable protocol accepts the entire archive in one PUT, including files above 5 MB.
  const session = await send(root + path + '?uploadType=resumable&fields='+(folder?'id,version':'id'), id ? 'PATCH' : 'POST',
    { ...auth, 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'application/json' },
    metadata, signal);
  const location = session.headers.get('location');
  if (!location) throw new CloudError('Google Drive не надав адресу завантаження. Перевірте CORS.');
  const destination = checkedUrl(location);
  if (destination.origin !== root || !destination.pathname.startsWith('/upload/drive/')) {
    throw new CloudError('Неочікувана адреса завантаження Google Drive.');
  }
  const result = await send(destination.href, 'PUT', { ...auth, 'Content-Type': 'application/json' }, body, signal);
  const data = JSON.parse(await read(result, 65536));
  if (typeof data.id !== 'string' || !/^[\w-]{1,256}$/.test(data.id)) throw new CloudError('Немає ID файлу Google Drive.');
  return folder?{id:data.id,revision:String(data.version||'')}:'Збережено в Google Drive. ID файлу — ' + data.id;
}

async function oneDrive(upload, filename, body, auth, signal, folder=false,revision) {
  const path = 'https://graph.microsoft.com/v1.0/me/drive/root:/' + (folder?'Mygent/':'') + encodeURIComponent(filename);
  if (upload) return send(path + ':/content', 'PUT', { ...auth, 'Content-Type': 'application/json', ...(revision?{'If-Match':revision}:folder?{'If-None-Match':'*'}:{}) }, body, signal);
  // Graph /content redirects. Get a short-lived file URL explicitly and omit the Graph credential.
  const meta = await send(path + '?$select=id,@microsoft.graph.downloadUrl', 'GET', auth, undefined, signal);
  const data = JSON.parse(await read(meta, 65536));
  const destination = checkedUrl(data['@microsoft.graph.downloadUrl']);
  if (destination.port || !['.1drv.com', '.sharepoint.com', '.onedrive.live.com', '.storage.live.com']
    .some(suffix => destination.hostname.endsWith(suffix))) {
    throw new CloudError('Неочікувана адреса завантаження OneDrive.');
  }
  return send(destination.href, 'GET', {}, undefined, signal);
}

function dropbox(upload, filename, body, auth, signal, revision) {
  const path = '/' + filename;
  const args = JSON.stringify(upload ? { path, mode: revision===undefined?'overwrite':revision?{'.tag':'update',update:revision}:'add' } : { path })
    .replace(/[^\x20-\x7e]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
  const headers = { ...auth, 'Dropbox-API-Arg': args };
  if (upload) headers['Content-Type'] = 'application/octet-stream';
  return send('https://content.dropboxapi.com/2/files/' + (upload ? 'upload' : 'download'),
    'POST', headers, body, signal);
}

export async function transfer({ target, action, url = '', token = '', filename = 'mygent.json', body, signal }) {
  try {
    signal?.throwIfAborted();
    if (!cloudTargets.some(t => t.id === target) || !['put', 'get'].includes(action)) {
      throw new CloudError('Виберіть сховище та операцію.');
    }
    if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,180}$/u.test(filename) || /[. ]$/.test(filename)) {
      throw new CloudError('Вкажіть назву файлу без шляху.');
    }
    token = token.trim();
    url = url.trim();
    if (['google', 'onedrive', 'dropbox'].includes(target) && !token) throw new CloudError('Потрібен токен сховища.');
    if (url && ['onedrive', 'dropbox'].includes(target)) throw new CloudError('Залиште адресу порожньою.');
    if (target === 's3' && token) throw new CloudError('Для підписаної адреси S3 не передавайте токен.');
    const upload = action === 'put';
    const data = upload ? checkedArchive(body) : undefined;
    const auth = {};
    if (token) {
      const prefixed = /^Bearer /i.test(token) || (target === 'webdav' && /^Basic /i.test(token));
      auth.Authorization = prefixed ? token : 'Bearer ' + token;
    }
    let response;
    switch (target) {
      case 'google':
        response = await googleDrive(url, upload, filename, data, auth, signal);
        if (upload) return response;
        break;
      case 'onedrive':
        response = await oneDrive(upload, filename, data, auth, signal);
        break;
      case 'dropbox':
        response = await dropbox(upload, filename, data, auth, signal);
        break;
      default: {
        const endpoint = checkedUrl(url, target !== 's3');
        if (upload) auth['Content-Type'] = 'application/json';
        response = await send(endpoint.href, upload ? 'PUT' : 'GET', auth, data, signal);
      }
    }
    if (!upload) {
      const raw = await read(response);
      checkedArchive(raw);
      return raw;
    }
    await response.body?.cancel();
    return 'Зашифровану копію збережено.';
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof CloudError) throw error;
    throw new CloudError('Не вдалося передати копію. Перевірте з’єднання, CORS та відповідь сховища.');
  }
}

// Same PBKDF2 parameters as chat archives. A distinct authenticated format
// prevents a workspace from being restored as a chat-only archive or vice versa.
const utf8=new TextEncoder()
const aad=utf8.encode(workspaceFormat)
async function materialFor(password){
  if(typeof password!=='string'||password.length<12)throw Error('Use a passphrase of at least 12 characters.')
  return crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveKey'])
}
async function archiveKey(material,salt,usage){
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},material,
    {name:'AES-GCM',length:256},false,[usage])
}
async function seal(raw,material,format=workspaceFormat){
  const salt=crypto.getRandomValues(new Uint8Array(16))
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const key=await archiveKey(material,salt,'encrypt')
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:utf8.encode(format)},key,raw)
  return checkedArchive(JSON.stringify({format,salt:b64(salt),iv:b64(iv),ciphertext:b64(new Uint8Array(encrypted))}),[format])
}

export {send,read,checkedUrl,checkedArchive,googleDrive,oneDrive,dropbox,seal,materialFor,archiveKey}

export async function reviewWorkspaceArchive(input,password){
  const archive=JSON.parse(checkedArchive(input))
  if(archive.format!==workspaceFormat)throw Error('This is a chat backup. Use the chat restore controls.')
  const material=await materialFor(password)
  const key=await archiveKey(material,un64(archive.salt),'decrypt')
  let data
  try{
    const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(archive.iv),additionalData:aad},key,un64(archive.ciphertext))
    data=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(raw))
  }catch{throw Error('The passphrase is incorrect or the archive is damaged.')}
  const {previewProfile}=await import('./profile-sync.js')
  return previewProfile(data)
}

// Only the pre-existing portable allowlist can supply the plaintext. Never
// enumerate application storage, OAuth sessions, filesystem roots or drafts.
async function profileBytes(){
  const {snapshotProfile}=await import('./profile-sync.js')
  return utf8.encode(JSON.stringify(await snapshotProfile()))
}

export async function saveWorkspaceArchive(password){
  return seal(await profileBytes(),await materialFor(password))
}

export function mountWorkspaceBackup({box,root,pass,target,url,token,backupLog}){
  const add=(parent,tag,text)=>{
    const el=document.createElement(tag)
    if(text)el.textContent=text
    parent.append(el)
    return el
  }
  const panel=add(box,'details')
  const heading=add(panel,'summary','Workspace backup and schedule')
  add(panel,'p','Uses the archive password and storage fields above. Includes saved chats, projects, notes, instructions, skills, portable API settings and MCP addresses. Excludes files, local models, keys, login sessions and drafts. Chats and notes may themselves contain sensitive text.')
  if(window.mygentDesktop?.browserLibrary){
    const label=add(panel,'label','Include public HTTPS bookmarks and search settings in device transfers and encrypted workspace backups. Excludes URLs with queries, sign-ins, cookies and passwords.');
    const sync=document.createElement('input');
    sync.type='checkbox';
    sync.checked=localStorage.getItem('mygent.syncBookmarks')==='1';
    sync.onchange=()=>localStorage.setItem('mygent.syncBookmarks',sync.checked?'1':'0');
    label.prepend(sync);
  }
  add(panel,'p','Use a separate destination from the chat backup. OneDrive and Dropbox use mygent-workspace.json. Google Drive needs a file ID for scheduled updates. For S3 use separate signed PUT and GET links.')
  const every=add(add(panel,'label','Upload when data changes'),'select')
  for(const [id,label] of [['turn','After completed turns'],['5','Every five minutes'],['15','Every fifteen minutes'],['60','Hourly'],['both','After turns and every fifteen minutes']])
    add(every,'option',label).value=id
  add(panel,'p','Starting uploads immediately and keeps this destination, access token and a non-exportable encryption key in memory for this tab. Closing or reloading ends the schedule. The OS may suspend background work. Stop before changing destinations.')
  const controls=add(panel,'div')
  const status=add(panel,'output','Automatic backups off')
  status.setAttribute('role','status')
  const report=message=>{status.textContent=message}
  const button=(label,fn)=>{
    const el=add(controls,'button',label)
    el.type='button'
    el.onclick=()=>fn()
    return el
  }
  let session=null,manual=null
  const start=button('Start automatic backup',()=>begin(true))
  const stopButton=button('Stop automatic backup',()=>stop())
  const once=button('Upload workspace',()=>begin(false))
  const restore=button('Review cloud workspace',()=>readCloud())
  function draw(){
    const active=!!session||!!manual
    start.disabled=once.disabled=restore.disabled=every.disabled=active
    target.disabled=url.disabled=token.disabled=active
    heading.textContent='Workspace backup and schedule'+(session?.scheduled?' · '+session.label+' · active':'')
    stopButton.hidden=!session
  }
  function options(){
    return {target:target.value,url:url.value.trim(),token:token.value.trim(),filename:'mygent-workspace.json'}
  }
  function clear(){
    token.value=pass.value=''
    if(target.value==='s3')url.value=''
  }
  function stop(message='Automatic backups off'){
    const s=session
    if(!s)return
    session=null
    clearTimeout(s.after)
    clearInterval(s.timer)
    s.controller?.abort()
    s.config=null
    s.material=null
    draw()
    report(message)
  }
  function enqueue(){
    const s=session
    if(!s||!s.scheduled||!['turn','both'].includes(s.frequency))return
    clearTimeout(s.after)
    s.after=setTimeout(()=>run(s),8000)
  }
  async function run(s){
    if(!s||session!==s)return
    if(s.controller){s.queued=true;return}
    const controller=s.controller=new AbortController()
    const signal=controller.signal
    const timeout=setTimeout(()=>controller.abort(),90000)
    try{
      const raw=await profileBytes()
      signal.throwIfAborted()
      const fingerprint=b64(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)))
      if(s.last===fingerprint)return
      const body=await seal(raw,s.material)
      signal.throwIfAborted()
      if(session!==s)return
      report('Uploading encrypted workspace to '+s.label+'…')
      const result=await transfer({...s.config,action:'put',body,signal})
      if(session!==s)return
      s.last=fingerprint
      backupLog('Workspace · '+s.label)
      const msg=s.label+' · '+new Date().toLocaleString()+' · '+result
      if(s.scheduled)report('Automatic backup active · '+msg)
      else stop(msg)
    }catch(error){
      if(session===s)stop('Backup stopped · '+(signal.aborted?'Transfer timed out.':error.message))
    }finally{
      clearTimeout(timeout)
      s.controller=null
      if(s.queued&&session===s){s.queued=false;queueMicrotask(()=>run(s))}
    }
  }
  async function begin(scheduled){
    if(session||manual)return
    const config=options()
    const label=cloudTargets.find(t=>t.id===config.target).label
    const frequency=every.value
    const cadence=every.selectedOptions[0].textContent
    let destination
    try{
      if(config.target==='google'){
        if(scheduled&&!config.url)throw Error('Upload a workspace once first, then enter its Google Drive ID.')
        destination=config.url||'new file'
      }else if(['onedrive','dropbox'].includes(config.target))destination=config.filename
      else destination=checkedUrl(config.url,config.target!=='s3').origin+' · selected file'
    }catch(error){report(error.message);return}
    if(!confirm((scheduled?'Start automatic encrypted backups in this tab? '+cadence+'.':'Upload an encrypted workspace now?')+
      '\n'+label+' · '+destination+'\nThis can replace the selected file. Include all saved chats, projects, notes, skills, instructions and portable settings?'))return
    const s=session={scheduled,frequency,label,config}
    draw()
    try{
      const key=materialFor(pass.value)
      clear()
      const material=await key
      if(session!==s)return
      s.material=material
      if(scheduled&&frequency!=='turn')
        s.timer=setInterval(()=>run(s),60000*(frequency==='both'?15:Number(frequency)))
      await run(s)
    }catch(error){if(session===s)stop(error.message)}
  }
  async function readCloud(){
    if(session||manual)return
    const config=options()
    const password=pass.value
    if(password.length<12){report('Enter the original archive password.');return}
    manual=new AbortController()
    const {signal}=manual
    const timeout=setTimeout(()=>manual?.abort(),60000)
    draw();clear()
    try{
      report('Reading encrypted workspace…')
      const input=await transfer({...config,action:'get',signal})
      const preview=await reviewWorkspaceArchive(input,password)
      signal.throwIfAborted()
      if(!confirm(preview.summary+'\nMerge this workspace as local copies?')){report('Import cancelled');return}
      await preview.apply()
      report('Imported. Save drafts and reload to review imported notes and instructions.')
      if(confirm('Reload now? Save any unsent work first. Live connections will close.'))location.reload()
    }catch(error){report(signal.aborted?'Read cancelled or timed out.':error.message)}
    finally{clearTimeout(timeout);manual=null;draw()}
  }
  draw()
  window.addEventListener('mygent:browser-library',enqueue)
  window.addEventListener('mygent:turn-complete',enqueue)
  window.addEventListener('pagehide',()=>{stop();manual?.abort();clear()})
  root.addEventListener('hide-hub',()=>manual?.abort())
  return ()=>!!session||!!manual
}
