import {presets,endpoint,isSubscription} from './providers.js'
import {uid} from './store.js'

// No public key getter. The account store supplies operations on one in-memory profile.
let accounts
const used=new Set()
const fields=['provider','baseUrl','model','label']
const validText=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n&&s===s.trim()&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s)
const validKey=k=>typeof k==='string'&&/^[\x21-\x7e]{1,4096}$/.test(k)
const same=(a,b)=>fields.every(k=>a[k]===b[k])
const describe=a=>a.label+'\nProvider · '+a.provider+'\nEndpoint · '+a.baseUrl+'\nModel · '+a.model
const device=label=>validText(label,240)
const packetFields=new Set([...fields,'key','nonce'])

export function registerKeyShare(operations){
  accounts=operations
}

function eligible(a){
  if(!a||a.oauth||a.cliProfile||!validText(a.label,60)||!validText(a.model,180)||!validText(a.baseUrl,512))return false
  if(/^gguf:/i.test(a.model)||/(?:^|\s)(?:bearer\s|sk-|ghp_)/i.test(a.model+' '+a.label))return false
  const preset=presets.find(p=>p.id===a.provider)
  if(!preset||isSubscription(a.provider)||['browser','ollama','local-hf'].includes(a.provider))return false
  try{
    const url=new URL(a.baseUrl)
    if(url.protocol!=='https:'||!url.hostname.includes('.')||/(^|\.)(localhost|local|internal)\.?$|^[\d.]+$/i.test(url.hostname))return false
    if(/(?:^|\/)(?:sk-|ghp_|token\/|key\/|[a-z0-9_-]{32,})/i.test(decodeURIComponent(url.pathname)))return false
    return endpoint(a,preset)===a.baseUrl.replace(/\/+$/,'')
  }catch{return false}
}

export function receiveKeyShare(label,body){
  if(!accounts||!device(label)||!eligible(body)||!validKey(body.key)||
     typeof body.nonce!=='string'||!/^[0-9a-f]{32}$/.test(body.nonce)||used.has(body.nonce)||
     Object.keys(body).some(k=>!packetFields.has(k)))return false
  const matches=accounts.list().filter(a=>a.enabled===false&&eligible(a)&&same(a,body))
  if(matches.length!==1)return false
  const target=matches[0]
  const warning=target.hasKey?'REPLACE the existing key in memory?':'Accept one API key in memory?'
  if(!confirm(warning+'\nFrom paired device · '+label+'\n\n'+describe(target)+
    '\n\nOnly accept keys from your own trusted devices. The profile stays disabled. Reloading clears the key.'))return false
  if(!accounts.accept(target,body.key))return false
  if(used.size>=512)used.delete(used.values().next().value)
  used.add(body.nonce)
  return true
}

export function mountKeyShare(root,listLinks){
  const box=document.createElement('section')
  box.className='hub-section key-share'
  root.append(box)
  function add(tag,text){
    const el=document.createElement(tag)
    el.textContent=text
    box.append(el)
    return el
  }
  add('h3','Share one API key')
  add('p','Only keys you entered in the API tab can be shared. Use your own verified live link. The other device must have one matching disabled HTTPS profile. Local models and sign-in credentials stay here.')
  const select=(label)=>{
    const el=add('select','')
    el.setAttribute('aria-label',label)
    return el
  }
  const profile=select('API key profile')
  const peer=select('Receiving device')
  const send=add('button','Review key transfer')
  send.type='button'
  const output=add('output','')
  output.setAttribute('aria-live','polite')
  let sending=false
  const available=()=>accounts?.list().filter(a=>a.typed&&a.hasKey&&eligible(a))||[]
  const links=()=>listLinks().filter(l=>device(l.label))
  function update(){send.disabled=sending||!profile.value||!peer.value}
  function fill(field,options,placeholder){
    const selected=field.value
    field.replaceChildren(new Option(placeholder,''))
    for(const {id,label} of options)field.add(new Option(label,id,false,id===selected))
    field.disabled=!options.length||sending
  }
  function refresh(){
    const candidates=available().map(a=>({id:a.id,label:[a.label,a.provider,a.model,a.baseUrl].join(' · ')}))
    const devices=links()
    fill(profile,candidates,candidates.length?'Select an API profile':'No eligible keys in memory')
    fill(peer,devices,devices.length?'Select your paired device':'No live links')
    update()
  }
  profile.onchange=peer.onchange=update
  send.onclick=async()=>{
    if(sending)return
    const source=available().find(a=>a.id===profile.value)
    const link=links().find(l=>l.id===peer.value)
    if(!source||!link){refresh();return}
    output.textContent=''
    if(!confirm('Send one API key to your own paired device?\nTo · '+link.label+'\n\n'+describe(source)+
      '\n\nThe recipient can use this key and incur charges. Check the paired device identity and exact destination.'))return
    sending=true
    refresh()
    try{
      const current=links().find(l=>l.id===link.id&&l.label===link.label)
      if(!current)throw Error()
      const {provider,baseUrl,model,label}=source
      await accounts.send(source,key=>{
        if(!validKey(key))throw Error()
        return current.send({provider,baseUrl,model,label,key,nonce:uid()})
      })
      output.textContent='Sent over the paired link. Confirm receipt on your other device.'
    }catch{
      output.textContent='Transfer unavailable. Check the live link and API profile.'
    }finally{
      sending=false
      profile.value=peer.value=''
      refresh()
    }
  }
  const listener=new AbortController()
  for(const event of ['mygent:status','mygent:accounts-changed','mygent:links']){
    window.addEventListener(event,()=>{
      if(box.isConnected)refresh()
      else listener.abort()
    },{signal:listener.signal})
  }
  refresh()
}
