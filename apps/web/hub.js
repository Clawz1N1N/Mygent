import {mountRegistry} from './registry.js'
import {attachLink,mountLive,peerLabel} from './live.js'
import {cloudTargets,transfer,mountWorkspaceBackup,saveWorkspaceArchive,reviewWorkspaceArchive} from './cloud.js'
import {initPromptSettings} from './prompt-context.js'
import {installed,install,uninstall,github,inspect,digest} from './plugins.js'
import {mountAgentImport,templateControls,reviewScript} from './agent-import.js'
import {encrypt,decrypt,download,payload} from './backup.js'
import {Peer} from './mesh.js'
import {introducedPeers} from './introductions.js'
import {alertsPanel} from './alerts.js'

function node(parent,tag,text){
  const el=document.createElement(tag)
  if(text!==undefined)el.textContent=text
  parent.append(el)
  return el
}
function section(root,title,intro){
  const box=node(root,'section')
  box.className='hub-section'
  node(box,'h3',title)
  node(box,'p',intro)
  const output=document.createElement('output')
  output.setAttribute('aria-live','polite')
  const report=text=>{output.textContent=text}
  const button=(label,fn,container=box)=>{
    const b=node(container,'button',label)
    b.onclick=async()=>{
      b.disabled=true
      try{await fn()}catch(e){report(e.message)}finally{b.disabled=false}
    }
    return b
  }
  function field(name,type='text'){
    const label=node(box,'label',name)
    const input=node(label,['textarea','select'].includes(type)?type:'input')
    if(input.tagName==='INPUT')input.type=type
    input.spellcheck=false
    input.autocomplete='off'
    return input
  }
  return {box,field,button,report,finish:()=>box.append(output)}
}
const sessions=new Set()
export const webPeers=()=>[...introducedPeers(),...[...sessions].filter(p=>p.peer?.ready).map(p=>peerLabel(p.label)+' · verified')]
function changed(){queueMicrotask(()=>dispatchEvent(new Event('mygent:status')))}
function backupLog(label){
  try{
    const logs=JSON.parse(localStorage.getItem('mygent.backupLog')||'[]')
    localStorage.setItem('mygent.backupLog',JSON.stringify([{time:Date.now(),label},...logs].slice(0,30)))
  }catch{}
  changed()
}
function packages(root){
  const {box,field,button,report,finish}=section(root,'Plugins','Import a package from another agent, a single SKILL.md or a JS, Python or Wasm text tool. Single-file GitHub imports require a raw.githubusercontent.com URL pinned to a commit.')
  box.dataset.hub='plugins'
  const grants=node(box,'details')
  grants.id='liveGrants'
  node(grants,'summary','Prompt extensions · active tasks')
  node(grants,'p','Changes apply on the next model request. Review each version before sharing its instructions or offering a tool.')
  const redrawGrants=initPromptSettings(node(grants,'div'))
  mountAgentImport(box,draw)
  addEventListener('mygent:plugin-installed',draw)
  const file=field('Package file','file')
  file.accept='.md,.wasm,.py,.js,.mjs,.cjs,.ts'
  const url=field('Or GitHub URL','url')
  const review=node(box,'div')
  async function add(source){
    review.replaceChildren()
    const pkg=await inspect(source)
    const save=()=>{
      install(pkg)
      draw()
      report('Enter in chat /run '+pkg.id+' text')
    }
    if(pkg.format)return reviewScript(review,pkg,save)
    if(!confirm('Install or replace '+pkg.id+' ('+(pkg.runtime||pkg.kind)+')?\nSHA-256\n'+pkg.hash+'\n'+(pkg.description||'Isolated text module')))return
    save()
  }
  button('From file',()=>add(file.files[0]))
  button('From GitHub',async()=>add(await github(url.value)))
  const list=node(box,'div')
  function draw(){
    redrawGrants()
    changed()
    list.replaceChildren()
    for(const p of installed()){
      const row=p.kind==='skill'?templateControls(list,p):list
      button('Remove '+p.id,()=>{
        if(confirm('Remove '+p.id+'?')){uninstall(p.id);draw()}
      },row)
    }
  }
  draw()
  node(box,'p','Use /run to inspect instructions, or Use once for an editable draft. Approve trusted extensions in Settings → General → Prompt extensions.')
  finish()
}
function sync(root,api,receive){
  const {box,field,button,report,finish}=section(root,'Direct connection','WebRTC requires a direct route. Codes include network addresses. Share them privately within ten minutes.')
  const input=field('Received code','textarea')
  const slot={label:'WebRTC '+(sessions.size+1)}
  if(sessions.size>=8)throw Error('At most eight active WebRTC pairings')
  sessions.add(slot)
  let peer,link
  const live=field('Enable live workspace on this verified link','checkbox')
  const update=()=>{
    if(!peer?.ready||!live.checked){
      link?.close()
      link=null
    }else link??=attachLink({name:slot.label,send:packet=>peer.sendLive(packet)})
    changed()
  }
  live.onchange=update
  const create=()=>{
    peer?.close()
    report('Gathering addresses…')
    code.textContent=''
    output.value=''
    slot.peer=peer=new Peer({receiveLive:packet=>link?.receive(packet),status:text=>{report(text);update()},compare:v=>{code.textContent=v},receive,receiveFile(name,blob){
      if(!confirm('Accept “'+name+'” ('+blob.size+' bytes) as .bin? Only open trusted files.'))return
      const a=document.createElement('a')
      a.download='mygent-'+name+'.bin'
      a.href=URL.createObjectURL(blob)
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),60000)
      report('Check browser downloads.')
    }})
    return peer
  }
  button('1 · Create invitation',async()=>{output.value=await create().offer();report('Share the invitation with your other device')})
  button('2 · Answer invitation',async()=>{output.value=await create().answer(input.value)})
  button('3 · Apply response',async()=>{
    if(!peer)throw Error('Create an invitation first')
    await peer.finish(input.value)
  })
  const output=field('Code for your other device','textarea')
  output.readOnly=true
  button('Copy code',async()=>{
    output.select()
    if(output.value)await navigator.clipboard.writeText(output.value)
  })
  const code=node(box,'strong')
  button('Both verification codes match',()=>{
    if(!code.textContent)throw Error('Exchange codes first')
    return peer.confirm()
  })
  button('Send chats',async()=>{
    if(!peer?.ready)throw Error('Confirm codes on both devices')
    const data=await api.getSnapshot()
    if(confirm('Send all chats ('+data.chats.length+') including attachment text to this device?')){
      await peer.send(data);report('History sent. Verify receipt on the other device.')
    }
  })
  const file=field('File up to 5 MiB','file')
  button('Send file',async()=>{
    if(!peer?.ready)throw Error('Confirm codes on both devices')
    await peer.sendFile(file.files[0])
    file.value=''
    report('File sent. Confirm receipt on your other device.')
  })
  button('Disconnect',()=>{live.checked=false;peer?.close();update();input.value=output.value=code.textContent=''})
  button('Pair another device',()=>{if(sessions.size<8){sync(root,api,receive);root.lastElementChild.scrollIntoView()}})
  button('Remove connection',()=>{live.checked=false;peer?.close();update();sessions.delete(slot);box.remove();if(!sessions.size)sync(root,api,receive)})
  addEventListener('pagehide',()=>peer?.close())
  finish()
}
function backup(root,api,receive){
  const {box,field,button,report,finish}=section(root,'Encrypted backup','Choose a chat archive or a workspace with project context. Keep the password of at least 12 characters to restore your data.')
  box.dataset.hub='backups'
  const pass=field('Archive password','password')
  button('Save to device',async()=>{
    const archive=await encrypt(await api.getSnapshot(),pass.value)
    download('mygent.json',archive)
    backupLog('Export requested')
    report('Archive generated')
  })
  button('Save workspace to device',async()=>{
    const archive=await saveWorkspaceArchive(pass.value)
    download('mygent-workspace.json',archive)
    backupLog('Workspace export requested')
    report('Workspace archive generated')
  })
  const file=field('Restore from file','file')
  button('Open archive',async()=>{
    if(workspaceBusy())throw Error('Stop automatic backups or wait for the current transfer first.')
    const f=file.files[0]
    if(!f||f.size>8388608)throw Error('Choose an archive up to 8 MiB')
    const input=await f.text()
    if(JSON.parse(input)?.format==='mygent-workspace-v1'){
      const preview=await reviewWorkspaceArchive(input,pass.value)
      if(!confirm(preview.summary+'\nMerge as local copies?'))return report('Import cancelled')
      await preview.apply()
      report('Workspace imported. Save drafts and reload to review new notes and instructions.')
    }else report(await receive(await decrypt(input,pass.value)))
  })
  node(box,'h3','Cloud storage')
  const target=field('Service','select')
  for(const it of cloudTargets)node(target,'option',it.label).value=it.id
  const hint=node(box,'p')
  const url=field('File URL or ID')
  const token=field('Access token · this transfer or active schedule','password')
  url.oninput=()=>{token.value=''}
  root.addEventListener('hide-hub',()=>{pass.value=token.value=url.value=''})
  target.onchange=()=>{url.value=token.value='';hint.textContent=cloudTargets[target.selectedIndex].hint}
  target.onchange()
  async function cloud(action){
    if(workspaceBusy())throw Error('Stop automatic backups or wait for the current transfer first.')
    const opts={action,target:target.value,url:url.value.trim(),token:token.value.trim(),filename:'mygent.json',signal:AbortSignal.timeout(60000)}
    token.value=''
    if(opts.target==='s3')url.value=''
    if(action==='put'){
      if(!confirm('Back up to '+cloudTargets[target.selectedIndex].label+'? This may replace the previous file at this address.'))return
      opts.body=await encrypt(await api.getSnapshot(),pass.value)
    }
    const result=await transfer(opts)
    if(action==='put')backupLog(cloudTargets[target.selectedIndex].label)
    report(action==='get'?await receive(await decrypt(result,pass.value)):result)
  }
  button('Upload backup',()=>cloud('put'))
  button('Restore backup',()=>cloud('get'))
  api.chatBackup?.mount({box,pass,target,url,token,backupLog})
  const workspaceBusy=mountWorkspaceBackup({box,root,pass,target,url,token,backupLog})
  finish()
}
export async function mountHub(root,api){
  root.replaceChildren()
  const status=node(root,'p','Your chats are stored on this device.')
  const receive=async data=>{
    payload(data)
    const local=await api.getSnapshot()
    const hash=c=>digest(payload({version:1,chats:[c]}))
    const known=new Set(await Promise.all(local.chats.map(hash)))
    const chats=[]
    for(const chat of data.chats){
      const id=await hash(chat)
      if(!known.has(id)){known.add(id);chats.push(chat)}
    }
    let text='No new chats'
    if(chats.length){
      if(confirm('New or changed chats ('+chats.length+'). Import as separate chats?')){
        await api.importSnapshot({version:1,chats})
        text='Imported chats · '+chats.length
      }else text='Import cancelled'
    }
    status.textContent=text
    return text
  }
  const host=root,tabs=node(root,'nav')
  tabs.className='hubTabs'
  const sections={}
  for(const key of ['devices','plugins','backups','mcp','profile']){
    const tab=node(tabs,'button',key==='mcp'?'MCP':document.querySelector('[data-panel="'+(key==='profile'?'skills':key)+'"] .panelToggle span')?.textContent||key)
    tab.onclick=()=>key==='mcp'||key==='profile'?document.getElementById(key).click():host.selectSection(key)
    if(key!=='mcp'&&key!=='profile')sections[key]=node(root,'div')
    tab.dataset.section=key
  }
  root.selectSection=key=>{
    if(!sections[key])return
    for(const [id,el] of Object.entries(sections)){
      if(!el.hidden&&id!==key)el.dispatchEvent(new Event('hide-hub'))
      el.hidden=id!==key
    }
    for(const tab of tabs.children){
      tab.setAttribute('aria-pressed',String(tab.dataset.section===key))
      if(tab.dataset.section===key)document.getElementById('title').textContent=tab.textContent
    }
    document.getElementById('hubWrap').scrollTop=0
  }
  root.selectSection('devices')
  host.addEventListener('hide-hub',()=>Object.values(sections).forEach(el=>el.dispatchEvent(new Event('hide-hub'))))
  root=sections.devices
  mountLive(root)
  if(location.hostname==='127.0.0.1'){
    const {mountDirect}=await import('./direct.js')
    mountDirect(node(root,'div'),section,api,receive)
  }
  sync(root,api,receive)
  const devicePanel=node(root,'div')
  import('./mobile.js').then(m=>m.mountMobile(devicePanel)).catch(()=>{devicePanel.textContent='Mobile features unavailable on this device.'})
  const iosPanel=node(root,'div')
  import('./ios-lab.js').then(m=>m.mountIosLab(iosPanel)).catch(()=>{iosPanel.textContent='Test companion unavailable.'})
  mountRegistry(sections.plugins,{webPeers})
  packages(sections.plugins)
  backup(sections.backups,api,receive)
  alertsPanel(section(root,'Notifications and recovery','While this tab is open the local assistant suggests a next step. Telegram can receive a stop notification with internet access.'))
}
