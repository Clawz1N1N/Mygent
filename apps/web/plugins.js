import {inspectSkill,call,builtins} from './kernel.js'
const storage='mygent.modules.v1'
const grants='mygent.prompt-grants.v1'
export function installed(){return JSON.parse(localStorage.getItem(storage)||'[]')}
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
  if(!file || file.size>262144) throw Error('Виберіть SKILL.md або .wasm до 256 KiB')
  const bytes=await file.arrayBuffer()
  const hash=await digest(bytes)
  if(file.name.toLowerCase().endsWith('.wasm')){
    const id=file.name.slice(0,-5)
    const binary=Array.from(new Uint8Array(bytes),n=>String.fromCharCode(n)).join('')
    const pkg={id,hash,kind:'wasm',binary:btoa(binary)}
    await isolated(pkg,'',true)
    return pkg
  }
  const parsed=inspectSkill(new TextDecoder().decode(bytes))
  return {id:parsed.name,hash,kind:'skill',description:parsed.description,body:parsed.body}
}
export function install(pkg){
  installBatch([pkg])
}
export function installBatch(packages){
  if(!packages.length)return
  const ids=new Set(packages.map(p=>p.id))
  const next=[...installed().filter(m=>!ids.has(m.id)),...packages]
  call({op:'resolve',modules:[...builtins(),...next.map(({id,kind})=>({id,kind,api:1}))]})
  // Reinstalling a previously trusted version must not reactivate its grant.
  revoke(ids)
  localStorage.setItem(storage,JSON.stringify(next))
}
export async function isolated(pkg,text,validate=false,signal){
  signal?.throwIfAborted()
  if(await digest(Uint8Array.from(atob(pkg.binary),c=>c.charCodeAt(0)))!==pkg.hash)throw Error('Контрольна сума модуля змінилася')
  signal?.throwIfAborted()
  const worker=new Worker(new URL('./plugin-worker.js',import.meta.url),{type:'module'})
  return new Promise((resolve,reject)=>{
    const abort=()=>finish(null,'Зупинено')
    const timer=setTimeout(()=>finish(null,'Перевищено час плагіна'),2000)
    function finish(value,error){
      clearTimeout(timer)
      worker.terminate()
      signal?.removeEventListener('abort',abort)
      error?reject(Error(error)):resolve(value)
    }
    signal?.addEventListener('abort',abort,{once:true})
    worker.onmessage=({data})=>finish(data.value,data.error)
    worker.onerror=()=>finish(null,'Помилка ізольованого модуля')
    worker.postMessage({binary:pkg.binary,text,validate})
  })
}
