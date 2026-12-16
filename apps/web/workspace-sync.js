import {node} from './ui.js'
import {uid} from './store.js'
import {installed,digest,inspect,install} from './plugins.js'
import {b64,un64} from './backup.js'
import {mountPeerFiles,receiveFiles} from './peer-files.js'

const limit=4*1024*1024,frameSize=16384
const encode=value=>new TextEncoder().encode(JSON.stringify(value))
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const receive=new Map(),outgoing=new Set(),pendingReview=new Map(),revisions=new Map()
// Subscription grants are scoped to the current verified link ID. Connecting
// a peer with the same display name cannot restore permission.
const subscriptions=new Map()
let timer
let listLinks,refresh,output
function status(message){if(output)output.textContent=message}
async function bundle(){
  const {snapshotProfile}=await import('./profile-sync.js')
  const profile=await snapshotProfile()
  // Explicitly select the portable data. No database enumeration, model stores,
  // browser credentials, device identities or provider secrets.
  const packages=installed().map(({id,kind,binary,hash,description,body})=>
    kind==='wasm'?{id,kind,binary,hash}:{id,kind,body,description})
  const bytes=encode({profile,packages})
  if(bytes.length>limit)throw Error('Workspace exceeds 4 MiB. Use a separate chat backup.')
  return {bytes,hash:await digest(bytes)}
}
// Only the digest is exchanged until the owner approves sending data.
export async function announce(link){
  try{await link.send({kind:'revision',hash:(await bundle()).hash})}
  catch{/* Unavailable stores must not block live sessions. */}
}
async function sendBundle(link,subscription){
  if(outgoing.has(link.id))return
  outgoing.add(link.id)
  try{
    const {bytes,hash}=await bundle()
    if(subscription){
      if(subscription!==subscriptions.get(link.id)||subscription.last===hash||pendingReview.has(link.id))return
    }else if(!confirm('Share chat history, notes, project data, instructions, plugins, skills, API metadata and MCP URLs with '+link.label+'? These may contain private text. Model weights and access credentials are excluded.'))return
    const id=uid()
    pendingReview.delete(link.id)
    for(let offset=0;offset<bytes.length;offset+=frameSize){
      if(!listLinks().some(l=>l.id===link.id))throw Error('Device disconnected.')
      if(subscription&&subscription!==subscriptions.get(link.id))return
      const block=bytes.subarray(offset,offset+frameSize)
      const last=offset+block.length===bytes.length
      // A fast peer may acknowledge before the transport promise resolves.
      // Only throttle between frames. Never overwrite a terminal response.
      if(last)pendingReview.set(link.id,{id,hash,at:Date.now()})
      await link.send({kind:'profile',id,hash,length:bytes.length,offset,block:b64(block)})
      if(!last){
        status('Sending · '+Math.floor((offset+block.length)/bytes.length*100)+'%')
        await new Promise(r=>setTimeout(r,32))
      }
    }
    if(pendingReview.has(link.id))status('Sent to '+link.label+' · awaiting review')
  }catch(error){
    pendingReview.delete(link.id)
    throw error
  }finally{outgoing.delete(link.id)}
}

function update(link){
  const grant=subscriptions.get(link.id)
  if(!grant)return
  const pending=pendingReview.get(link.id)
  if(pending&&Date.now()-pending.at>180000){
    subscriptions.delete(link.id)
    pendingReview.delete(link.id)
    status('No review response. Automatic updates to '+link.label+' stopped.')
    refresh()
    return
  }
  if(!pending)sendBundle(link,grant).catch(error=>{
    if(subscriptions.get(link.id)!==grant)return
    subscriptions.delete(link.id)
    status('Updates stopped: '+error.message)
    refresh()
  })
}

async function reviewPackages(items){
  const current=new Set(installed().map(p=>p.id))
  for(const p of items){
    if(!p||typeof p.id!=='string'||!/^[a-z0-9][a-z0-9._-]{0,95}$/i.test(p.id)||current.has(p.id))continue
    let file
    if(p.kind==='wasm'&&validHash(p.hash)&&typeof p.binary==='string'&&p.binary.length<=350000){
      const bytes=un64(p.binary)
      if(await digest(bytes)!==p.hash)continue
      file=new File([bytes],p.id+'.wasm')
    }else if(p.kind==='skill'&&typeof p.description==='string'&&typeof p.body==='string'){
      file=new File(['---\nname: '+JSON.stringify(p.id)+'\ndescription: '+JSON.stringify(p.description)+'\n---\n'+p.body],'SKILL.md')
    }else continue
    const hash=await digest(await file.arrayBuffer())
    if(!confirm('Install '+p.id+' ('+p.kind+') from this device?\nSHA-256 '+hash+'\nOnly install code from a trusted source.'))continue
    const pkg=await inspect(file)
    if(pkg.id!==p.id||pkg.hash!==hash)continue
    install(pkg)
    current.add(pkg.id)
    dispatchEvent(new Event('mygent:status'))
  }
}
export async function receiveSync(link,p){
  if(p.kind==='files')return receiveFiles(link,p)
  if(p.kind==='revision'&&validHash(p.hash)){
    const local=await bundle()
    revisions.set(link.id,local.hash===p.hash?'Up to date':'Workspace differs · review before importing')
    refresh?.()
    return
  }
  if(p.kind==='byok'){
    const {receiveKeyShare}=await import('./key-share.js')
    return receiveKeyShare(link.label,p.body)
  }
  if(p.kind==='done'||p.kind==='declined'){
    const expected=pendingReview.get(link.id)
    if(!expected||expected.id!==p.id||expected.hash!==p.hash)return
    pendingReview.delete(link.id)
    const grant=subscriptions.get(link.id)
    if(grant&&p.kind==='done')grant.last=p.hash
    if(grant&&p.kind==='declined')subscriptions.delete(link.id)
    status(link.label+(p.kind==='done'?' accepted':' declined')+' the workspace.')
    refresh()
    return
  }
  if(p.kind!=='profile'||!validHash(p.hash)||typeof p.id!=='string'||!/^[a-f0-9]{32}$/.test(p.id)||
    !Number.isSafeInteger(p.length)||p.length<1||p.length>limit||typeof p.block!=='string'||p.block.length>21848)return
  if(p.offset===0){
    const state={id:p.id,hash:p.hash,data:new Uint8Array(p.length),offset:0}
    receive.set(link.id,state)
    setTimeout(()=>{if(receive.get(link.id)===state)receive.delete(link.id)},60000)
  }
  const state=receive.get(link.id)
  if(!state||state.id!==p.id||state.offset!==p.offset||state.hash!==p.hash||state.data.length!==p.length)return
  const bytes=un64(p.block)
  if(bytes.length!==Math.min(frameSize,p.length-p.offset))return
  state.data.set(bytes,p.offset)
  state.offset+=bytes.length
  if(state.offset!==p.length)return
  receive.delete(link.id)
  if(await digest(state.data)!==p.hash)throw Error('Incomplete workspace')
  const {profile,packages}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(state.data))
  if(!Array.isArray(packages)||packages.length>100)throw Error('Invalid package list')
  const {previewProfile}=await import('./profile-sync.js')
  const {summary,apply}=await previewProfile(profile)
  if(!confirm('Review changes from '+link.label+'\n'+summary+'\nPlugins to review · '+packages.length+'\nMerge as copies? Review imported notes before use.'))
    return link.send({kind:'declined',id:p.id,hash:p.hash})
  // Don't transitively republish a different device's newly imported data.
  // A user can re-enable automatic sending after reviewing the new workspace.
  const paused=subscriptions.size>0
  if(paused){subscriptions.clear();refresh()}
  await apply()
  await reviewPackages(packages)
  await link.send({kind:'done',id:p.id,hash:p.hash})
  status('Saved. Reload to use imported chats and review new settings. Save your draft first.'+(paused?' Outgoing automatic sync stopped after import.':''))
  if(confirm('Workspace saved. Reload now? Live connections and unsaved drafts will close.'))location.reload()
}
export function mountSync(root,getLinks){
  listLinks=getLinks
  const box=node('section',null,'hub-section')
  box.append(node('h3','Workspace sync'),node('p','Send a reviewable snapshot to a paired device. Includes chat text and notes. Local models, microphone data and sign-in sessions stay here.'))
  output=node('output')
  const list=node('div')
  refresh=()=>{
    list.replaceChildren()
    const links=listLinks()
    for(const map of [pendingReview,receive,revisions,subscriptions])
      for(const id of map.keys())if(!links.some(l=>l.id===id))map.delete(id)
    if(!subscriptions.size&&timer){clearInterval(timer);timer=null}
    if(subscriptions.size&&!timer)timer=setInterval(()=>listLinks().forEach(update),60000)
    if(!links.length)list.append(node('small','Enable a live link on both devices first.'))
    for(const link of links){
      const action=node('button','Sync with '+link.label)
      action.onclick=()=>sendBundle(link).catch(e=>status(e.message))
      const label=node('label','Send changes to '+link.label+' every minute during this connection')
      const enable=node('input')
      enable.type='checkbox'
      enable.checked=subscriptions.has(link.id)
      enable.onchange=()=>{
        if(!enable.checked)subscriptions.delete(link.id)
        else if(confirm('Automatically share the current workspace and future changes with '+link.label+' until this link closes? This includes chat history, notes, instructions, plugin files, API profile metadata and MCP addresses. Check for private text before enabling. The recipient must approve each import. Local models, files in the private workspace and credentials are not included.')){
          subscriptions.set(link.id,{})
          update(link)
        }
        refresh()
      }
      label.prepend(enable)
      list.append(action,node('small',revisions.get(link.id)||'Comparing portable data…'),label)
    }
  }
  box.append(list,output)
  root.append(box)
  mountPeerFiles(root,getLinks,node)
  addEventListener('mygent:links',refresh)
  addEventListener('mygent:turn-complete',()=>{for(const l of getLinks())announce(l)})
  refresh()
  import('./profile-sync.js').then(m=>m.mountReview(root)).catch(()=>status('Profile review is unavailable.'))
  import('./key-share.js').then(m=>m.mountKeyShare(root,()=>getLinks().map(l=>({
    id:l.id,label:l.label,send:body=>l.send({kind:'byok',body})
  })))).catch(()=>status('Key sharing is unavailable.'))
}
