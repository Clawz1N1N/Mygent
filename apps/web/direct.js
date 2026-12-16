// No discovery on public pages. Only contact the current loopback host.
import {snapshot} from './store.js'
const peers=new Map()
let panel, api, checked=false, running
async function call(action,id,data){
  const response=await fetch('./local-mesh',{method:'POST',redirect:'error',cache:'no-store',keepalive:action==='live-close',
    headers:{'Content-Type':'application/json','X-Mygent-Client':'mesh-v1'},
    signal:AbortSignal.timeout(12000),body:JSON.stringify({action,id,data})})
  if(!response.ok)throw Error(action.startsWith('live-')?'Live link unavailable. Check the peer, close other live sessions and try again.':'Check the connection and payload size (up to 6 MiB).')
  return response.json()
}
export const peersOnline=()=>[...peers.values()].filter(p=>p.online).map(p=>(p.connection?.link?.remoteName?.()||p.id)+' · '+p.status)
function badge(){
  dispatchEvent(new Event('mygent:status'))
  const n=[...peers.values()].filter(p=>p.revision&&p.revision!==p.seen).length
  const info=document.getElementById('directBadge')
  info.hidden=!n
  info.textContent=n?'Device updates · '+n:''
}
async function probe(p){
  try{
    const result=await call('probe',p.id)
    if(result.revision!==null&&!/^[a-f0-9]{64}$/.test(result.revision))throw Error()
    p.online=true
    p.revision=result.revision
    p.status='Online · available chats '+Number(result.count)
    if(p.auto&&!p.connection&&peers.get(p.id)===p)connect(p)
  }catch{
    p.status='Offline'
    p.online=false
    p.revision=null
  }
  if(p.info)p.info.textContent=p.status+(p.revision&&p.revision!==p.seen?' · updates':'')
  badge()
}
async function refresh(){
  if(running)return running
  running=Promise.all([...peers.values()].map(probe))
  try{await running}finally{running=null}
}
function disconnect(p,message='Live link off'){
  const c=p.connection
  p.connection=null
  if(p.optIn)p.optIn.checked=false
  if(p.liveStatus)p.liveStatus.textContent=message
  if(!c)return
  clearTimeout(c.timer)
  c.link?.close()
  if(c.token)call('live-close',p.id,{token:c.token}).catch(()=>{})
}
async function connect(p){
  if(p.connection)return
  const c=p.connection={}
  if(p.optIn)p.optIn.checked=true
  p.liveStatus??=document.createElement('small')
  p.liveStatus.textContent='Connecting…'
  async function poll(){
    if(p.connection!==c)return
    try{
      const {session,packets}=await call('live-poll',p.id,{token:c.token})
      if(p.connection!==c)return
      if(session!==c.session){
        c.link?.close()
        c.link=null
        c.session=session
        if(session){
          const {attachLink}=await import('./live.js')
          if(p.connection!==c)return
          c.link=attachLink({name:p.id,send:async packet=>{
            if(p.connection!==c||session!==c.session)throw Error('Live link closed.')
            if(['files','route'].includes(packet.kind))c.activeUntil=Date.now()+2500
            await call('live-send',p.id,{token:c.token,session,packet})
          }})
        }
      }
      p.liveStatus.textContent=session?'Live link active':'Waiting for the other device to enable the live link.'
      for(const packet of packets){
        if(p.connection!==c)return
        if(['files','route'].includes(packet.kind))c.activeUntil=Date.now()+2500
        Promise.resolve(c.link.receive(packet)).catch(()=>{})
      }
      // During a reviewed file transfer consume acknowledgements promptly.
      // Return to idle polling after the last block, including cancellation.
      c.timer=setTimeout(poll,c.activeUntil>Date.now()?50:750)
    }catch(error){
      if(p.connection===c)disconnect(p,error.message)
    }
  }
  try{
    const {token}=await call('live-open',p.id,{fp:p.pin,self:p.self})
    if(p.connection!==c)return await call('live-close',p.id,{token})
    c.token=token
    await poll()
  }catch(error){
    if(p.connection===c)disconnect(p,error.message)
  }
}
function draw(){
  if(!panel||!checked)return
  const {root,section,receive}=panel
  root.replaceChildren()
  for(const p of peers.values()){
    const {box,report,field,button,finish}=section(root,'Direct link · '+p.id,
      'TLS 1.3 · X25519 + ML-KEM-768. This device keeps one snapshot shared with this contact. The next update replaces it.')
    p.info=document.createElement('p')
    box.append(p.info)
    p.info.textContent=p.status||'Checking connection…'
    p.optIn=field('Enable live tasks and progress with '+p.id+' in this tab','checkbox')
    p.optIn.checked=!!p.connection
    const auto=field('Reconnect this pinned device when Mygent opens','checkbox')
    const remember=value=>{
      p.auto=auto.checked=value
      try{
        if(value)localStorage.setItem(p.autoKey,'yes')
        else localStorage.removeItem(p.autoKey)
      }catch{report('Could not save the connection preference.')}
    }
    auto.checked=p.auto
    auto.onchange=()=>{
      if(!auto.checked)return remember(false)
      if(!confirm('Restore live presence and progress with '+p.id+' when Mygent is open? File transfers, workspace sync and task permissions require separate approval.'))return remember(false)
      remember(true)
      connect(p)
    }
    p.optIn.onchange=()=>{
      if(p.optIn.checked)return connect(p)
      remember(false)
      disconnect(p)
    }
    const status=document.createElement('small')
    status.setAttribute('role','status')
    status.textContent=p.liveStatus?.textContent||'Both devices must opt in. Queued events expire after 20 seconds.'
    box.append(status)
    p.liveStatus=status
    button('Check',()=>probe(p))
    button('Get updates',async()=>{
      await probe(p)
      if(!p.revision)return report('No snapshot available')
      const rev=p.revision
      const result=await receive(await call('pull',p.id))
      report(result)
      if(!result.includes('cancelled')){
        p.seen=rev
        try{localStorage.setItem(p.key,rev)}catch{}
        await probe(p)
      }
    })
    button('Share all chats',async()=>{
      if(!confirm('Give '+p.id+' access to all chat texts, including pasted data?'))return
      await call('publish',p.id,await api.getSnapshot())
      p.chat=null
      live.checked=false
      report('Chats shared with this device.')
    })
    const live=field('Update the current chat after replies until the tab closes','checkbox')
    live.onchange=async()=>{
      p.chat=null
      if(!live.checked)return report('Updates stopped. The last copy is available until revoked.')
      const chat=api.current()
      if(!chat||!confirm('Share with '+p.id+' history and future replies in “'+chat.title+'”?')){
        live.checked=false
        return report('Open a chat and confirm sharing first.')
      }
      try{
        await call('publish',p.id,snapshot([chat]))
        p.chat=chat.id
        p.report=report
        report('Updating · '+chat.title)
      }catch(e){live.checked=false;report(e.message)}
    }
    button('Revoke access',async()=>{
      remember(false)
      disconnect(p)
      p.chat=null
      live.checked=false
      await call('revoke',p.id)
      report('Local snapshot removed. Previous copies may remain on other devices.')
    })
    finish()
  }
  refresh()
}
export function mountDirect(root,section,host,receive){
  panel={root,section,receive}
  api=host
  draw()
}
export async function discover(){
  if(location.hostname!=='127.0.0.1')return
  const {peers:contacts,fingerprint,pins}=await call('list')
  for(const p of peers.values())disconnect(p)
  peers.clear()
  for(const id of contacts){
    const key='mygent:revision:'+fingerprint+':'+id
    let seen
    try{seen=localStorage.getItem(key)}catch{}
    const autoKey='mygent:reconnect:'+fingerprint+':'+id+':'+pins?.[id]
    let auto=false
    try{auto=!!pins?.[id]&&!!fingerprint&&localStorage.getItem(autoKey)==='yes'}catch{}
    peers.set(id,{id,key,seen,pin:pins?.[id],self:fingerprint,auto,autoKey})
  }
  checked=true
  draw()
  if(!peers.size)return
  addEventListener('pagehide',()=>{for(const p of peers.values())disconnect(p)})
  refresh()
  addEventListener('online',refresh)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
  setInterval(()=>{if(!document.hidden)refresh()},60000)
  addEventListener('mygent:turn-complete',({detail:{chat}})=>{
    for(const p of peers.values())if(p.chat===chat.id){
      call('publish',p.id,snapshot([chat])).then(()=>p.report('Snapshot updated'),e=>p.report(e.message))
    }
  })
}
