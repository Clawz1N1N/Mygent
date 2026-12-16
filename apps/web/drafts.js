// Drafts live outside the profile and all backup/mesh serializers. Never persist
// attachments, model credentials, device destinations or tool approvals.
const prefix='mygent.draft.v1.'
const preference='mygent.keepDrafts'
const lastKey='mygent.lastDraft'
const memory=new Map()
const persistent=()=>{try{return localStorage.getItem(preference)!=='off'}catch{return false}}
function clearStorage(){
  try{
    const keys=Object.keys(localStorage).filter(k=>k.startsWith(prefix))
    for(const k of keys)localStorage.removeItem(k)
    localStorage.removeItem(lastKey)
    return true
  }catch{return false}
}
export const chatKey=id=>prefix+'chat.'+id
export const newKey=id=>prefix+'new.'+(id||'personal')
function read(key){
  if(memory.has(key))return memory.get(key)
  if(!persistent())return null
  try{
    const data=JSON.parse(localStorage.getItem(key))
    if(typeof data?.text==='string'&&data.text.length<=64000)return data
  }catch{}
  return null
}
export function removeDraft(key){
  memory.delete(key)
  try{localStorage.removeItem(key)}catch{}
}
export function hasDraft(key){const item=read(key);return !!(item?.text||item?.quotes?.length)}
export function initDrafts(input,mode,notify,quotes){
  let key=newKey(),failed=false
  const enabled=document.getElementById('keepDrafts'),clear=document.getElementById('clearDrafts')
  const uk=()=>document.documentElement.lang==='uk'
  const say=(a,b)=>uk()?b:a
  function settings(){
    enabled.checked=persistent()
    enabled.nextElementSibling.textContent=say('Save unsent messages on this device','Зберігати ненадіслані повідомлення на цьому пристрої')
    document.getElementById('draftNote').textContent=say('Drafts use unencrypted local storage. Text, selected excerpts and mode are retained.','Локально зберігаються текст, цитати й режим. Чернетки не шифруються.')
    clear.textContent=say('Clear message drafts','Видалити чернетки повідомлень')
  }
  enabled.onchange=()=>{
    const value=enabled.checked
    if(!value&&!confirm(say('Remove saved drafts and keep new drafts in this tab only?','Видалити збережені чернетки та зберігати нові лише в цій вкладці?')))return settings()
    try{
      localStorage.setItem(preference,value?'on':'off')
      if(!value&&!clearStorage())throw Error()
      save()
    }catch{notify(say('Could not update local storage.','Не вдалося оновити локальне сховище.'))}
    settings()
    window.dispatchEvent(new Event('mygent:drafts'))
  }
  clear.onclick=()=>{
    if(!confirm(say('Delete all unsent message drafts on this device, including this one?','Видалити всі чернетки на цьому пристрої разом із поточною?')))return
    memory.clear()
    if(!clearStorage())notify(say('Storage unavailable. Check site data.','Сховище недоступне. Перевірте дані сайту.'))
    if(!input.readOnly){quotes.set([]);input.value='';input.dispatchEvent(new Event('input'))}
    window.dispatchEvent(new Event('mygent:drafts'))
  }
  settings()
  window.addEventListener('mygent:language',settings)
  function save(){
    if(input.readOnly)return
    if(!input.value&&!quotes.get().length){removeDraft(key);return}
    const data={text:input.value,quotes:quotes.get(),mode:mode.value,at:Date.now()}
    if(!persistent()){memory.set(key,data);return}
    try{
      localStorage.setItem(key,JSON.stringify(data))
      memory.delete(key)
      try{sessionStorage.setItem(lastKey,key)}catch{}
      try{localStorage.setItem(lastKey,key)}catch{}
    }catch{
      memory.set(key,data)
      if(!failed)notify('Draft saved in this tab only. Browser storage unavailable.')
      failed=true
    }
  }
  function open(chat,project){
    key=chat?chatKey(chat.id):newKey(project)
    const item=read(key)
    quotes.set(item?.quotes)
    input.value=item?.text||''
    if(item&&[...mode.options].some(o=>o.value===item.mode)){
      mode.value=item.mode
      mode.dispatchEvent(new Event('change'))
    }
  }
  input.addEventListener('input',save)
  mode.addEventListener('change',()=>{if(input.value||quotes.get().length)save()})
  return {
    open,save,
    resume(entries){
      let last
      try{last=sessionStorage.getItem(lastKey)}catch{}
      if(!last||!hasDraft(last))try{last=localStorage.getItem(lastKey)}catch{}
      if(!last||!last.startsWith(prefix)||!hasDraft(last))return null
      const chat=entries.find(e=>e.messages&&chatKey(e.id)===last)
      if(chat)return [chat]
      const project=entries.find(e=>e.kind==='project'&&newKey(e.id)===last)
      if(project)return [null,project.id]
      return null
    },
    erase(){removeDraft(key);quotes.set([])},
    sent(chat){removeDraft(key);quotes.set([]);if(chat)key=chatKey(chat.id)},
    resetProject(project){
      if(key===newKey(project))open(null)
    }
  }
}
