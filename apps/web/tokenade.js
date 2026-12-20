// Tokenade's Rust fold engine is installed in Mygent only. Neither the
// foreign manifest nor a user-installed package can choose the binary here.
import {setHistoryTransform} from './providers.js'
import {inspect,install,installed,isolated,active} from './plugins.js'

const pin='ad9368baf6031ed971466e0d4c5677e46ab98fc84693b33edc294d3ddb2e4fd3'
const revision='a3c07953fc71ca9e38d80735465674a35a458a9e'
const id='tokenade'
const storage='mygent.tokenade.chat.'
const turns=new WeakMap()
const encoder=new TextEncoder()
const uk=()=>document.documentElement.lang==='uk'
const t=(en,ua)=>uk()?ua:en
function packageInfo(){return installed().find(p=>p.id===id)}

export async function installTokenade(){
  const response=await fetch(new URL('./tokenade.wasm',import.meta.url),{credentials:'omit',redirect:'error'})
  if(!response.ok)throw Error('Tokenade unavailable')
  const file=new File([await response.arrayBuffer()],id+'.wasm')
  const pkg=await inspect(file)
  if(pkg.hash!==pin)throw Error('Unexpected Tokenade revision')
  const current=packageInfo()
  if(current&&(current.hash!==pin||current.disabled))
    throw Error(t('Enable or remove the existing tokenade plugin first.','Спочатку ввімкніть або видаліть наявний плагін tokenade.'))
  install({...pkg,source:'Tokenade · Mygent edition · MIT · pi-infected/tokenade @ '+revision,
    repository:'https://github.com/pi-infected/tokenade/tree/'+revision})
  dispatchEvent(new Event('mygent:plugin-installed'))
  return pkg
}

export function initTokenade(button,idle,notify){
  let chat,enabled=false,loading=false
  function sync(){
    let pkg
    try{pkg=packageInfo()}catch{}
    if(!pkg||pkg.hash!==pin||pkg.disabled)enabled=false
    button.setAttribute('aria-checked',String(enabled))
    button.title=enabled?t('Tokenade · Disable for this chat','Tokenade · Вимкнути для цього чату'):
      t('Tokenade · Reduce duplicate context and tool output in this chat','Tokenade · Скорочувати повтори контексту й результати інструментів у цьому чаті')
    button.setAttribute('aria-label',button.title)
    button.disabled=loading
  }
  button.onclick=async()=>{
    if(!idle()||loading)return
    const target=chat
    loading=true
    sync()
    try{
      if(!enabled){
        const pkg=packageInfo()
        if(!pkg)await installTokenade()
        else if(pkg.disabled||pkg.hash!==pin||pkg.kind!=='wasm')
          throw Error(t('Review tokenade in Plugins before enabling.','Перевірте tokenade в розділі плагінів.'))
        if(target!==chat)return
      }
      enabled=!enabled
      if(chat)save(chat)
    }catch(e){notify(e.message)}
    finally{loading=false;sync()}
  }
  function save(id){
    chat=id
    try{if(enabled)localStorage.setItem(storage+id,'1');else localStorage.removeItem(storage+id)}
    catch{notify('Tokenade · Session only')}
  }
  for(const event of ['mygent:plugin-installed','storage','mygent:status'])addEventListener(event,sync)
  sync()
  return {
    save,
    open(id){
      chat=id
      enabled=false
      try{enabled=!!id&&localStorage.getItem(storage+id)==='1'}catch{}
      sync()
    },
    start(signal){
      sync()
      if(enabled){
        const savings=new Savings(packageInfo())
        turns.set(signal,savings)
        setHistoryTransform(signal,messages=>savings.history(messages))
      }
    },
    finish(signal){
      const turn=turns.get(signal)
      turns.delete(signal)
      setHistoryTransform(signal,null)
      return turn?.saved||0
    }
  }
}

// Remove JSON formatting outside strings while preserving numbers, duplicate
// keys and escape sequences verbatim. Never parse-and-reserialize large IDs.
function minify(text){
  if(!/^\s*[\[{]/.test(text))return text
  try{JSON.parse(text)}catch{return text}
  let out='',quoted=false
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(c==='"')quoted=!quoted
    if(quoted&&c==='\\'){out+=c+text[++i];continue}
    if(quoted||!/\s/.test(c))out+=c
  }
  return out
}

export class Savings{
  constructor(pkg){
    this.pkg=pkg
    this.saved=0
    this.refs=new Map()
  }
  available(){
    try{return this.pkg?.kind==='wasm'&&this.pkg.hash===pin&&active(this.pkg)}
    catch{return false}
  }
  // The transcript is immutable. Only replace repeated model answers which
  // were already included verbatim in this same recipient's request.
  history(messages){
    if(!this.available())return messages
    const seen=new Map()
    return messages.map((m,i)=>{
      if(m.role!=='assistant'||m.content.length<512)return m
      if(!seen.has(m.content)){seen.set(m.content,i+1);return m}
      const content='[Tokenade · Exact repeat of assistant message at position '+seen.get(m.content)+']'
      this.saved+=m.content.length-content.length
      return {...m,content}
    })
  }
  async observation(text,signal){
    if(!this.available()||text.length<256||this.refs.size>=4||encoder.encode(text).length>65536)return null
    const ref='r'+(this.refs.size+1)
    let value=minify(text)
    if(value===text&&!/^\s*[\[{]/.test(text)){
      try{value=await isolated(this.pkg,text,false,signal)}
      catch{signal?.throwIfAborted();return null}
    }
    if(!this.available())return null
    const duplicate=[...this.refs].find(([,original])=>original===text)
    if(duplicate)value='[Identical to '+duplicate[0]+']'
    const label='[Tokenade · '+ref+' · '+text.length+' chars · expand for original]\n'
    const folded=label+value
    // Compare against what Mygent would actually send, including its 12k cap.
    const baseline=Math.min(12000,text.length)
    if(folded.length>baseline*.9)return null
    this.refs.set(ref,text)
    this.saved+=baseline-folded.length
    return folded
  }
  expand(ref,offset=0){
    if(!this.refs.has(ref)||!Number.isSafeInteger(offset)||offset<0||offset>=this.refs.get(ref).length)
      throw Error('Unknown Tokenade reference or offset')
    const text=this.refs.get(ref)
    let end=Math.min(offset+12000,text.length)
    if(end<text.length&&/[\ud800-\udbff]/.test(text[end-1]))end--
    return {observation:text.slice(offset,end),truncated:end<text.length,nextOffset:end<text.length?end:null}
  }
}

export const savingsFor=signal=>turns.get(signal)
