import {inspectSkill,call,builtins} from './kernel.js'
const storage='mygent.modules.v1'
const grants='mygent.prompt-grants.v1'
export function installed(){return JSON.parse(localStorage.getItem(storage)||'[]')}
export function active(pkg){
  return installed().some(p=>p.id===pkg.id&&p.hash===pkg.hash&&!p.disabled)
}
export function setEnabled(ids,enabled){
  const targets=new Set(ids)
  const modules=installed()
  const changed=modules.filter(p=>targets.has(p.id)&&Boolean(p.disabled)===enabled)
  if(!changed.length)return
  // Re-enabling is a local availability decision, never a prompt grant.
  revoke(changed.map(p=>p.id))
  for(const pkg of changed)pkg.disabled=!enabled
  localStorage.setItem(storage,JSON.stringify(modules))
}
const payloadHash=p=>digest(new TextEncoder().encode(JSON.stringify([p.id,p.kind,p.description,p.body])))
export async function checkPackage(pkg){
  if(!/^[a-z0-9][a-z0-9._-]{0,95}$/i.test(pkg.id)||!/^[a-f0-9]{64}$/.test(pkg.hash))throw Error('Invalid package metadata')
  if(pkg.kind==='wasm'){
    const runtime=await isolated(pkg,'',true)
    if(runtime==='QuickJS'||runtime==='MicroPython')return runtime+' checksum and syntax verified'
    if(runtime==='WASI Preview 1')return 'WASI text filter checksum and imports verified'
    return 'Wasm checksum and ABI verified'
  }
  if(pkg.kind!=='skill'||typeof pkg.body!=='string'||!pkg.body.trim()||typeof pkg.description!=='string')throw Error('Invalid skill')
  if(pkg.payloadHash&&await payloadHash(pkg)!==pkg.payloadHash)throw Error('Skill content changed')
  return pkg.payloadHash?'Skill content verified':'Reinstall for content verification'
}
function revoke(ids){
  if(!localStorage.getItem(grants))return
  const allowed=JSON.parse(localStorage.getItem(grants))
  for(const id of ids)delete allowed[id]
  localStorage.setItem(grants,JSON.stringify(allowed))
}
export function uninstall(id){
  revoke([id])
  localStorage.setItem(storage,JSON.stringify(installed().filter(m=>m.id!==id)))
}
export async function digest(bytes){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
}
export async function github(rawUrl){
  const url=new URL(rawUrl)
  if(!/^https:\/\/raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+\/[a-f\d]{40}\/[^?#]+$/i.test(url.href))
    throw Error('Потрібне raw.githubusercontent.com з повним commit SHA замість назви гілки')
  const r=await fetch(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
  if(!r.ok) throw Error('GitHub HTTP '+r.status)
  const reader=r.body.getReader(), chunks=[]
  let size=0
  while(true){
    const {done,value}=await reader.read()
    if(done) break
    size+=value.length
    if(size>262144){await reader.cancel();throw Error('Ліміт 256 KiB')}
    chunks.push(value)
  }
  return new File(chunks,url.pathname.split('/').pop())
}
export async function inspect(file){
  if(!file || file.size>262144) throw Error('Select a skill, JS, Python or Wasm tool up to 256 KiB.')
  const extension=/\.(?:[cm]?js|ts|py)$/i.exec(file.name)?.[0]
  let bytes=await file.arrayBuffer(),sourceHash
  if(extension){
    if(file.size>131072)throw Error('Script exceeds 128 KiB.')
    sourceHash=await digest(bytes)
    // The versioned envelope binds interpreter and source to one permission
    // fingerprint, including when transferred using workspace sync.
    const header='Mygent.Script.1\n'+(extension.toLowerCase()==='.py'?'py':'js')+'\n'
    bytes=await new Blob([header,bytes]).arrayBuffer()
  }
  const hash=await digest(bytes)
  if(extension||file.name.toLowerCase().endsWith('.wasm')){
    const id=file.name.slice(0,-(extension?.length||5))
    const binary=Array.from(new Uint8Array(bytes),n=>String.fromCharCode(n)).join('')
    const pkg={id,hash,kind:'wasm',binary:btoa(binary)}
    const runtime=await isolated(pkg,'',true)
    if(typeof runtime==='string')pkg.runtime=runtime
    if(runtime==='QuickJS'||runtime==='MicroPython'){
      pkg.format=runtime
      pkg.sourceHash=sourceHash||await digest(bytes.slice(19))
      pkg.description=runtime+' · isolated text tool'
    }
    return pkg
  }
  const parsed=inspectSkill(new TextDecoder().decode(bytes))
  const pkg={id:parsed.name,hash,kind:'skill',description:parsed.description,body:parsed.body}
  return {...pkg,payloadHash:await payloadHash(pkg)}
}
export function install(pkg){
  installBatch([pkg])
}
export function installBatch(packages){
  if(!packages.length)return
  const ids=new Set(packages.map(p=>p.id))
  const current=installed()
  const disabled=new Set(current.filter(m=>m.disabled).map(m=>m.id))
  const next=[...current.filter(m=>!ids.has(m.id)),...packages.map(p=>disabled.has(p.id)?{...p,disabled:true}:p)]
  call({op:'resolve',modules:[...builtins(),...next.map(({id,kind})=>({id,kind,api:1}))]})
  // Reinstalling a previously trusted version must not reactivate its grant.
  revoke(ids)
  localStorage.setItem(storage,JSON.stringify(next))
}
export async function isolated(pkg,text,validate=false,signal){
  signal?.throwIfAborted()
  if(await digest(Uint8Array.from(atob(pkg.binary),c=>c.charCodeAt(0)))!==pkg.hash)throw Error('Контрольна сума модуля змінилася')
  if(!validate&&!active(pkg))throw Error('Plugin disabled, changed or removed')
  signal?.throwIfAborted()
  const worker=new Worker(new URL('./plugin-worker.js',import.meta.url),{type:'module'})
  return new Promise((resolve,reject)=>{
    const abort=()=>finish(null,'Зупинено')
    let started=false
    let timer=setTimeout(()=>finish(null,'Перевищено час запуску плагіна'),15000)
    function finish(value,error){
      clearTimeout(timer)
      worker.terminate()
      signal?.removeEventListener('abort',abort)
      error?reject(Error(error)):resolve(value)
    }
    signal?.addEventListener('abort',abort,{once:true})
    worker.onmessage=({data})=>{
      if(!validate&&!active(pkg))return finish(null,'Plugin disabled, changed or removed')
      if(data.phase==='execute'&&!started){
        started=true
        clearTimeout(timer)
        timer=setTimeout(()=>finish(null,'Перевищено час плагіна'),2000)
        return
      }
      finish(data.value,data.error)
    }
    worker.onerror=()=>finish(null,'Помилка ізольованого модуля')
    worker.postMessage({binary:pkg.binary,text,validate,phases:true})
  })
}
