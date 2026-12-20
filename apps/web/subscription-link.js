// A channel exists only for the tab that opened the installed companion.
// Never expose generic fetch or provider credentials over this transport.
const site='https://clawz1n1n.github.io'
const desktop='http://127.0.0.1:17347'
const paths=['/Mygent/','/Mygent/index.html']
export const officialPage=()=>globalThis.location?.origin===site&&paths.includes(location.pathname)&&window.top===window
const local=()=>globalThis.location?.hostname==='127.0.0.1'&&location.protocol==='http:'
// The approving popup binds one provider for its entire lifetime. The website
// cannot upgrade a status check to another provider's command or private profile.
const allowed={
  codex:['/bridge/status','/bridge/codex-models','/bridge/codex'],
  antigravity:['/bridge/agy-status','/bridge/agy-models','/bridge/agy-chat']
}
const sessions=new Map()
const slot=/^web-[0-9a-f]{32}$/
const sessionKey=(provider,profile='')=>provider+'@'+profile
export const pairedWith=provider=>[...sessions.values()].some(s=>s.provider===provider&&s.ready&&!s.popup.closed)
export function canSubscribe(provider,profile){
  const session=sessions.get(sessionKey(provider,profile))
  return local()||!!(officialPage()&&session?.ready&&!session.popup.closed)
}

export function pairDesktop(provider='codex',profile=''){
  if(profile&&!slot.test(profile))throw Error('Invalid pairing slot.')
  const key=sessionKey(provider,profile)
  if(!Object.hasOwn(allowed,provider))throw Error('Unsupported subscription.')
  if(!officialPage())throw Error('Open the official Mygent site.')
  sessions.get(key)?.end()
  const nonce=crypto.randomUUID()
  const popup=window.open(desktop+'/subscription-window.html#'+nonce,'_blank','popup,width=490,height=570')
  if(!popup)throw Error('Allow popups to connect Mygent.')
  return new Promise((resolve,reject)=>{
    const state={provider,popup,ready:false,pending:new Map(),end,expires:Date.now()+210000}
    sessions.set(key,state)
    function end(){
      if(sessions.get(key)!==state)return
      sessions.delete(key)
      clearInterval(watch)
      window.removeEventListener('message',ready)
      window.removeEventListener('pagehide',end)
      state.port?.close()
      popup.close()
      const error=Error('Connection closed. Start Mygent desktop on this computer and reconnect.')
      for(const finish of state.pending.values())finish(error)
      reject(error)
      window.dispatchEvent(new CustomEvent('mygent:desktop-disconnected',{detail:provider}))
    }
    const watch=setInterval(()=>{
      if(popup.closed||Date.now()>state.expires)end()
    },500)
    function ready(e){
      if(e.origin!==desktop||e.source!==popup||e.data?.nonce!==nonce||e.data?.kind!=='mygent-ready'||!officialPage())return
      window.removeEventListener('message',ready)
      if(provider!=='codex'&&e.data.version!==2){
        reject(Error('Update the desktop app to connect this provider.'))
        return end()
      }
      const channel=new MessageChannel()
      state.port=channel.port1
      state.port.onmessage=({data})=>{
        if(data?.kind==='disconnect')return end()
        if(data?.kind==='approved'&&!state.ready&&(data.provider??'codex')===provider){
          state.ready=true
          state.expires=Date.now()+30*60*1000
          resolve()
        }else if(state.ready&&data?.kind==='reply')state.pending.get(data.id)?.(null,data)
      }
      popup.postMessage({kind:'mygent-pair',provider,nonce,path:location.pathname},desktop,[channel.port2])
    }
    window.addEventListener('message',ready)
    window.addEventListener('pagehide',end,{once:true})
  })
}
export function disconnectDesktop(provider='codex',profile){
  if(profile!==undefined)return sessions.get(sessionKey(provider,profile))?.end()
  for(const session of sessions.values())if(session.provider===provider)session.end()
}
export function subscriptionFetch(path,options){
  if(local())return fetch(path,options)
  // Website slot IDs select only previously approved MessagePorts. Strip the
  // slot before crossing the port. Only the desktop window chooses a CLI home.
  const profile=path.split('/').at(-1)
  const alias=slot.test(profile)?profile:''
  if(alias)path=path.slice(0,-alias.length-1)
  const provider=Object.keys(allowed).find(id=>allowed[id].includes(path))
  const session=sessions.get(sessionKey(provider,alias))
  if(!provider||!canSubscribe(provider,alias))throw Error('Connect Mygent desktop first.')
  const {pending,port}=session
  const {signal}=options
  signal?.throwIfAborted()
  const id=crypto.randomUUID()
  return new Promise((resolve,reject)=>{
    function finish(error,data){
      pending.delete(id)
      signal?.removeEventListener('abort',abort)
      clearTimeout(timer)
      if(error)return reject(error)
      try{resolve(new Response(data.body,{status:data.status,headers:{'Content-Type':'application/json'}}))}
      catch{reject(Error('Invalid response from desktop.'))}
    }
    function abort(){
      port.postMessage({kind:'abort',id})
      finish(signal?.reason||Error('Request timed out.'))
    }
    const timer=setTimeout(abort,185000)
    pending.set(id,finish)
    signal?.addEventListener('abort',abort,{once:true})
    port.postMessage({kind:'request',path,id,body:options.body,model:options.headers['X-Mygent-Model'],effort:options.headers['X-Mygent-Effort']})
  })
}

export function mountCompanion(){
  const caller=window.opener,nonce=location.hash.slice(1)
  history.replaceState(null,'',location.pathname)
  const message=document.querySelector('p'),stop=document.querySelector('#disconnect')
  if(!caller||window.top!==window||location.origin!==desktop||location.pathname!=='/subscription-window.html'||
     !/^[a-f0-9-]{36}$/.test(nonce))return
  const profile=document.querySelector('#profile')
  const active=new Map()
  let port,expiry,connected=false,suffix='',routes,provider,name
  function end(){
    connected=false
    clearTimeout(expiry)
    for(const controller of active.values())controller.abort()
    port?.postMessage({kind:'disconnect'})
    port?.close()
    window.close()
  }
  window.addEventListener('pagehide',end,{once:true})
  stop.onclick=end
  async function run(path,body='{}',model,id,effort){
    const controller=new AbortController()
    active.set(id,controller)
    const headers={'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'}
    if(model)headers['X-Mygent-Model']=model
    if(effort)headers['X-Mygent-Effort']=effort
    try{
      return await fetch(path,{method:'POST',headers,body,credentials:'omit',cache:'no-store',redirect:'error',
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(180000)])})
    }finally{active.delete(id)}
  }
  async function receive({data}){
    if(!connected||typeof data?.id!=='string'||!/^[a-f0-9-]{36}$/.test(data.id))return
    const {id,path,body,model,effort}=data
    if(data.kind==='abort'){
      active.get(id)?.abort()
      return
    }
    const reply=(status,body='{}')=>port.postMessage({kind:'reply',id,status,body})
    if(data.kind!=='request'||!routes.includes(path)||typeof body!=='string'||body.length>524288||
      (path!==routes[2]&&(body!=='{}'||model!==undefined))||
      (effort!==undefined&&(provider!=='codex'||!model||!['none','minimal','low','medium','high','xhigh','max'].includes(effort)))||
      (model!==undefined&&(typeof model!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,119}$/.test(model))))return reply(400)
    if(active.has(id)||active.size>=3||active.size&&path!==routes[2])return reply(409)
    if(path===routes[2]){
      try{
        const rows=JSON.parse(body)
        if(!Array.isArray(rows)||!rows.length||rows.some(row=>!['system','user','assistant'].includes(row?.role)||
           typeof row.content!=='string'||Object.keys(row).some(k=>!['role','content'].includes(k))))return reply(400)
      }catch{return reply(400)}
    }
    message.textContent=path===routes[2]?'Waiting for '+name+'…':'Checking '+name+'…'
    try{
      // The website never gets the list of profiles or chooses the local route.
      const response=await run(path+suffix,body,model,id,effort)
      const result=await response.text()
      if(connected)reply(response.status,result)
    }catch{if(connected)reply(503)}
    finally{message.textContent=active.size?'Active requests · '+active.size:'Connected. Close this window to disconnect.'}
  }
  async function request(e){
    if(e.origin!==site||e.source!==caller||e.data?.kind!=='mygent-pair'||e.data.nonce!==nonce||
      !paths.includes(e.data.path)||e.ports.length!==1)return
    window.removeEventListener('message',request)
    provider=e.data.provider??'codex'
    if(typeof provider!=='string'||!Object.hasOwn(allowed,provider))return end()
    routes=allowed[provider]
    const agy=provider==='antigravity'
    name=agy?'Google Antigravity':'ChatGPT'
    document.querySelector('h1').textContent='Connect '+name
    document.querySelector('[data-connect=login]').textContent='Allow and sign in with '+name
    window.opener=null
    port=e.ports[0]
    // Older companions expose only the system profile. Discovery is local,
    // after the opener handshake, and never starts a CLI or reads a quota.
    const selectable=new Set([''])
    if(agy){
      profile.parentElement.firstChild.textContent='Google Antigravity CLI profile';
      profile.options[0].textContent='Existing Antigravity profile';
    }
    try{
      const response=await run(agy?'/bridge/agy-profiles':'/bridge/profiles')
      if(response.ok){
        const {profiles}=await response.json()
        if(Array.isArray(profiles)){
          for(const id of profiles){
            if(typeof id!=='string'||selectable.has(id)||selectable.size>=33)continue
            if(!agy&&id==='Mygent')selectable.add(id)
            else if((agy?/^a-[a-f0-9]{32}$/:/^p-[a-f0-9]{32}$/).test(id)){
              // Profile handles and the selected local route remain in this window.
              selectable.add(id)
              profile.add(new Option('Private account · '+id.slice(2,10),id))
            }
          }
        }
      }
    }catch{}
    if(!selectable.has('Mygent'))profile.querySelector('[value=Mygent]')?.remove()
    if(selectable.size>1)profile.parentElement.hidden=false
    message.textContent='Allow '+site+e.data.path+' to read your account display name, '+name+' limits and model names, send approved chats using your '+name+' quota and receive replies for 30 minutes? Keep this window open.'
    const buttons=document.querySelectorAll('[data-connect]')
    for(const button of buttons){
      button.hidden=false
      button.onclick=async()=>{
        for(const b of buttons)b.disabled=true
        profile.disabled=true
        if(!selectable.has(profile.value))return end()
        suffix=profile.value?'/'+profile.value:''
        message.textContent='Waiting for '+name+'. Complete any requested sign-in in your browser.'
        try{
          const login=agy?'/bridge/agy-login'+suffix:suffix?'/bridge/profile-login'+suffix:'/bridge/login'
          const response=await run(button.dataset.connect==='login'?login:routes[0]+suffix)
          const data=response.ok?await response.json():{}
          if(data.code==='profile-access'){
            message.textContent='Access to this Codex profile is blocked. Add a private account in Mygent desktop and select it here.'
            profile.disabled=false
            for(const b of buttons)b.disabled=false
            return
          }
          if(data.result?.login===(agy?'antigravity':'chatgpt')){
            connected=true
            port.onmessage=receive
            port.postMessage({kind:'approved',provider})
            for(const b of buttons)b.hidden=true
            message.textContent='Connected. Close this window to disconnect.'
            stop.textContent='Disconnect'
            expiry=setTimeout(end,30*60*1000)
            return
          }
        }catch{}
        message.textContent=agy?'Check the Antigravity plugin in Mygent desktop and finish Google sign-in.':'Login unconfirmed. Check that the Codex plugin is installed under Mygent → Models → OAuth. Choose the same profile you signed into, or sign in below.'
        profile.disabled=false
        for(const b of buttons)b.disabled=false
      }
    }
  }
  window.addEventListener('message',request)
  caller.postMessage({kind:'mygent-ready',version:2,nonce},site)
}
