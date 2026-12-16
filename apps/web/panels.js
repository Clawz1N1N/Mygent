import {$,node,icon} from './ui.js'
import {inventory} from './registry.js'
import {peersOnline} from './direct.js'
import {webPeers} from './hub.js'
import {connected,manageMcp} from './mcp-client.js'

export function initPanels(profile,idle){
  const sources={
    devices:()=>[...peersOnline(),...webPeers()],
    mcp:()=>connected(),
    plugins:()=>inventory().map(p=>p.label+' · '+p.status),
    backups:()=>JSON.parse(localStorage.getItem('mygent.backupLog')||'[]').map(({time,label})=>label+' · '+new Date(time).toLocaleString()),
    skills:()=>profile().skills.map(s=>(profile().skill===s.id?'✓ ':'')+s.name)
  }
  let active,pinned=false,timer
  function close(restore=false){
    clearTimeout(timer)
    if(!active)return
    const {popup,toggle}=active
    active=null;pinned=false
    popup.hidden=true
    toggle.setAttribute('aria-expanded','false')
    toggle.setAttribute('aria-pressed','false')
    if(restore)toggle.focus({preventScroll:true})
  }
  document.addEventListener('pointerdown',e=>{
    if(active&&!active.section.contains(e.target)&&!active.popup.contains(e.target))close()
  },true)
  document.addEventListener('keydown',e=>{
    if(!active||e.key!=='Escape')return
    e.stopImmediatePropagation();e.preventDefault();close(true)
  },true)
  document.addEventListener('focusin',e=>{
    if(active&&!active.section.contains(e.target)&&!active.popup.contains(e.target))close()
  })
  for(const section of document.querySelectorAll('[data-panel]')){
    const key=section.dataset.panel
    const entry=section.querySelector('button')
    const toggle=node('button',null,'panelToggle')
    toggle.append(...entry.childNodes)
    icon(entry,'down')
    entry.className='panelOpen icon'
    section.prepend(toggle)
    const count=node('small',null,'panelCount')
    const popup=node('section',null,'workspaceFlyout')
    popup.id='panel-'+key
    popup.hidden=true
    popup.setAttribute('role','region')
    toggle.setAttribute('aria-controls',popup.id)
    toggle.setAttribute('aria-expanded','false')
    toggle.setAttribute('aria-pressed','false')
    toggle.append(count)
    const head=node('div',null,'row flyoutHead'),title=node('strong')
    const manage=node('button',null,'push'),dismiss=node('button',null,'icon')
    icon(dismiss,'x')
    head.append(title,manage,dismiss)
    const list=node('div',null,'flyoutRows')
    list.tabIndex=0
    popup.append(head,list)
    section.append(popup)
    const panel={popup,section,toggle}
    function refresh(){
      const heading=toggle.querySelector('span')?.textContent??'MCP'
      const uk=document.documentElement.lang==='uk'
      entry.title=(uk?'Відкрити ':'Open ')+heading
      entry.setAttribute('aria-label',entry.title)
      toggle.title=uk?'Натисніть, щоб закріпити або закрити':'Click to pin or dismiss'
      manage.textContent=uk?'Керувати':'Manage'
      dismiss.title=uk?'Закрити':'Close'
      dismiss.setAttribute('aria-label',dismiss.title)
      popup.setAttribute('aria-label',heading)
      try{
        const values=sources[key]()
        count.textContent=values.length
        title.textContent=heading+' · '+values.length
        const scroll=list.scrollTop
        list.replaceChildren(...values.map(value=>node('div',value)))
        if(!values.length)list.append(node('small',uk?'Список порожній':({devices:'No connected devices',mcp:'No active sessions',backups:'No recent backups',skills:'No imported skills',plugins:'No active plugins'})[key]))
        list.scrollTop=scroll
      }catch{count.textContent='?';list.textContent='Status unavailable'}

    }
    function show(pin=false){
      clearTimeout(timer)
      if(pinned&&!pin)return
      if(active!==panel){close();active=panel;list.scrollTop=0}
      pinned=pin
      toggle.setAttribute('aria-expanded','true')
      toggle.setAttribute('aria-pressed',String(pin))
      popup.hidden=false
      if(pin)requestAnimationFrame(()=>{if(!popup.hidden)popup.scrollIntoView({block:"nearest"})})
      refresh()
    }
    function leave(){if(!pinned&&active===panel)timer=setTimeout(()=>close(),220)}
    section.onpointerenter=e=>{if(e.pointerType==='mouse'&&matchMedia('(hover:hover)').matches)show()}
    section.onpointerleave=popup.onpointerleave=leave
    popup.onpointerenter=()=>clearTimeout(timer)
    popup.onpointerdown=()=>{if(!pinned){pinned=true;toggle.setAttribute('aria-pressed','true');clearTimeout(timer)}}
    toggle.onclick=()=>active===panel&&pinned?close():show(true)
    toggle.onkeydown=e=>{
      if(e.key==='ArrowDown'||e.key===(document.documentElement.dir==='rtl'?'ArrowLeft':'ArrowRight')){
        e.preventDefault();show(true);list.focus()
      }
    }
    dismiss.onclick=()=>close(true)
    manage.onclick=()=>entry.click()
    entry.addEventListener('click',()=>close(),true)
    window.addEventListener('mygent:status',refresh)
    window.addEventListener('mygent:language',refresh)
    if(key==='skills')$('context').addEventListener('close',refresh)
    refresh()
  }
  $('mcp').onclick=()=>{if(idle())manageMcp()}
  for(const id of ['plugins','backups'])$(id).onclick=async()=>{
    if(!idle())return
    await $('devices').onclick()
    $('hub').selectSection?.(id)
  }
}
