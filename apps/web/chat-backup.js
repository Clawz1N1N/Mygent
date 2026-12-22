import {picker,pickParts} from './backup-picker.js'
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

async function projectFiles(project,include){
  const allowed=include?new Set(include.filter(k=>k.startsWith("file:")).map(k=>k.slice(5))):null
  if(allowed&&!allowed.size)return []
  const disk=await projectDisk(project),files=[]
  let budget=5*1024*1024,count=0
  async function visit(dir){
    for(const name of await disk.list(dir)){
      if(++count>500)throw Error('Over 500 project entries. Reduce the project or disable file backup.')
      const path=resolvePath(dir,name)
      if(name.endsWith('/'))await visit(path)
      else{
        if(allowed&&!allowed.has(path))continue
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

async function importCopy(db,projects,chats,item,dest){
  const first=!dest.project
  const project=dest.project||dest.existing||{kind:'project',id:uid(),name:(item.project||item.chat.title||'Chat').slice(0,80)+' · restored'}
  const id=project.id
  const disk=await projectDisk(id)
  // Never replace files when merging, including two checkpoints that carry the same path.
  const prefix=(dest.existing||!first)?'/restored-'+item.chat.id:''
  for(const {path,text} of item.files){
    const file=prefix+path
    await disk.folder(file.slice(0,file.lastIndexOf('/'))||'/',true)
    await disk.write(file,text)
  }
  // Keep past instructions and recorded actions as inert, inspectable data, outside model history.
  const log=item.events.length?JSON.stringify(item.events,null,2):''
  let part=1
  for(let off=0;off<log.length;){
    let end=Math.min(off+200000,log.length)
    if(/[\ud800-\udbff]/.test(log[end-1]))end--
    await disk.write('/history-'+item.chat.id+'-'+(part++)+'.txt',log.slice(off,end))
    off=end
  }
  const chat={...item.chat,id:uid(),projectId:id}
  await transact(db,s=>{if(first&&!dest.existing)s.add(project,id);s.add(chat,chat.id)})
  chats.push(chat)
  dest.project=project
  if(first&&!dest.existing)projects.importCopy(project)
  else projects.draw()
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

export function initChatBackup({db,projects,current,chats,idle,canReview=idle,node,icon}){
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
    const chooser=(title,direction,id)=>{
      const button=node('button',title)
      button.disabled=active.scanning||!active.folder
      button.onclick=()=>choose(direction,id)
      view.list.append(button)
    }
    chooser('Upload projects','upload')
    if(active.folder&&active.folder.entries.size>Number(active.folder.entries.has(settingsId)))chooser('Browse cloud copies','all')
    const changes=[...active.changes.keys()].filter(key=>key!==settingsId)
    if(changes.length)chooser('Restore changes','restore')
    for(const id of changes)chooser('Review '+id.slice(0,8),'restore',id)
  }
  async function choose(direction,onlyId){
    const s=session,dir=s?.folder,auto=direction==='auto',incoming=direction==='restore'||direction==='all'
    if(!dir||s.uploads||s.scanning||s.reviewing||!idle()||document.querySelector('#checkpointPicker[open]'))return
    if(s.until>Date.now()){report('Storage cooling down.',true);return}
    const signal=s.controller.signal
    const active=current(),draft=projects.draft()
    const check=()=>{
      signal.throwIfAborted()
      if(session!==s||s.folder!==dir||!idle()||s.scanning)throw Error('Session changed. Check again.')
    }
    if(incoming)s.offerReview=false
    const ui=picker(node,incoming?'restore':direction,signal,async(rows,progress)=>{
      check()
      if(auto){
        if(current()!==active||projects.draft()!==draft)throw Error('Conversation changed. Check again.')
        const {keys,item}=rows[0]
        const pair={key:uid(),project:item.projectId||'',include:[...keys]}
        if(active){
          s.config.pairs[active.id]=pair
          queue(active,'saved')
        }else pending=pair
        save(s);draw()
        return
      }
      if(s.uploads||s.until>Date.now())throw Error('Storage busy. Please retry.')
      s.uploads++
      try{
        const targets=new Map()
        for(const [i,row] of rows.entries()){
          check()
          progress((incoming?'Restoring ':'Uploading ')+(i+1)+' / '+rows.length)
          const {item,keys,complete,into}=row
          const doc=pickParts(item,keys)
          if(incoming){
            const group=item.group
            const dest=targets.get(group)||{existing:into?item.existing:null}
            await importCopy(db,projects,chats,doc,dest)
            targets.set(group,dest)
            check()
            if(complete||!Object.values(s.config.pairs).some(pair=>pair.key===item.id)){
              for(const [chatId,pair] of Object.entries(s.config.pairs)){
                if(pair.key!==item.id||!s.changes.has(item.id))continue
                pair.key=uid()
                const w=s.work.get(chatId)
                if(w)w.lastUpload=null
              }
              s.config.seen[item.id]={hash:item.hash,revision:item.revision}
              s.changes.delete(item.id)
            }
          }else{
            const id=uid(),time=Date.now()
            const data={id,time,version:1,phase:'saved',project:doc.project,chat:doc.chat,files:doc.files,events:doc.events}
            const raw=await pack(data,dir.material)
            check()
            await dir.request(id,raw,AbortSignal.any([signal,AbortSignal.timeout(120000)]))
            s.config.seen[id]={hash:await fingerprint(raw),revision:dir.entries.get(id)?.revision}
          }
          save(s);row.done()
        }
        report((incoming?'Restored':'Uploaded')+' · '+rows.length+' checkpoints')
      }catch(e){
        if(e.status===429||e.retryMs||e.status===507)s.until=Date.now()+Math.max(60000,e.retryMs||0)
        throw Error(reason(e))
      }finally{s.uploads--;draw();drain(s)}
    })
    s.reviewing=true
    let failed=0,used=0
    try{
      if(incoming){
        const keys=[...(onlyId?new Map([[onlyId,dir.entries.get(onlyId)?.revision]]):direction==='all'?dir.entries:s.changes)]
        for(const [i,[id,entry]] of keys.entries()){
          if(!ui.open())return
          if(id===settingsId)continue
          check()
          ui.progress('Checking encrypted projects · '+(i+1)+' / '+keys.length)
          try{
            const raw=await dir.request(id,undefined,AbortSignal.any([signal,AbortSignal.timeout(60000)]))
            const data=await unpack(raw,dir.material)
            const item=review(data,id)
            used+=JSON.stringify(data).length
            if(used>32*1024*1024)throw Error('Review limit reached. Open individual checkpoints to continue.')
            const matches=projects.list().filter(p=>item.project&&p.name===item.project)
            const existing=matches.length===1?matches[0]:null
            ui.add({...item,id,hash:await fingerprint(raw),revision:typeof entry==='object'?entry.revision:entry,
              group:item.project||id,existing,status:existing?'Existing project · new version':matches.length?'Ambiguous name · separate copy':'New project'})
          }catch(e){
            if(e.retryMs||e.status===429){s.until=Date.now()+Math.max(60000,e.retryMs||0);throw e}
            if(used>32*1024*1024)throw e
            failed++
          }
        }
      }else{
        const fileCache=new Map()
        const local=auto?[active]:chats.slice()
        // A project can have files before it has its first conversation.
        if(!auto){
          const usedProjects=new Set(local.map(chat=>chat.projectId))
          for(const {id} of projects.list())if(!usedProjects.has(id))
            local.push({projectId:id,messages:[],title:'Project files',updated:Date.now()})
        }
        for(const chat of local){
          if(!ui.open())return
          const projectId=chat?.projectId||(auto?draft:'')
          const project=projects.nameOf(projectId)
          const key=projectId||'unfiled'
          const pair=s.config.pairs[chat?.id]
          let events=[]
          if(!auto&&pair){
            try{
              const w=s.work.get(chat.id)
              if(w?.loaded)events=w.prior.concat(w.events)
              else if(dir.entries.has(pair.key)){
                const raw=await dir.request(pair.key,undefined,AbortSignal.any([signal,AbortSignal.timeout(60000)]))
                if(s.config.seen[pair.key]?.hash===await fingerprint(raw))events=review(await unpack(raw,dir.material),pair.key).events
              }
            }catch(e){if(e.status===429||e.retryMs)throw e;failed++}
          }
          let files=[]
          if(projectId&&!fileCache.has(key)){
            fileCache.set(key,true)
            try{files=await projectFiles(projectId)}catch{failed++}
          }
          const copy=chat?snapshot([chat]).chats[0]:{title:'New chat',updated:Date.now(),messages:[]}
          ui.add({auto,project,projectId,group:key,chat:copy,events,files,status:pair?'Backed up · separate copy':'New backup'})
        }
      }
      ui.ready(failed?failed+' entries could not be opened. Check password, size and permissions.':'')
    }catch(e){ui.ready(reason(e))}
    finally{s.reviewing=false;drain(s)}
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
    if(s.scanning||s.uploads||s.reviewing)return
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
      s.offerReview=[...changes.keys()].some(k=>k!==settingsId)
      report(changes.size?changes.size+' cloud changes · Review':'Cloud checked · no changes',changes.size>0)
    }catch(e){
      if(session===s){
        if(!s.folder)stop(false)
        report('Cloud check failed · '+reason(e),true)
      }
    }finally{
      s.scanning=false
      draw()
      offerReview()
      drain(s)
    }
  }
  function offerReview(){
    const s=session
    if(!s?.offerReview||s.scanning||s.uploads||s.reviewing||!canReview()||document.querySelector('dialog[open]'))return
    s.offerReview=false
    void choose('restore')
  }
  document.addEventListener('close',offerReview,true)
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
      void choose('auto')
      return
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
    if(session!==s||s.scanning||s.reviewing||s.uploads||!s.folder)return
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
      const files=project&&project===w.chat.projectId?await projectFiles(project,w.pair.include):[]
      signal.throwIfAborted()
      const item={chat,files,events:w.prior.concat(events)}
      const content=w.pair.include?pickParts(item,new Set(w.pair.include)):item
      const data={id:key,version:1,phase,project:projects.nameOf(w.chat.projectId),...content}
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
      offerReview()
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
      if(w.pair.include&&!w.pair.include.includes("log"))return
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
  return {turn,draw,mount,offerReview,reset(){pending=null}}
}
