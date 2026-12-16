import {$,node} from './ui.js'

// Live controls outlive dismissible notifications. Never derive an action
// from free text such as the device name or a model's status message.
const controls=new Map()
let dock
const label=(en,uk)=>document.documentElement.lang==='uk'?uk:en
function render(host){
  const rows=[]
  for(const state of controls.values()){
    const {main,worker,stopMain,stopWorker,reply}=state
    const row=node('div',null,'turnControls')
    row.setAttribute('role','group')
    row.setAttribute('aria-label',label('Remote control · ','Керування · ')+main)
    const name=node('span',label('Main · ','Головний · ')+main)
    name.dir='auto'
    row.append(name)
    function add(action,text,fn){
      if(!fn)return
      const button=node('button',text)
      button.type='button'
      button.dataset.turnAction=action
      button.onclick=async()=>{
        if(controls.get(state.key)!==state)return
        button.disabled=true
        try{await fn()}finally{button.disabled=false}
      }
      row.append(button)
    }
    if(reply)add('reply',label('Message','Написати'),()=>reply(host!==dock))
    add('worker',label('Stop on ','Зупинити на ')+worker,stopWorker)
    add('main',label('Stop on main','Зупинити на головному'),stopMain)
    rows.push(row)
  }
  host.replaceChildren(...rows)
}
function refresh(){
  if(dock)render(dock)
  for(const box of document.querySelectorAll('[data-live-controls]'))render(box)
}
export function initRemoteConsole(){
  dock=node('div')
  dock.id='turnConsole'
  $('taskDock').before(dock)
  window.addEventListener('mygent:language',refresh)
  new MutationObserver(records=>{
    for(const record of records)for(const el of record.addedNodes){
      if(el.nodeType!==1)continue
      if(el.matches('[data-live-controls]'))render(el)
      for(const box of el.querySelectorAll('[data-live-controls]'))render(box)
    }
  }).observe(document.body,{childList:true,subtree:true})
}
export function setControls(key,state){
  const old=controls.get(key)
  clearTimeout(old?.expiry)
  if(!state){
    if(controls.delete(key))refresh()
    return
  }
  // Token deltas do not move focus off a button.
  const same=old&&old.id===state.id&&old.step===state.step&&old.main===state.main&&
    old.worker===state.worker&&!!old.reply===!!state.reply&&old.chat===state.chat
  const current=same?old:{key,...state}
  if(state.remote)current.expiry=setTimeout(()=>setControls(key,null),180000)
  if(!same){controls.set(key,current);refresh()}
}
