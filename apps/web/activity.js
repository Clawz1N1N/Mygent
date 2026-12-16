import {$,node} from './ui.js'
import {uid} from './store.js'

const active=new Map(),muted=new Set()
const tab=uid().slice(0,10)
const key='mygent.activity.'
const saved=name=>{try{return localStorage.getItem(key+name)==='1'}catch{return false}}
const save=(name,value)=>{try{localStorage.setItem(key+name,value?'1':'0')}catch{}}
let enabled=saved('enabled'),previews=saved('preview'),observers=saved('observer')
const lang=(en,uk)=>document.documentElement.lang==='uk'?uk:en
const clean=s=>String(s||'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu,' ').trim().slice(0,190)
const android=()=>location.hostname==='appassets.androidplatform.net'&&window.MygentAndroid?.device
const apple=()=>location.protocol==='mygent:'&&window.webkit?.messageHandlers?.mygentDevice
async function native(action,data={}){
  const body={op:'activity',action,...data}
  if(android())return JSON.parse(window.MygentAndroid.device(JSON.stringify(body)))
  if(apple())return apple().postMessage(body)
}
function stop(id){
  const entry=active.get(id)
  if(entry?.role==='active')entry.stop?.()
}
function dismiss(entry){
  if(active.get(entry.id)!==entry)return
  muted.add(entry.id)
  if(muted.size>128)muted.delete(muted.values().next().value)
  entry.row.hidden=true
  cancelNotification(entry)
}
function cancelNotification(entry){
  clearTimeout(entry.timer)
  entry.timer=null
  entry.browser?.close()
  entry.browser=null
  if(!entry.posted)return
  entry.posted=false
  if(android()||apple()){
    native('activity',{role:'end',id:entry.id}).catch(()=>{})
  }else if(entry.registration){
    entry.registration.getNotifications({tag:entry.tag}).then(notes=>notes.forEach(n=>n.close())).catch(()=>{})
  }
}
async function publish(entry){
  entry.timer=null
  const eligible=()=>enabled&&active.get(entry.id)===entry&&
    (entry.role==='active'||observers&&!muted.has(entry.id))
  if(!eligible())return
  entry.posted=true
  entry.last=Date.now()
  const {id,role,tag}=entry
  const title=clean('Mygent · '+entry.title)
  const body=previews&&entry.preview?entry.preview:entry.status
  try{
    if(android()||apple()){
      await native('activity',{id,role,title,body})
      return
    }
    const reg=await navigator.serviceWorker?.getRegistration()
    if(!eligible())return
    const opts={tag,body,silent:true,requireInteraction:role==='active',data:{kind:'mygent-activity',id,role}}
    if(reg?.active&&reg.showNotification){
      entry.registration=reg
      if(role==='active'&&Notification.maxActions>0)opts.actions=[{action:'stop',title:lang('Stop here','Зупинити тут')}]
      await reg.showNotification(title,opts)
      if(!eligible())(await reg.getNotifications({tag})).forEach(n=>n.close())
    }else{
      const note=new Notification(title,opts)
      entry.browser=note
      note.onclick=()=>window.focus()
      note.onclose=()=>{if(role==='observer'&&entry.browser===note)dismiss(entry)}
    }
  }catch{/* In-app controls remain available without OS permissions. */}
}
function schedule(entry){
  if(!enabled||entry.timer)return
  const delay=Math.max(0,1200-(Date.now()-entry.last))
  entry.timer=setTimeout(()=>publish(entry),delay)
}
export function activity(id,{title,status,preview='',stop:abort,controlsVisible=false}){
  if(!id||!$('taskDock'))return
  const role=abort?'active':'observer'
  let entry=active.get(id)
  if(!entry){
    const row=node('div',null,'activityRow'),text=node('span'),button=node('button')
    row.append(text,button)
    $('taskDock').append(row)
    entry={id,role,tag:'mygent-'+tab+'-'+id,row,text,button,last:0}
    active.set(id,entry)
    button.onclick=()=>entry.role==='active'?stop(id):dismiss(entry)
  }
  if(entry.role!==role){cancelNotification(entry);entry.last=0}
  Object.assign(entry,{title:clean(title),status:clean(status),preview:clean(preview),role,stop:abort})
  entry.row.hidden=role==='observer'&&muted.has(id)
  entry.row.classList.toggle('worker',role==='active')
  entry.text.textContent=entry.title+' · '+(entry.preview||entry.status)
  entry.text.title=entry.text.textContent
  entry.button.hidden=controlsVisible&&!!abort
  entry.button.textContent=abort?lang('Stop here','Зупинити тут'):lang('Dismiss','Закрити')
  if(role==='observer'){
    clearTimeout(entry.expiry)
    entry.expiry=setTimeout(()=>endActivity(id),180000)
  }
  schedule(entry)
}
export function endActivity(id){
  const entry=active.get(id)
  if(!entry)return
  active.delete(id)
  muted.delete(id)
  clearTimeout(entry.expiry)
  cancelNotification(entry)
  entry.row.remove()
}
export function initActivity(){
  const dock=node('div')
  dock.id='taskDock'
  dock.setAttribute('aria-label','Mygent activities')
  document.querySelector('main header').after(dock)
  const box=$('activitySettings')
  const state=node('small')
  function setting(text,value,change){
    const label=node('label',null,'row'),field=node('input')
    field.type='checkbox';field.checked=value
    field.onchange=()=>change(field.checked)
    label.append(field,text)
    box.append(label)
    return field
  }
  function update(){
    main.checked=enabled
    save('enabled',enabled)
    state.textContent=enabled?lang('System updates enabled. Local controls stay available.','Системні сповіщення ввімкнено.'):lang('In-app activity only.','Стан показується в застосунку.')
    for(const entry of active.values()){
      if(enabled&&(observers||entry.role==='active'))schedule(entry)
      else cancelNotification(entry)
    }
  }
  const main=setting(lang('Task notifications','Сповіщення про виконання'),enabled,async value=>{
    try{
      if(!value){
        enabled=false;update()
        if(android()||apple())await native('activityDisable')
        return
      }
      if(android()||apple()){
        const result=await native('activityPermission')
        enabled=result?.enabled===true||result?.permission==='granted'
      }else enabled=await Notification.requestPermission()==='granted'
    }catch{enabled=false}
    update()
  })
  setting(lang('Notify about tasks on other devices','Сповіщати про роботу інших пристроїв'),observers,value=>{
    save('observer',observers=value);update()
  })
  setting(lang('Show AI reply snippets in notifications, including the lock screen','Показувати частини відповідей на екрані блокування'),previews,value=>{
    save('preview',previews=value);update()
  })
  box.append(state)
  update()
  addEventListener('mygent:activity-permission',e=>{enabled=e.detail?.granted===true;update()})
  addEventListener('mygent:activity-stop',e=>stop(e.detail?.id))
  addEventListener('mygent:file-progress',({detail})=>{
    if(!detail.status)return endActivity(detail.id)
    activity(detail.id,detail)
  })
  navigator.serviceWorker?.addEventListener('message',e=>{
    if(e.source!==navigator.serviceWorker.controller)return
    const entry=active.get(e.data?.id)
    if(!entry||entry.tag!==e.data.tag)return
    if(e.data.type==='stop-activity')stop(entry.id)
    if(e.data.type==='dismiss-activity'&&entry.role==='observer')dismiss(entry)
  })
  setInterval(()=>{
    if(enabled&&android())for(const entry of active.values())if(entry.role==='active')schedule(entry)
  },90000)
  addEventListener('pagehide',()=>{for(const entry of active.values())cancelNotification(entry)})
  addEventListener('pageshow',()=>{for(const entry of active.values())schedule(entry)})
}
