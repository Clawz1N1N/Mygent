import {builtins} from './kernel.js'
import {checkPackage,installed,setEnabled,uninstall} from './plugins.js'
import {supportsNativeModels} from './mobile.js'
import {peersOnline} from './direct.js'
import {presets} from './providers.js'
import {cloudTargets} from './cloud.js'
import {installed as hasSpeechModel,repo,revision} from './speech-model.js'

// A capability groups related source files. Listing a module never starts it.
const names={
  'mygent.completion':'Task execution',
  'mygent.quality':'Verification and quality',
  'mygent.agent':'Agent instructions',
  'mygent.permissions':'Permission policy',
  'mygent.files':'Attachment tools',
  'mygent.transform':'Text transformations'
}
let mcpSessions,peerSessions,speech
const activeRoots=new WeakMap()
const count=(n,noun)=>n+' '+noun+(n===1?'':'s')
const ready=(ok,reason='Unavailable')=>ok?'Available':reason

function features(kernelReady){
  const doc=globalThis.document
  const nav=globalThis.navigator
  const has=selector=>doc?.querySelector(selector)
  const flag=name=>doc?.documentElement.hasAttribute(name)
  const local=globalThis.location?.hostname==='127.0.0.1'
  const native=supportsNativeModels()
  const media=nav?.mediaDevices
  const enabled=has('#model')?.querySelectorAll('option:not([value=""]):not([value="settings"])').length
  const models=has('#dispatcherDialog select')?.querySelectorAll('option:not([value=""])').length
  const peers=peersOnline().length
  const device=globalThis.window?.MygentAndroid?'Android':'iOS'
  const desktop=local&&flag('data-control-host')
  const browser=flag('data-mygent-tab')
  const rows=[]
  function add(id,label,files,access,status='Bundled',extra={}){
    rows.push({id:'web.'+id,kind:'feature',group:'Bundled features',label,status,source:files,
      access,removable:false,...extra})
  }
  add('files','Workspace files and terminal','file-tools.js, composer-tools.js','Private project files or a folder opened by the user. Permissions follow the active chat.')
  add('tokenade','Tokenade','tokenade.js','Optional local token reduction before model requests.')
  add('prompts','Prompt composition and context','prompt-context.js','Trusted plugin instructions, selected notes and recent turns.')
  add('parallel','Parallel conversations','parallel.js, participants.js','Messages between approved participants.')
  add('ios-lab','iOS test tools','ios-lab.js','Review and run native UI checks in the Mygent library. External tests use a companion.')
  add('wda','WebDriverAgent · iOS','ios-lab.js','Requires a separately signed WebDriverAgentRunner. Local, approved test actions only.',native&&device==='iOS'?'iOS host':'iOS or paired Mac required')
  add('livecontainer','LiveContainer · iOS','ios-lab.js','Inspect a selected package and manage guest profile data locally. External guest launch requires LiveContainer.',native&&device==='iOS'?'iOS host':'iOS required')
  add('ios-files','iOS folder access','ios-files.js','Folders selected in the iOS document picker.',native&&device==='iOS'?'iOS host':'iOS required')
  add('android-files','Android folder access','android-files.js','Folders selected through the Android document picker.',native&&device==='Android'?'Android host':'Android required')
  add('android-control','Android app testing','mobile.js','Reviewed testing on selected Android development apps.',native&&device==='Android'?'Android host':'Android required')
  add('strip','Provider status','provider-strip.js','Availability and subscription quota checks.')
  add('kernel','WebAssembly kernel','kernel.js, kernel.wasm, standard.json','Resolves dependencies and checks module permissions.',kernelReady?'Loaded':'Not ready')
  add('downloads','Plugin downloads','downloads.js','View download progress, pause, resume or cancel an active plugin installation.',globalThis.window?.mygentDesktop?'Available':'Desktop only')
  add('composer-menus','Chat controls','menus.js','Select permissions, work mode, model and reasoning level from the composer.')
  add('workspace','Workspace and navigation','app.js, workspace.js, ui.js, panels.js, lang.js, action-labels.js','Workspace preferences and local language settings.')
  add('drafts','Unsent messages','drafts.js, quotes.js','Local drafts for each chat and project. No file contents or mesh uploads.')
  add('plugin-studio','Plugin Studio','plugin-studio.js','Draft and review plugin packages before installing them.')
  add('activity','Live task activity','activity.js','Local stop controls and opt-in status notifications.')
  add('model-alerts','Model switch alerts','model-alerts.js, model-alerts.css','On-device model changes and an optional sound.')
  add('store','Chat history','store.js','Stores conversations in this browser.',ready(globalThis.indexedDB))
  add('projects','Projects and memory','projects.js, notes.js','Local project, profile and chat notes.')
  add('skills','Skill learning','learning.js','Creates skill drafts for review.')
  add('commands','Local commands','local.js','Text and explicitly attached files, subject to kernel permissions.')
  add('plugins','Plugin manager','plugins.js, plugin-worker.js, registry.js, agent-import.js, agent-packages.js, agent-archive.js','Local package storage and optional pinned GitHub imports.')
  add('market','Plugin Market','market.js, market-sources.js','Public GitHub projects tagged mygent. Only reviewed plugins can be installed.')
  add('workflow','Agent and team workflows','workflow.js, workboard.js, handoffs.js','Selected model profiles and supplied context.')
  add('permissions','Agent permissions','permissions.js','Local per-chat review rules for approved workspaces and commands.')
  add('profiles','Model profiles','accounts.js, providers.js','Configured providers and model requests.',
    enabled==null?'Bundled':count(enabled,'enabled profile'),{integrations:presets.map(p=>p.label)})
  add('discovery','API model discovery','api-discovery.js','Requests metadata from the configured endpoint.')
  add('claude-cli','Claude Code CLI','oauth.js','Open the official terminal or check sign-in on request. No delegated subscription inference.',local?'Requires Claude Code':'Desktop only')
  add('oauth','Provider sign-in','oauth.js, subscription-link.js, subscription-window.js','Interactive authorization and local CLI sign-in.')
  add('catalog','Hugging Face catalog','catalog.js, catalog-data.js','Public repository metadata and selected GGUF downloads.',nav?.onLine===false?'Offline':'Bundled')
  add('inference','Local GGUF inference','engine.js, engine-runtime.js, engine.wasm, engine-compat.wasm','Local weights and model input in a worker.',
    !globalThis.Worker||!globalThis.WebAssembly||!globalThis.indexedDB?'Unavailable':
      models==null?'Bundled':count(models,'installed model'))
  add('dispatcher','Local dispatcher','dispatcher.js, dispatcher-core.js','Selected local model, tasks and recovery decisions.',
    has('#openDispatcher')?.dataset.active==='true'?'Configured':'No active dispatcher')
  add('budgets','Request and token limits','budgets.js, budgets-ledger.js, model-limits.js','Local counters and reservations.',ready(globalThis.indexedDB))
  add('usage','Token history and quotas','usage-ui.js, usage.js','Saved usage counters and requested subscription status.')
  add('media','Media inputs','media-input.js','Selected attachments for compatible model requests.')
  add('speech','Offline voice transcription','speech.js, speech-capture.js, speech-model.js, speech-worker.js, speech-runtime.js, speech-onnx.js, speech-runtime.wasm',
    'Selected audio or microphone with permission. Local model '+repo+'.',
    has('#mic')?.dataset.recording==='true'?'Recording':speech||'Bundled',{revision})
  add('browser','Browser assistant','browser.js','Dedicated tab, approved site access and a separate manual sign-in mode.',flag('data-browser-ready')?'Connected':'Manual browsing')
  add('control','Computer use and vision','control.js, control-core.js, vision.js',
    'One approved target or shared frame. Model sharing and input require confirmation.',
    desktop?'Desktop host':browser?'Tab extension':media?.getDisplayMedia?'Preview and sharing':'Screenshot preview')
  add('mcp','MCP client','mcp-client.js','User-selected server and tools.',
    mcpSessions?count(mcpSessions().length,'session'):'Bundled')
  add('mesh','Verified WebRTC transfer','mesh.js, pq.js','Confirmed peer transfers of chats or selected files.',
    !globalThis.RTCPeerConnection?'Unavailable':peerSessions?count(peerSessions().length,'verified peer'):'Available')
  add('live','Live workspace','live.js, introductions.js, device-plan.js, live-inbox.js, remote-console.js, desktop-test.js','Shared turns and approved read-only operations on paired devices.',
    has('#coordinator')?.value?'Remote coordinator selected':'Local coordinator')
  add('sync','Workspace sync','workspace-sync.js, profile-sync.js, peer-files.js','Approved profile and plugin imports on live links.')
  add('key-share','API key transfer','key-share.js','One manually entered API key on a confirmed live link. Matching disabled HTTPS profile required.')
  add('direct','Local device bridge','direct.js','Paired devices on the local host.',
    peers?count(peers,'online peer'):local&&flag('data-direct')?'No online peers':'Host not detected')
  add('mobile','Native mobile bridge','mobile.js','Device information, downloads, sharing and approved screenshots.',
    native?device+' bridge':'Mobile app required',{integrations:['Android','iOS','Shizuku access request on Android']})
  add('backup','Encrypted backups','backup.js, hub.js','Export or import chat history with a password.',ready(globalThis.crypto?.subtle))
  add('cloud','Cloud transfers','cloud.js','Encrypted chat transfers and optional session-only scheduled workspace backups.',
    nav?.onLine===false?'Offline':'Bundled',{integrations:cloudTargets.map(t=>t.id)})
  add('alerts','Notifications and recovery','alerts.js','Optional system and Telegram notifications, local recovery advice.',
    globalThis.Notification?'OS permission · '+Notification.permission:'No OS notifications')
  add('offline','Offline shell','sw.js, updates.js','Caches bundled application files.',
    desktop?'Online host required':native?'App assets':nav?.serviceWorker?.controller?'Controlled by worker':'No active controller')
  return rows
}

export function inventory(){
  let standard
  try{standard=builtins()}catch{standard=null}
  const modules=(standard||[]).map(m=>({
    id:m.id,label:names[m.id]||m.id,kind:m.kind,group:'Kernel modules',status:'Loaded',
    source:'standard.json',api:m.api,requires:m.requires||[],permissions:m.requests||[],removable:false
  }))
  const rows=[...modules,...features(!!standard)]
  try{
    const packages=installed()
    if(!Array.isArray(packages))throw Error()
    for(const pkg of packages){
      if(typeof pkg?.id!=='string'||!['skill','wasm'].includes(pkg.kind))continue
      const wasm=pkg.kind==='wasm'
      const hash=/^[a-f0-9]{64}$/.test(pkg.hash)?pkg.hash:null
      const valid=hash&&typeof (wasm?pkg.binary:pkg.body)==='string'
      rows.push({id:pkg.id,label:pkg.id,group:'Installed plugins',kind:pkg.kind,removable:true,
        source:typeof pkg.source==='string'?pkg.source:'Local package store',
        status:!valid?'Needs attention':pkg.disabled?'Disabled':'Enabled',hash,api:1,disabled:!!pkg.disabled,
        repository:pkg.repository,subfolder:pkg.subfolder,
        permissions:wasm?['env.memory (32 pages)']:[],
        access:wasm?'Isolated text transformation. No other host imports.':'Instruction text. No executable code.'})
    }
  }catch{
    rows.find(r=>r.id==='web.plugins').status='Storage unavailable'
  }
  return rows
}

function element(tag,text,cls){
  const el=document.createElement(tag)
  if(text!==undefined)el.textContent=text
  if(cls)el.className=cls
  return el
}

function details(row){
  const card=element('details')
  card.dataset.module=row.id
  const summary=element('summary')
  summary.append(element('span',row.label),element('small',row.status))
  const fields=element('dl')
  function field(label,value){
    fields.append(element('dt',label),element('dd',value))
  }
  field('Module',row.id+' · '+row.kind)
  field('Source',row.source)
  if(row.api!=null)field('Interface','API '+row.api)
  if(row.revision)field('Model revision',row.revision)
  if(row.hash)field('Recorded SHA-256',row.hash)
  if(row.requires?.length)field('Requires',row.requires.join(', '))
  if(row.permissions)field('Permissions',row.permissions.join(', ')||'None requested')
  if(row.access)field('Access',row.access)
  if(row.integrations)field('Adapters',row.integrations.join(', '))
  if(!row.removable)field('Management','Included with Mygent · cannot be removed separately.')
  card.append(summary,fields)
  return card
}

export function mountRegistry(root,{webPeers}={}){
  activeRoots.get(root)?.()
  peerSessions=webPeers
  const box=element('section',undefined,'hub-section module-registry')
  box.dataset.hub='plugins'
  const heading=element('h3','Modules and plugins')
  const description=element('p','Kernel modules and bundled features ship with Mygent. Only installed plugins are removable. Availability does not grant access.')
  const filter=element('input')
  filter.type='search'
  filter.placeholder='Find a module or adapter'
  filter.setAttribute('aria-label','Filter modules')
  const list=element('div',undefined,'registry-list')
  const counts=element('div',undefined,'registry-counts')
  const report=element('output')
  report.setAttribute('aria-live','polite')
  box.append(heading,description,filter,counts,report,list)
  root.append(box)
  const listeners=new AbortController()
  const dispose=()=>{listeners.abort();box.remove()}
  activeRoots.set(root,dispose)
  const health=new Map()
  const label=(en,uk)=>document.documentElement.lang.startsWith('uk')?uk:en
  function control(parent,title,action){
    const button=element('button',title)
    button.type='button'
    button.onclick=async()=>{
      button.disabled=true
      try{await action()}catch(error){report.textContent=error.message}
      finally{button.disabled=false}
    }
    parent.append(button)
  }
  const desktop=window.mygentDesktop
  if(desktop?.managePlugin&&desktop.plugins){
    const section=element('section',undefined,'providerPackages')
    const cards=element('div')
    section.append(element('h4',label('Desktop provider plugins','Настільні плагіни провайдерів')),cards)
    box.insertBefore(section,list)
    const names={codex:'ChatGPT · Codex',agy:'Google Antigravity',claude:'Claude Code',copilot:'GitHub Copilot'}
    let loading=false
    async function load(){
      if(loading||listeners.signal.aborted)return
      loading=true
      try{
        const packages=await desktop.plugins()
        cards.replaceChildren()
        for(const [id,name] of Object.entries(names)){
          const pkg=packages[id]
          if(!pkg)continue
          const card=element('div',undefined,'registry-actions')
          const status=pkg.disabled?label('Disabled','Вимкнено'):pkg.installed?label('Installed','Встановлено'):
            pkg.system?label('System CLI','Системний CLI'):pkg.previous?label('Update available','Доступне оновлення'):label('Not installed','Не встановлено')
          const info=element('div')
          info.append(element('strong',name),element('small',status+' · '+pkg.version))
          card.append(info)
          async function manage(action){
            if(action==='remove'&&!confirm(label('Remove the private plugin files? Logins and system installations are kept.','Видалити файли приватного плагіна? Акаунти та системні інсталяції залишаться.')))return
            try{
              if(action==='install'){
                if(!confirm(label('Download and verify ','Завантажити й перевірити ')+name+' '+pkg.version+'?'))return
                const request=desktop.install(id)
                window.dispatchEvent(new Event('mygent:download'))
                await request
              }else await desktop.managePlugin({id,action})
              report.textContent=name+' · '+label('Settings updated','Налаштування оновлено')
              dispatchEvent(new Event('mygent:status'))
            }finally{await load()}
          }
          if(pkg.disabled||pkg.installed||pkg.system)
            control(card,pkg.disabled?label('Enable','Увімкнути'):label('Disable','Вимкнути'),()=>manage(pkg.disabled?'enable':'disable'))
          if(pkg.installed)control(card,label('Remove','Видалити'),()=>manage('remove'))
          else if(!pkg.disabled)control(card,pkg.previous?label('Update','Оновити'):label('Install','Встановити'),()=>manage('install'))
          cards.append(card)
        }
      }catch{report.textContent=label('Could not check desktop plugins.','Не вдалося перевірити настільні плагіни.')}
      finally{loading=false}
    }
    control(section,label('Check installation','Перевірити встановлення'),load)
    load()
  }
  function notify(){
    dispatchEvent(new Event('mygent:plugin-installed'))
    refresh()
  }
  function enable(rows,value){
    const ids=rows.filter(item=>item.disabled===value).map(item=>item.id)
    if(!ids.length)return
    if(!value&&!confirm(label('Disable and revoke prompt approvals for ','Вимкнути та скасувати дозволи для ')+ids.join(', ')+'?'))return
    setEnabled(ids,value)
    report.textContent=value?label('Enabled for manual use. Prompt approvals remain off.','Увімкнено для ручного запуску. Дозволи для промптів не відновлено.'):
      label('Disabled and previous prompt approvals revoked.','Вимкнено, попередні дозволи скасовано.')
    notify()
  }
  async function check(items){
    const current=installed()
    let issues=0
    for(const item of items){
      const pkg=current.find(p=>p.id===item.id&&p.hash===item.hash)
      if(!pkg){issues++;continue}
      report.textContent=label('Checking ','Перевірка ')+pkg.id
      try{
        const message=await checkPackage(pkg)
        const attention=pkg.kind==='skill'&&!pkg.payloadHash
        health.set(pkg.id,{hash:pkg.hash,message,attention})
        if(attention)issues++
      }catch(error){
        health.set(pkg.id,{hash:pkg.hash,message:error.message,error:true})
        issues++
      }
    }
    report.textContent=label('Checked ','Перевірено ')+items.length+label(' · Needs attention ',' · Потребують уваги ')+issues
    refresh()
  }
  function manage(card,item){
    const row=element('div',undefined,'registry-actions')
    const result=health.get(item.id)
    if(result&&result.hash===item.hash){
      card.append(element('p',result.message))
    }
    control(row,item.disabled?label('Enable','Увімкнути'):label('Disable','Вимкнути'),()=>enable([item],item.disabled))
    control(row,label('Check health','Перевірити'),()=>check([item]))
    control(row,item.repository?label('Review update','Переглянути оновлення'):label('Import update','Імпортувати оновлення'),
      ()=>root.dispatchEvent(new CustomEvent('mygent:review-plugin',{detail:item})))
    control(row,label('Remove','Видалити'),()=>{
      if(!confirm(label('Remove ','Видалити ')+item.id+'?'))return
      uninstall(item.id)
      health.delete(item.id)
      report.textContent=label('Removed ','Видалено ')+item.id
      notify()
    })
    card.append(row)
  }
  function refresh(){
    if(listeners.signal.aborted)return
    const states=new Map([...list.querySelectorAll('details')].map(d=>[d.dataset.module,d.open]))
    const scroll=list.scrollTop
    const needle=filter.value.trim().toLowerCase()
    const modules=inventory()
    const summary=new Map()
    for(const item of modules.filter(r=>r.removable)){
      const result=health.get(item.id)
      if(result&&result.hash===item.hash&&(result.error||result.attention))item.status=result.error?'Error':'Needs attention'
      summary.set(item.status,(summary.get(item.status)||0)+1)
    }
    counts.replaceChildren()
    for(const [name,total] of summary){
      const badge=element('span',name+' · '+total)
      badge.dataset.state=name
      counts.append(badge)
    }
    const rows=modules.filter(r=>[r.id,r.label,r.kind,r.source,r.status,...r.integrations||[]]
      .some(s=>s.toLowerCase().includes(needle)))
    list.replaceChildren()
    for(const group of ['Installed plugins','Kernel modules','Bundled features']){
      const items=rows.filter(r=>r.group===group)
      if(needle&&!items.length)continue
      const section=element('details',undefined,'registry-group')
      section.dataset.module=group
      section.open=!!needle||(states.get(group)??true)
      section.append(element('summary',group+' · '+items.length))
      if(group==='Installed plugins'&&items.length>1){
        const actions=element('div',undefined,'registry-actions')
        control(actions,label('Check listed','Перевірити перелічені'),()=>check(items))
        if(items.some(item=>item.disabled))control(actions,label('Enable listed','Увімкнути перелічені'),()=>enable(items,true))
        if(items.some(item=>!item.disabled))control(actions,label('Disable listed','Вимкнути перелічені'),()=>enable(items,false))
        section.append(actions)
      }
      for(const item of items){
        const card=details(item)
        if(item.removable)manage(card,item)
        card.open=states.get(item.id)??false
        section.append(card)
      }
      if(!items.length)section.append(element('p',group==='Kernel modules'?'Kernel not ready.':'No installed plugins.'))
      list.append(section)
    }
    if(!rows.length)list.append(element('p','No matching modules.'))
    list.scrollTop=scroll
  }
  function update(){
    if(!box.isConnected){dispose();return}
    refresh()
  }
  function checkSpeech(){
    hasSpeechModel().then(ready=>{speech=ready?'Model installed':'Model not installed'},
      ()=>{speech='Storage unavailable'}).then(refresh)
  }
  filter.oninput=()=>{list.scrollTop=0;refresh()}
  for(const name of ['mygent:status','mygent:accounts-changed','mygent-models','mygent:dispatcher-model',
    'mygent-tab-connected','mygent:links','storage','online','offline','focus']){
    window.addEventListener(name,update,{signal:listeners.signal})
  }
  for(const id of ['dispatcherDialog','settings']){
    document.getElementById(id)?.addEventListener('close',()=>{
      update()
      if(id==='settings')checkSpeech()
    },{signal:listeners.signal})
  }
  document.getElementById('coordinator')?.addEventListener('change',update,{signal:listeners.signal})
  refresh()
  checkSpeech()
  import('./mcp-client.js').then(m=>{mcpSessions=m.connected;refresh()}).catch(()=>{})
  return dispose
}
