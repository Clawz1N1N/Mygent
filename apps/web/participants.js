import {$,node,button} from './ui.js'
import {author} from './parallel.js'

const storageKey=id=>'mygent.participants.v1.'+id
export function removeParticipants(id){try{localStorage.removeItem(storageKey(id))}catch{}}
export function initParticipants(route,chat,project){
  const trigger=button('route','Participants',edit)
  trigger.type='button'
  trigger.id='participants'
  $('runMode').after(trigger)
  const local=new Map()
  const key=()=>chat()?.id||'draft.'+(project()||'personal')
  function load(){
    if(local.has(key()))return local.get(key())
    try{
      const stored=JSON.parse(localStorage.getItem(storageKey(key())))
      if(Array.isArray(stored)&&[2,3].includes(stored.length)&&stored.every(x=>typeof x==='string'))return stored
    }catch{}
    return null
  }
  function save(id,items){
    if(!items){local.delete(id);removeParticipants(id);return}
    local.set(id,items)
    try{localStorage.setItem(storageKey(id),JSON.stringify(items))}catch{}
  }
  function ids(){
    const profiles=route.profiles(),selected=load()
    if(!selected)return profiles.slice(0,3).map((_,i)=>i+1)
    const ids=selected.map(id=>profiles.findIndex(a=>a.id===id)+1)
    return ids.includes(0)||new Set(ids).size!==ids.length?[]:ids
  }
  function refresh(){
    trigger.hidden=!['parallel','team'].includes($('mode').value)
    trigger.title=ids().length>=2?'Participants · '+ids().join(' → '):'Select two or three available participants'
    trigger.setAttribute('aria-label',trigger.title)
  }
  function edit(){
    const profiles=route.profiles(),previous=load()||profiles.slice(0,3).map(a=>a.id)
    const dialog=node('dialog'),head=node('div',null,'row')
    head.append(node('h2','Participants'),button('x','Close',()=>dialog.close()))
    dialog.append(head,node('p','This selection belongs to the current conversation. Team runs in this order. Parallel shares the same task with each selection.'))
    const fields=[]
    for(let i=0;i<3;i++){
      const label=node('label',$('mode').value==='team'?['Research','Solution','Review'][i]:'Participant '+(i+1))
      const select=node('select')
      select.add(new Option(i===2?'Optional':'Choose a profile',''))
      for(const a of profiles)select.add(new Option(author(a),a.id,false,previous[i]===a.id))
      if(previous[i]&&!profiles.some(a=>a.id===previous[i]))select.options[0].text='Unavailable · choose a replacement'
      fields.push(select)
      label.append(select);dialog.append(label)
    }
    const actions=node('div',null,'row'),apply=node('button','Apply','primary push')
    const reset=node('button','Use default order'),status=node('small')
    actions.append(reset,apply)
    dialog.append(status,actions)
    apply.onclick=()=>{
      const items=fields.map(s=>s.value)
      if(!items[2])items.pop()
      if(items.includes('')||new Set(items).size!==items.length){
        status.textContent='Choose at least two different profiles.'
        return
      }
      save(key(),items)
      dialog.close()
    }
    reset.onclick=()=>{save(key(),null);dialog.close()}
    dialog.onclose=()=>{refresh();dialog.remove()}
    document.body.append(dialog)
    dialog.showModal()
  }
  $('mode').addEventListener('change',refresh)
  addEventListener('mygent:accounts-changed',refresh)
  refresh()
  return {ids,refresh,moveTo(id){
    if(!chat()){save(id,load());save(key(),null)}
  }}
}
