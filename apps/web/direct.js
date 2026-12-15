// No discovery on public pages. Only contact the current loopback host.
import {snapshot} from './store.js'
const peers=new Map()
let panel, api, checked=false, running
async function call(action,id,data){
  const response=await fetch('./local-mesh',{method:'POST',redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json','X-Mygent-Client':'mesh-v1'},
    signal:AbortSignal.timeout(12000),body:JSON.stringify({action,id,data})})
  if(!response.ok)throw Error('Перевірте з’єднання та розмір даних (до 6 МіБ).')
  return response.json()
}
function badge(){
  const n=[...peers.values()].filter(p=>p.revision&&p.revision!==p.seen).length
  const info=document.getElementById('directBadge')
  info.hidden=!n
  info.textContent=n?'Нові дані з пристроїв · '+n:''
}
async function probe(p){
  try{
    const result=await call('probe',p.id)
    if(result.revision!==null&&!/^[a-f0-9]{64}$/.test(result.revision))throw Error()
    p.revision=result.revision
    p.status='У мережі · доступно чатів '+Number(result.count)
  }catch{
    p.status='Немає зв’язку'
    p.revision=null
  }
  if(p.info)p.info.textContent=p.status+(p.revision&&p.revision!==p.seen?' · нові дані':'')
  badge()
}
async function refresh(){
  if(running)return running
  running=Promise.all([...peers.values()].map(probe))
  try{await running}finally{running=null}
}
function draw(){
  if(!panel||!checked)return
  const {root,section,receive}=panel
  root.replaceChildren()
  for(const p of peers.values()){
    const {box,report,field,button,finish}=section(root,'Прямий зв’язок · '+p.id,
      'TLS 1.3 · X25519 + ML-KEM-768. На цьому пристрої зберігається одна відкрита для цього контакту копія. Наступна публікація її замінить.')
    p.info=document.createElement('p')
    box.append(p.info)
    p.info.textContent=p.status||'Перевірка з’єднання…'
    button('Перевірити',()=>probe(p))
    button('Отримати зміни',async()=>{
      await probe(p)
      if(!p.revision)return report('Немає доступної копії')
      const rev=p.revision
      const result=await receive(await call('pull',p.id))
      report(result)
      if(!result.includes('скасовано')){
        p.seen=rev
        try{localStorage.setItem(p.key,rev)}catch{}
        await probe(p)
      }
    })
    button('Поділитися всіма чатами',async()=>{
      if(!confirm('Надати '+p.id+' доступ до тексту всіх чатів, включно з даними, які ви в них вставляли?'))return
      await call('publish',p.id,await api.getSnapshot())
      p.chat=null
      live.checked=false
      report('Чати доступні цьому пристрою.')
    })
    const live=field('Оновлювати копію поточного чату після відповідей до закриття вкладки','checkbox')
    live.onchange=async()=>{
      p.chat=null
      if(!live.checked)return report('Оновлення зупинено. Остання копія доступна до відкликання.')
      const chat=api.current()
      if(!chat||!confirm('Відкрити для '+p.id+' історію та наступні відповіді в чаті «'+chat.title+'»?')){
        live.checked=false
        return report('Спочатку відкрийте потрібний чат та підтвердьте передачу.')
      }
      try{
        await call('publish',p.id,snapshot([chat]))
        p.chat=chat.id
        p.report=report
        report('Оновлення активні · '+chat.title)
      }catch(e){live.checked=false;report(e.message)}
    }
    button('Відкликати доступ до копії',async()=>{
      p.chat=null
      live.checked=false
      await call('revoke',p.id)
      report('Локальну копію видалено. Раніше отримані дані залишаться на інших пристроях.')
    })
    finish()
  }
  refresh()
}
export function mountDirect(root,section,host,receive){
  panel={root,section,receive}
  api=host
  draw()
}
export async function discover(){
  if(location.hostname!=='127.0.0.1')return
  const {peers:contacts,fingerprint}=await call('list')
  for(const id of contacts){
    const key='mygent:revision:'+fingerprint+':'+id
    let seen
    try{seen=localStorage.getItem(key)}catch{}
    peers.set(id,{id,key,seen})
  }
  checked=true
  draw()
  if(!peers.size)return
  refresh()
  addEventListener('online',refresh)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
  setInterval(()=>{if(!document.hidden)refresh()},60000)
  addEventListener('mygent:turn-complete',({detail:{chat}})=>{
    for(const p of peers.values())if(p.chat===chat.id){
      call('publish',p.id,snapshot([chat])).then(()=>p.report('Копію оновлено'),e=>p.report(e.message))
    }
  })
}
