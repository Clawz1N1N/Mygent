import {folder,folderOptions,pack,unpack,fingerprint} from './chat-cloud.js'
import {snapshot,restore,transact,uid} from './store.js'
import {projectDisk,resolvePath} from './file-tools.js'
import {portableSettings,reviewSettings,stageAgents} from './profiles.js'

const settingsId='0'.repeat(32)

const calls=new WeakMap()
const bytes=value=>new TextEncoder().encode(value)
export function trackPrompt(signal,history){
  calls.get(signal)?.('prompt',history)
}
export function recordAction(signal,request,output){
  calls.get(signal)?.('action',{request,output})
}

// Device-only IndexedDB. Remembering access explicitly trusts this browser profile.
// The non-exportable key can be used by this origin. Never export it or its wrapped values.
function vault(action,value){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('mygent.checkpoint-access',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('vault')
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('vault',action==='get'?'readonly':'readwrite')
      const store=tx.objectStore('vault')
      const op=action==='put'?store.put(value,'service'):store[action]('service')
      tx.oncomplete=()=>{db.close();resolve(op.result)}
      tx.onabort=()=>{db.close();reject(tx.error)}
    }
  })
}
async function remember(config){
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes(JSON.stringify(config)))
  await vault('put',{key,iv,data})
}

async function projectFiles(project){
  const disk=await projectDisk(project),files=[]
  let budget=5*1024*1024,count=0
  async function visit(dir){
    for(const name of await disk.list(dir)){
      if(++count>500)throw Error('Over 500 project entries. Reduce the project or disable file backup.')
      const path=resolvePath(dir,name)
      if(name.endsWith('/'))await visit(path)
      else{
        const text=await disk.read(path)
        if((budget-=bytes(text).length)<0)throw Error('Project text exceeds 5 MiB.')
        files.push({path,text})
      }
    }
  }
  await visit('/')
  return files
}

export function review(data,id){
  if(data?.id!==id||data.version!==1||!Number.isSafeInteger(data.time)||typeof data.project!=='string'||
    !Array.isArray(data.events)||!Array.isArray(data.files)||data.files.length>500||
    !['running','complete','interrupted','saved'].includes(data.phase))throw Error('Invalid checkpoint.')
  const [chat]=restore({version:1,chats:[data.chat]})
  const paths=new Set()
  let total=0
  const files=data.files.map(({path,text})=>{
    if(typeof path!=='string'||path==='/'||path!==resolvePath('/',path)||paths.has(path)||
       typeof text!=='string'||text.includes('\0')||bytes(text).length>1048576||
       (total+=bytes(text).length)>5242880)throw Error('Invalid project files.')
    paths.add(path)
    return {path,text}
  })
  return {chat,files,project:data.project.slice(0,96),events:data.events,time:data.time,phase:data.phase}
}

async function importCopy(db,projects,chats,item,includeFiles){
  const id=uid()
  const project={kind:'project',id,name:(item.project||item.chat.title||'Chat').slice(0,80)+' · restored'}
  const disk=await projectDisk(id)
  if(includeFiles){
    for(const {path,text} of item.files){
      await disk.folder(path.slice(0,path.lastIndexOf('/'))||'/',true)
      await disk.write(path,text)
    }
  }
  // Keep past instructions and recorded actions as inert, inspectable data, outside model history.
  const log=JSON.stringify(item.events,null,2)
  let part=1
  for(let off=0;off<log.length;){
    let end=Math.min(off+200000,log.length)
    if(/[\ud800-\udbff]/.test(log[end-1]))end--
    await disk.write('/history-'+id.slice(0,8)+'-'+(part++)+'.txt',log.slice(off,end))
    off=end
  }
  const chat={...item.chat,projectId:id}
  await transact(db,s=>{s.put(project,id);s.put(chat,chat.id)})
  chats.push(chat)
  projects.importCopy(project)
}

function indexKey(config){
  return config.target+' '+config.url
}

// A malformed remote payload may contain private metadata in parser errors.
function reason(e){
  if(e instanceof SyntaxError)return 'Invalid response from storage.'
  if(e instanceof TypeError)return 'Check the connection, storage settings and CORS.'
  return e.message
}

export function initChatBackup({db,projects,current,chats,idle,node,icon}){
  let session,connecting,view,noticeTimeout,pending,remembered=false,persist=Promise.resolve()
  const toggle=node('button')
  toggle.id='chatCheckpoint'
  toggle.setAttribute('role','switch')
  toggle.setAttribute('aria-label','Automatic chat backup')
  icon(toggle,'cloud')
  document.querySelector('#chatMemory').after(toggle)
  const notice=node('button',null,'cloudProgress')
  notice.hidden=true
  notice.setAttribute('aria-live','polite')
  notice.onclick=()=>{notice.hidden=true;document.querySelector('#backups').click()}
  document.body.append(notice)
  function report(message,keep=false){
    notice.textContent=message
    notice.hidden=false
    clearTimeout(noticeTimeout)
    if(!keep)noticeTimeout=setTimeout(()=>notice.hidden=true,6000)
    if(view)view.output.textContent=message
  }
  async function settings(s,restore){
    if(!idle()||session!==s||s.uploads||s.scanning||!s.folder)return
    if(s.until>Date.now()){report('Storage cooling down · '+Math.ceil((s.until-Date.now())/1000)+' s',true);return}
    const signal=AbortSignal.any([s.controller.signal,AbortSignal.timeout(60000)])
    const previous=s.config.seen[settingsId]
    const dir=s.folder
    s.uploads++
    try{
      const dark=document.documentElement.dataset.theme==='dark'
      let raw,item
      if(restore){
        raw=await dir.request(settingsId,undefined,signal)
        item=reviewSettings(await unpack(raw,dir.material))
        signal.throwIfAborted()
        if(!idle()||!confirm('Apply '+(item.dark?'dark':'light')+' theme and stage '+item.agents.length+' prompts for review? No agents will be activated.'))return
        if(item.agents.length)stageAgents(item.agents)
        if(dark!==item.dark)document.querySelector('#theme').click()
      }else{
        if(s.changes.has(settingsId))return
        item=portableSettings(dark)
        if(!confirm('Save the current theme and '+item.agents.length+' selected agent prompts to settings.json? This replaces the previous settings backup. Never include secrets.'))return
        if(previous?.content===await fingerprint(JSON.stringify(item))&&dir.entries.has(settingsId)){
          report('Settings already backed up.')
          return
        }
        raw=await pack(item,dir.material)
        signal.throwIfAborted()
        await dir.request(settingsId,raw,signal,previous?.hash)
      }
      signal.throwIfAborted()
      s.config.seen[settingsId]={hash:await fingerprint(raw),content:await fingerprint(JSON.stringify(item)),revision:dir.entries.get(settingsId)?.revision}
      s.changes.delete(settingsId)
      save(s)
      report(restore?'Theme applied. Review imported prompts under + → Agents & project rules.':'Settings backed up.')
    }catch(e){
      if(session!==s)return
      if(e.status===412)s.changes.set(settingsId,'')
      if(e.status===429||e.retryMs>0||e.status===507)s.until=Date.now()+Math.max(60000,e.retryMs||0)
      report('Settings · '+reason(e),true)
    }finally{
      s.uploads--
      draw()
      drain(s)
    }
  }
  function draw(){
    const chat=current()
    const on=chat?!!session?.config.pairs[chat.id]:!!pending
    toggle.hidden=document.querySelector('#chat').hidden
    toggle.setAttribute('aria-checked',String(on))
    toggle.title=on?'Stop automatic chat backup':'Enable automatic chat backup'
    if(!view)return
    view.connect.disabled=!!session||!!connecting
    view.stop.hidden=!session&&!connecting&&!remembered
    view.scan.hidden=!session
    view.scan.disabled=!!session?.scanning
    view.details.open=!!session||!!connecting||view.details.open
    view.list.replaceChildren()
    if(!session)return
    const active=session
    const changed=active.changes.has(settingsId)
    const saveSettings=node('button','Back up settings')
    saveSettings.id='saveCloudSettings'
    saveSettings.disabled=changed||active.scanning||!active.folder
    saveSettings.onclick=()=>settings(active,false)
    view.list.append(node('p','Settings include your theme and agent prompts you marked for cloud backup. Credentials, approvals and local models stay on this device.'),saveSettings)
    if(changed||active.folder?.entries.has(settingsId)){
      const review=node('button',changed?'Review changed settings':'Review settings')
      review.id='reviewCloudSettings'
      review.disabled=active.scanning
      review.onclick=()=>settings(active,true)
      view.list.append(review)
    }
    view.status.textContent=session.config.target+' · Mygent/ · '+Object.keys(session.config.pairs).length+' chats enabled'
    for(const [id,revision] of session.changes){
      if(id===settingsId)continue
      const button=node('button','Review '+id.slice(0,8))
      const s=session
      button.onclick=async()=>{
        if(!idle())return
        button.disabled=true
        try{
          const raw=await s.folder.request(id,undefined,AbortSignal.any([s.controller.signal,AbortSignal.timeout(60000)]))
          const item=review(await unpack(raw,s.folder.material),id)
          if(session!==s||!idle())return
          const summary=[item.project,item.chat.title,new Date(item.time).toLocaleString(),item.phase,
            item.chat.messages.length+' messages · '+item.events.length+' events · '+item.files.length+' files'].join('\n')
          if(!confirm(summary+'\nRestore as a separate project with an inert activity log? Existing chats stay unchanged.'))return
          const files=item.files.length&&confirm('Also restore these files into the new private workspace?\n'+item.files.slice(0,30).map(f=>f.path).join('\n')+(item.files.length>30?'\n…':''))
          await importCopy(db,projects,chats,item,files)
          if(session!==s)return
          // Fork an existing local writer so future edits preserve the remote change.
          for(const [chatId,pair] of Object.entries(s.config.pairs)){
            if(pair.key!==id)continue
            pair.key=uid()
            const w=s.work.get(chatId)
            if(w?.queued)void upload(s,w)
          }
          s.config.seen[id]={hash:await fingerprint(raw),revision}
          s.changes.delete(id)
          save(s);draw();report('Restored as a separate project.')
        }catch(e){if(session===s)report('Restore failed · '+reason(e))}
        finally{button.disabled=false}
      }
      view.list.append(button)
    }
  }
  function save(s){
    if(!s.config.remember)return
    remembered=true
    persist=persist.then(()=>session===s&&remember(s.config)).catch(()=>report('Could not save cloud preferences.'))
  }
  function stop(forget=true){
    const s=session
    clearTimeout(session?.resume)
    session=null
    pending=null
    connecting?.abort()
    connecting=null
    if(s){
      s.controller.abort()
      for(const w of s.work.values()){clearTimeout(w.retry);w.ctrl?.abort()}
    }
    if(forget){
      remembered=false
      persist=persist.then(()=>vault('delete')).catch(()=>{remembered=true;draw();report('Could not clear remembered access.')})
    }
    if(view)view.status.textContent=''
    draw()
  }
  async function scan(s){
    if(s.scanning||s.uploads)return
    if(s.until>Date.now()){report('Storage cooling down · '+Math.ceil((s.until-Date.now())/1000)+' s',true);return}
    s.scanning=true
    draw()
    const signal=AbortSignal.any([s.controller.signal,AbortSignal.timeout(120000)])
    try{
      report('Checking Mygent backups…',true)
      const dir=await folder(s.config,signal)
      let i=0
      const changes=new Map()
      for(const [id,{revision}] of dir.entries){
        report('Checking cloud backups · '+(++i)+' / '+dir.entries.size,true)
        const seen=s.config.seen[id]
        if(seen&&revision&&seen.revision===revision)continue
        if(seen&&await fingerprint(await dir.request(id,undefined,signal))===seen.hash){
          seen.revision=revision
          continue
        }
        changes.set(id,revision)
      }
      if(session!==s)return
      s.folder=dir
      s.changes=changes
      save(s)
      report(changes.size?changes.size+' cloud changes · Review':'Cloud checked · no changes',changes.size>0)
    }catch(e){
      if(session===s){
        if(!s.folder)stop(false)
        report('Cloud check failed · '+reason(e),true)
      }
    }finally{
      s.scanning=false
      draw()
      drain(s)
    }
  }
  async function connect(config){
    if(session||connecting)return
    folderOptions(config)
    const controller=connecting=new AbortController()
    const s=session={config,controller,work:new Map(),uploads:0,changes:new Map()}
    await scan(s)
    if(connecting===controller)connecting=null
    draw()
  }
  toggle.onclick=()=>{
    const s=session,chat=current()
    if(!s?.folder){
      document.querySelector('#backups').onclick().then(()=>{if(view)view.details.open=true})
      report('Connect a Mygent cloud folder first.')
      return
    }
    if(!chat&&pending){pending=null;draw();return}
    if(chat&&s.config.pairs[chat.id]){
      delete s.config.pairs[chat.id]
      clearTimeout(s.work.get(chat.id)?.retry)
      s.work.get(chat.id)?.ctrl?.abort()
      s.work.delete(chat.id)
      report('Backups off for this chat. Existing copies remain in storage.')
    }else{
      if(!idle())return
      if(!confirm('Back up this chat to '+indexKey(s.config)+' · Mygent/? Messages, prompts, model responses, actions and attached text can contain sensitive data. Encrypted checkpoints upload during work and when it ends.'))return
      const projectId=chat?.projectId||projects.draft()
      const project=projectId&&confirm('Include ALL text files in this private Mygent project, including files from other chats? Never include secrets. External folders are excluded.')?projectId:''
      if(chat){
        s.config.pairs[chat.id]={key:uid(),project}
        queue(chat,'saved')
      }else pending={key:uid(),project}
    }
    save(s);draw()
  }
  function getWork(chat){
    const s=session,pair=s?.config.pairs[chat?.id]
    if(!pair)return
    let w=s.work.get(chat.id)
    if(!w){
      w={pair,chat,events:[],phase:'saved',prior:[],loaded:false}
      s.work.set(chat.id,w)
    }
    return w
  }
  function queue(chat,phase){
    const w=getWork(chat)
    if(!w)return
    w.phase=phase
    w.queued=true
    if(!w.ctrl)drain(session)
  }
  // All chats share a provider budget. Coalesce in-flight work and move the
  // last writer behind other pending chats so a long stream cannot starve them.
  function drain(s){
    if(session!==s||s.scanning||s.uploads||!s.folder)return
    clearTimeout(s.resume)
    if(s.until>Date.now()){
      s.resume=setTimeout(()=>drain(s),Math.min(s.until-Date.now(),2147483647))
      return
    }
    for(const [id,w] of s.work){
      if(!w.queued||s.changes.has(w.pair.key)||!chats.includes(w.chat))continue
      s.work.delete(id)
      s.work.set(id,w)
      void upload(s,w)
      return
    }
  }
  async function upload(s,w){
    const {key,project}=w.pair
    if(s.uploads||s.until>Date.now()){drain(s);return}
    if(w.ctrl||s.scanning||session!==s||s.work.get(w.chat.id)!==w||!chats.includes(w.chat))return
    if(s.changes.has(key)){report('Cloud changed. Review the remote copy before resuming.',true);return}
    w.queued=false
    s.uploads++
    w.ctrl=new AbortController()
    const signal=AbortSignal.any([w.ctrl.signal,s.controller.signal,AbortSignal.timeout(120000)])
    try{
      // A short inference can finish while the previous session log is still
      // downloading. Freeze this boundary before any asynchronous reads.
      const phase=w.phase,events=w.events.slice()
      const chat=snapshot([w.chat]).chats[0]
      if(phase==='running'&&w.reply?.content)chat.messages.push({role:'assistant',content:w.reply.content,interrupted:true})
      if(!w.loaded&&s.folder.entries.has(key)){
        const previousRaw=await s.folder.request(key,undefined,signal)
        if(s.config.seen[key]?.hash!==await fingerprint(previousRaw)){
          report('Cloud changed. Review the remote copy before resuming.',true)
          s.changes.set(key,'')
          w.queued=true
          draw()
          return
        }
        const previous=review(await unpack(previousRaw,s.folder.material),key)
        w.prior=previous.events
      }
      w.loaded=true
      const files=project&&project===w.chat.projectId?await projectFiles(project):[]
      signal.throwIfAborted()
      const data={id:key,version:1,chat,phase,project:projects.nameOf(w.chat.projectId),files,events:w.prior.concat(events)}
      // Avoid deriving a new key and PUTing an identical snapshot during a long wait.
      const contentHash=await fingerprint(JSON.stringify(data))
      if(w.lastUpload===contentHash)return
      const raw=await pack({...data,time:Date.now()},s.folder.material)
      const hash=await fingerprint(raw)
      signal.throwIfAborted()
      if(!chats.includes(w.chat))return
      report('Backing up · '+phase+' · '+Math.ceil(raw.length/1024)+' KiB')
      await s.folder.request(key,raw,signal,s.config.seen[key]?.hash)
      signal.throwIfAborted()
      w.attempts=0
      w.lastUpload=contentHash
      s.config.seen[key]={hash,revision:s.folder.entries.get(key)?.revision}
      save(s)
      view?.backupLog('Chat · '+s.config.target+' · '+phase)
      const free=s.folder.available
      report('Chat backed up'+(free===null?' · capacity unknown':' · ~'+Math.floor(free/1048576)+' MiB free')+' · '+phase)
    }catch(e){
      if(session===s&&!w.ctrl.signal.aborted){
        const temporary=e instanceof TypeError||(e.status>=500&&e.status!==507)||e.status===429||e.retryMs>0||signal.aborted
        if(e.status===412){
          report('Cloud changed. Review the remote copy before resuming.',true)
          s.changes.set(key,'')
          w.queued=true
          draw()
        }else if(temporary){
          w.attempts=(w.attempts||0)+1
          const delay=Math.max(e.retryMs||0,Math.ceil((1+Math.random())*5000*2**Math.min(6,w.attempts-1)))
          s.until=Date.now()+delay
          w.queued=w.queued||w.attempts<=3
          report(w.queued?'Chat backup interrupted · retry in '+Math.ceil(delay/1000)+' s':'Backup paused · '+reason(e),true)
        }else{
          if(e.status===507)s.until=Date.now()+60000
          report('Chat backup failed · '+reason(e),true)
        }
      }
    }finally{
      w.ctrl=null
      s.uploads--
      drain(s)
    }
  }

  function turn(chat,reply,signal,attachments){
    if(pending&&session){
      session.config.pairs[chat.id]=pending
      pending=null
      save(session);draw()
    }
    const w=getWork(chat)
    if(!w)return
    w.reply=reply
    let active=true
    function log(type,content){
      if(!active||session?.work.get(chat.id)!==w)return
      const last=w.events.at(-1)
      if(type==='status'&&type===last?.type&&content===last.content)return
      // Store each new prompt in full but index recurring context by reference.
      if(type==='prompt'){
        w.pool??=new Map()
        w.prefix??=uid().slice(0,12)
        content=content.map(({role,content:text})=>{
          if(!w.pool.has(text)){
            const id=w.prefix+'-'+w.pool.size
            w.pool.set(text,id)
            return {role,id,text}
          }
          return {role,ref:w.pool.get(text)}
        })
      }
      w.events.push({time:Date.now(),type,content})
    }
    calls.set(signal,log)
    log('start',attachments.map(({name,text})=>({name,text})))
    queue(chat,'running')
    const timer=setInterval(()=>{if(session?.work.get(chat.id)===w)queue(chat,'running')},15000)
    return {
      log,
      finish(success){
        if(!active)return
        const phase=success?'complete':'interrupted'
        log(phase,reply.journey||[])
        active=false
        calls.delete(signal)
        clearInterval(timer)
        w.reply=null
        if(session?.work.get(chat.id)===w)queue(chat,phase)
      }
    }
  }

  function mount({box,pass,target,url,token,backupLog}){
    const details=node('details'),status=node('p'),output=node('output'),list=node('div')
    const connectButton=node('button','Connect folder'),stopButton=node('button','Disconnect and forget'),scanButton=node('button','Check changes')
    details.id='cloudChats'
    const label=node('label',' Remember access on this browser and check for changes at startup. Other scripts on this origin can use the stored key. Only on a trusted device.')
    const keep=node('input')
    keep.type='checkbox';label.prepend(keep)
    details.append(node('summary','Automatic chat backups'),node('p','Uses the password and service fields above. Mygent creates a Mygent folder on Google Drive, OneDrive, Dropbox or WebDAV. Leave the address blank for Drive and Dropbox. For WebDAV and compatible NAS enter a base folder ending in /. Enable each chat with the cloud switch. Never include passwords or tokens in chat content.'),label,connectButton,scanButton,stopButton,status,list,output)
    box.append(details)
    view={details,connect:connectButton,scan:scanButton,stop:stopButton,status,output,list,backupLog}
    connectButton.onclick=async()=>{
      try{
        const config={target:target.value,url:url.value.trim(),token:token.value.trim(),password:pass.value,remember:keep.checked,pairs:{},seen:{}}
        folderOptions(config)
        if(config.password.length<12)throw Error('Enter an archive password of at least 12 characters.')
        if(!confirm('Create or check the Mygent folder at '+indexKey(config)+'?'+(config.remember?' This browser will retain access and check at startup.':'')))return
        token.value=pass.value=''
        if(!config.remember)await vault('delete')
        await connect(config)
      }catch(e){report(reason(e))}
    }
    scanButton.onclick=()=>session&&scan(session)
    stopButton.onclick=()=>{stop();report('Disconnected. Remote files kept.')}
    draw()
  }
  window.addEventListener('pagehide',()=>stop(false))
  draw()
  vault('get').then(async v=>{
    if(!v||session)return
    remembered=true
    const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:v.iv},v.key,v.data)
    await connect(JSON.parse(new TextDecoder().decode(raw)))
  }).catch(()=>report('Chat backup access unavailable. Reconnect the cloud folder.'))
  return {turn,draw,mount,reset(){pending=null}}
}
