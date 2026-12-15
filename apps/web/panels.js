import {$,node} from './ui.js'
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
  for(const section of document.querySelectorAll('[data-panel]')){
    const key=section.dataset.panel
    const entry=section.querySelector('button')
    const count=node('small',null,'panelCount')
    const popup=node('div',null,'popover')
    entry.append(count)
    section.append(popup)
    function refresh(){
      try{
        const values=sources[key]()
        count.textContent=values.length
        const heading=entry.querySelector('span')?.textContent??'MCP'
        popup.replaceChildren(node('strong',heading+' · '+values.length))
        for(const value of values)popup.append(node('div',value))
        if(!values.length)popup.append(node('small',({devices:'No connected devices',mcp:'No active sessions',backups:'No recent backups',skills:'No imported skills',plugins:'No active plugins'})[key]))
      }catch{count.textContent='?';popup.textContent='Status unavailable'}
    }
    section.onpointerenter=entry.onfocus=refresh
    window.addEventListener('mygent:status',refresh)
    if(key==='skills')$('context').addEventListener('close',refresh)
    refresh()
  }
  $('mcp').onclick=()=>{if(idle())manageMcp()}
  for(const id of ['plugins','backups'])$(id).onclick=async()=>{
    if(!idle())return
    await $('devices').onclick()
    document.querySelector('[data-hub="'+id+'"]')?.scrollIntoView({block:'start'})
  }
}
