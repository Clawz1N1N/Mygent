let runtime, standard, compactStandard, guide=''
export async function boot() {
  const [binary,manifest] = await Promise.all(['kernel.wasm','standard.json'].map(async path=>{
    const r=await fetch(new URL(path,import.meta.url))
    if(!r.ok) throw Error('Ядро недоступне: '+path)
    return path.endsWith('.json')?r.json():r.arrayBuffer()
  }))
  runtime=(await WebAssembly.instantiate(binary)).instance.exports
  standard=call({op:'resolve',modules:manifest})
  // Optional on an upgrade from an older offline cache. Retain the full
  // prompt if this particular asset is not yet available.
  compactStandard=standard
  try{
    const r=await fetch(new URL('harness-guide.txt',import.meta.url))
    if(r.ok){
      const text=(await r.text()).trim()
      if(text.startsWith('Mygent capability map.'))guide=text
    }
  }catch{}
  try{
    const response=await fetch(new URL('small-model.txt',import.meta.url))
    if(!response.ok)return
    const text=(await response.text()).trim().replaceAll('\r\n','\n')
    if(text.startsWith('You are Mygent.'))compactStandard=standard.map(m=>{
      if(m.id==='mygent.agent')return {...m,text:''}
      if(m.id==='mygent.permissions')return {...m,text:m.text+'\n\n'+text}
      if(m.id==='mygent.completion'||m.id==='mygent.quality')return {...m,text:''}
      return m
    })
  }catch{}

}
export function call(message){
  if(!runtime) throw Error('Ядро ще не готове')
  const data=new TextEncoder().encode(JSON.stringify(message))
  const input=runtime.prepare(data.length)
  if(!input) throw Error('Запит до ядра завеликий')
  new Uint8Array(runtime.memory.buffer,input,data.length).set(data)
  const length=runtime.execute()
  const result=JSON.parse(new TextDecoder().decode(new Uint8Array(runtime.memory.buffer,runtime.output(),length)))
  if(result.error) throw Error(result.error)
  return result.ok
}
export function inspectSkill(text){return call({op:'skill',text})}
export function builtins(){return standard.map(m=>({...m}))}
export function requireRight(id,effect){
  const module=standard.find(m=>m.id===id)
  if(!module||call({op:'authorize',module,effect})!=='allow')throw Error('Операція не дозволена профілем Б')
}
const memoryKey='mygent.facts.v1'
export function facts(){
  return JSON.parse(localStorage.getItem(memoryKey)||'[]')
}
export function saveFacts(data){
  if(data.length>100 || data.some(s=>!s || s.length>1024)) throw Error('Ліміт пам’яті — 100 нотаток до 1024 символів')
  localStorage.setItem(memoryKey,JSON.stringify(data))
}
export function recall(goal){
  const words=goal.toLowerCase().match(/[\p{L}\d]{3,}/gu)||[]
  return facts().map(text=>({text,score:words.filter(w=>text.toLowerCase().includes(w)).length}))
    .filter(m=>m.score).sort((a,b)=>b.score-a.score).slice(0,5).map(m=>m.text)
}
export function smallModel(model=''){
  return model.split(/[-_/: ]/).some(part=>/^\d+(?:\.\d+)?b$/i.test(part)&&Number(part.slice(0,-1))>0&&Number(part.slice(0,-1))<=1)
}
export function compose({instructions='',memory='',skill='',extensions='',model='',harness=false,efficient=false}) {
  const active=efficient||smallModel(model)?compactStandard:standard
  if(harness)extensions=[guide,efficient?'Latency mode. Answer directly. Avoid recaps, optional calls and duplicate checks. Batch independent reads. Keep all required output, evidence and verification.':'',extensions].filter(Boolean).join('\n')
  const modules=extensions?[...active,{id:'mygent.extensions',api:1,kind:'prompt',requires:['mygent.permissions'],text:extensions}]:active
  return call({op:'compose',modules,instructions,memory,skill})
}
