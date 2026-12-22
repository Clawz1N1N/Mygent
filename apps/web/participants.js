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
      if(Array.isArray(stored)&&stored.length>=2&&stored.every(x=>typeof x==='string'))return stored
    }catch{}
    return null
  }
  function save(id,items){
    if(!items){local.delete(id);removeParticipants(id);return}
    local.set(id,items)
    try{localStorage.setItem(storageKey(id),JSON.stringify(items))}catch{}
  }
  function defaults(profiles){
    // Only suggest the selected route, never all stored accounts.
    return route().map(a=>a.id).filter(id=>profiles.some(a=>a.id===id))
  }
  function ids(){
    const profiles=route.profiles(),selected=load()||defaults(profiles)
    const ids=selected.map(id=>profiles.findIndex(a=>a.id===id)+1)
    return ids.includes(0)?[]:ids
  }
  function refresh(){
    trigger.hidden=!['parallel','team'].includes($('mode').value)
    trigger.title=ids().length>=2?'Participants · '+ids().join(' → '):'Select at least two participants'
    trigger.setAttribute('aria-label',trigger.title)
  }
  function edit(){
    const profiles=route.profiles(),previous=load()||defaults(profiles)
    const dialog=node('dialog'),head=node('div',null,'row')
    head.append(node('h2','Participants'),button('x','Close',()=>dialog.close()))
    dialog.append(head,node('p','This selection belongs to the current conversation. Team runs in this order. Parallel shares the same task with each selection.'))
    dialog.append(node('p','Use the same profile more than once to run independent agents.'))
    const fields=node('div')
    const selected=previous.slice()
    while(selected.length<2)selected.push('')
    function draw(){
      fields.replaceChildren()
      for(const [i,value] of selected.entries()){
        const line=node('div',null,'row'),label=node('label','Participant '+(i+1)),select=node('select')
        select.add(new Option('Choose a profile',''))
        for(const a of profiles)select.add(new Option(author(a),a.id,false,value===a.id))
        if(value&&!profiles.some(a=>a.id===value))select.options[0].text='Unavailable · choose a replacement'
        select.onchange=()=>{selected[i]=select.value}
        label.append(select);line.append(label)
        if(selected.length>2)line.append(button('x','Remove participant '+(i+1),()=>{selected.splice(i,1);draw()}))
        fields.append(line)
      }
    }
    draw()
    const add=node('button','＋ Participant')
    add.onclick=()=>{selected.push('');draw();fields.lastElementChild.querySelector('select').focus()}
    dialog.append(fields,add)
    const actions=node('div',null,'row'),apply=node('button','Apply','primary push')
    const reset=node('button','Use default order'),status=node('small')
    actions.append(reset,apply)
    dialog.append(status,actions)
    apply.onclick=()=>{
      const items=selected.slice()
      if(items.includes('')){
        status.textContent='Choose a profile for each participant.'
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
