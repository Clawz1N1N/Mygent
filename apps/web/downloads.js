const providers={codex:'ChatGPT',claude:'Claude Code',agy:'Antigravity',copilot:'GitHub Copilot'}
const strings={
  en:{title:'Plugin downloads',connecting:'Connecting',downloading:'Downloading',verifying:'Verifying',installing:'Installing',
    cancelling:'Cancelling',finishing:'Finishing',paused:'Paused',pause:'Pause',resume:'Resume',cancel:'Cancel',error:'Could not update the download.'},
  uk:{title:'Завантаження плагінів',connecting:'Підключення',downloading:'Завантаження',verifying:'Перевірка',installing:'Встановлення',
    cancelling:'Скасування',finishing:'Завершення',paused:'Призупинено',pause:'Пауза',resume:'Продовжити',cancel:'Скасувати',error:'Не вдалося змінити стан завантаження.'}
}
const lang=()=>strings[document.documentElement.lang]||strings.en
const size=bytes=>bytes<1048576?Math.floor(bytes/1024)+' KiB':(bytes/1048576).toFixed(1)+' MiB'
const node=(type,owner)=>{
  const element=document.createElement(type)
  owner.append(element)
  return element
}

// A modal dialog makes sibling elements inert. Parent the panel to the
// current modal and promote it above the dialog's scrolled content.
export function mountDownloads(){
  const desktop=window.mygentDesktop
  if(!desktop?.progress||!desktop.download||document.getElementById('downloadStyle'))return
  const style=node('link',document.head)
  style.id='downloadStyle'
  style.rel='stylesheet'
  style.href=new URL('./downloads.css',import.meta.url).href
  const panel=document.createElement('aside')
  panel.id='pluginDownloads'
  if(panel.showPopover)panel.popover='manual'
  const rows=new Map()
  const dialogs=Array.from(document.querySelectorAll('dialog:modal'))
  function locate(){
    if(!rows.size){panel.remove();return}
    const parent=dialogs.filter(d=>d.isConnected&&d.matches(':modal')).at(-1)||document.body
    if(panel.parentElement!==parent)parent.append(panel)
    if(panel.showPopover&&!panel.matches(':popover-open'))panel.showPopover()
  }
  new MutationObserver(changes=>{
    for(const {target} of changes){
      if(!target.matches('dialog'))continue
      const old=dialogs.indexOf(target)
      if(old!==-1)dialogs.splice(old,1)
      if(target.matches(':modal'))dialogs.push(target)
    }
    locate()
  }).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']})

  function create(id){
    const item=node('div',panel)
    const title=node('div',item)
    node('strong',title).textContent=providers[id]
    const percent=node('span',title)
    const bar=node('progress',item)
    bar.setAttribute('aria-label',providers[id])
    const status=node('small',item)
    const actions=node('div',item)
    const toggle=node('button',actions)
    const cancel=node('button',actions)
    const error=node('small',item)
    error.setAttribute('role','alert')
    const command=async action=>{
      error.textContent=''
      try{
        await desktop.download({id,action})
        refresh()
      }catch{error.textContent=lang().error}
    }
    toggle.type=cancel.type='button'
    toggle.onclick=()=>command(toggle.dataset.action)
    cancel.onclick=()=>command('cancel')
    return {item,update({phase,received,total,index,count}){
      const text=lang()
      const progress=count>1?' · '+(index||1)+'/'+count:''
      const bytes=received||total?' · '+size(received)+(total?' / '+size(total):''):''
      if(total){
        bar.max=total
        bar.value=received
        percent.textContent=Math.floor(received*100/total)+'%'
      }else{
        bar.removeAttribute('value')
        percent.textContent=''
      }
      status.textContent=text[phase]+progress+bytes
      toggle.hidden=!['connecting','downloading','paused'].includes(phase)
      toggle.dataset.action=phase==='paused'?'resume':'pause'
      toggle.textContent=text[toggle.dataset.action]
      cancel.textContent=text.cancel
      cancel.disabled=['finishing','cancelling'].includes(phase)
    }}
  }
  let timer,pending=false,requested=false,settleUntil=0
  async function refresh(){
    if(pending){requested=true;return}
    requested=false
    clearTimeout(timer)
    pending=true
    try{
      const jobs=await desktop.progress()
      panel.setAttribute('aria-label',lang().title)
      for(const [id,row] of rows){
        if(!jobs.some(job=>job.id===id)){
          row.item.remove()
          rows.delete(id)
        }
      }
      for(const job of jobs){
        if(!Object.hasOwn(providers,job.id))continue
        if(!rows.has(job.id))rows.set(job.id,create(job.id))
        rows.get(job.id).update(job)
      }
      locate()
    }catch{
      panel.remove()
    }finally{
      pending=false
      // Don't poll an idle application. WebView2 dispatches the install and
      // status requests independently, so allow for status arriving first.
      if(requested)timer=setTimeout(refresh,0)
      else if(rows.size||performance.now()<settleUntil)
        timer=setTimeout(refresh,document.hidden?6000:350)
    }
  }
  document.addEventListener('visibilitychange',refresh)
  window.addEventListener('mygent:download',()=>{
    settleUntil=performance.now()+3000
    refresh()
  })
  refresh()
}
