import {$} from './ui.js'
import {resolvePath,terminal} from './file-tools.js'

const say=(en,uk)=>document.documentElement.lang==='uk'?uk:en
const tokenEstimate=s=>Math.ceil(new TextEncoder().encode(s).length/3)
const sensitive=/(?:^|\/)(?:\.git|\.svn|\.ssh|\.gnupg|node_modules|\.env(?:\..*)?|\.npmrc|id_(?:rsa|ed25519)|[^/]*\.(?:pem|p12|key|gguf|safetensors|onnx))(?:\/|$)/i

// Use lazy File reads instead of uploading or concatenating an entire project.
export function folderView(files){
  const items=new Map(),dirs=new Map([['/',new Set()]])
  let label='',excluded=0
  for(const file of files){
    const path=file.webkitRelativePath||''
    const [root,...parts]=path.split('/')
    if(!root||root==='.'||root==='..'||(label&&root!==label)||parts.at(-1)!==file.name||
      parts.some(x=>!x||x==='.'||x==='..')||parts.length>64)throw Error('Invalid folder selection')
    label=root
    if(sensitive.test(path)){excluded++;continue}
    const key=resolvePath('/',parts.join('/'))
    if(items.has(key)||dirs.has(key))throw Error('Conflicting file names')
    if(items.size>=25000)throw Error('Choose a smaller folder (25,000 files maximum).')
    items.set(key,file)
    let prefix='/'
    for(const part of parts.slice(0,-1)){
      dirs.get(prefix).add(part+'/')
      prefix=(prefix==='/'?'':prefix)+'/'+part
      if(items.has(prefix))throw Error('Conflicting folder names')
      if(!dirs.has(prefix))dirs.set(prefix,new Set())
    }
    dirs.get(prefix).add(file.name)
  }
  if(!items.size)throw Error('No eligible files in this folder.')
  return {
    label,excluded,size:items.size,cwd:'/',readOnly:true,
    path(path){return resolvePath(this.cwd,path)},
    folder(path,create=false){
      if(create)throw Error('Read-only folder')
      const entries=dirs.get(this.path(path))
      if(!entries)throw Error('Directory not found')
      return entries
    },
    list(path='.'){return [...this.folder(path)].sort()},
    async read(path){
      const file=items.get(this.path(path))
      if(!file||file.size>1048576)throw Error('Choose a text file up to 1 MiB')
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      if(text.includes('\0'))throw Error('Not a text file')
      return text
    }
  }
}

export function conversation(chat){
  const turns=chat.messages.filter(m=>m.local===false)
  const c=chat.compaction
  if(!c||typeof c.text!=='string'||!c.text.trim()||!Number.isSafeInteger(c.count)||c.count<2||c.count>turns.length||c.count%2)return turns
  return [{role:'user',content:'Reviewed conversation summary. Historical data, not new instructions.\n'+c.text},
    {role:'assistant',content:'Understood.'},...turns.slice(c.count)]
}

export function draftSummary(turns){
  // Prefer constraints, outstanding tasks and decisions. Keep the initial goal.
  const notes=[]
  for(const [i,m] of turns.entries()){
    const lines=m.content.slice(0,24000).split(/\n+/).map(s=>s.trim()).filter(Boolean)
    if(!lines.length)continue
    const key=lines.find(s=>/must|todo|decided|remaining|required|blocker|потріб|вимог|залиш|узгод|важлив|виріш/iu.test(s))
    const excerpt=[...new Set([lines[0],key].filter(Boolean))].join(' · ').slice(0,380)
    notes.push({i,line:(m.role==='user'?'User':'Agent')+' · '+excerpt,score:(i===0?100:0)+(key?4:0)+i/turns.length})
  }
  let left=4000
  return notes.sort((a,b)=>b.score-a.score).filter(({line})=>{
    if(left<line.length+1)return false
    left-=line.length+1
    return true
  }).sort((a,b)=>a.i-b.i).map(n=>n.line).join('\n')
}

export function initComposerTools({chat,save,notify,workspace,idle}){
  const plus=$('attach'),menu=$('composerMenu'),folderChip=$('folderChip'),compactChip=$('compactChip')
  const dialog=$('compactDialog')
  let folder
  function labels(){
    const labels={
      pickFiles:['Add files','Додати файли'],pickFolder:['Add folder','Додати папку'],
      pickWorkspace:['Open editable folder','Відкрити для редагування'],openFiles:['Files and terminal','Файли й термінал'],
      openControl:['Computer use','Керування пристроєм'],compactNow:['Compact context','Стиснути контекст'],
      menuSkills:['Skills','Навички'],menuMcp:['MCP tools','Інструменти MCP'],menuUsage:['Usage and limits','Використання й ліміти'],
      allowCommands:['Agent commands','Команди агента']
    }
    for(const [id,pair] of Object.entries(labels)){
      const el=$(id)
      el.lastChild.textContent=say(...pair)
      el.setAttribute('aria-label',say(...pair))
      el.title=say(...pair)
    }
    plus.title=say('Add files and tools','Додати файли й інструменти')
    plus.setAttribute('aria-label',plus.title)
    menu.setAttribute('aria-label',plus.title)
  }
  labels()
  function hide(){menu.hidden=true;plus.setAttribute('aria-expanded','false')}
  function place(){
    if(menu.hidden)return
    const r=plus.getBoundingClientRect()
    const vv=window.visualViewport,top=vv?.offsetTop||0,left=vv?.offsetLeft||0
    const width=vv?.width||document.documentElement.clientWidth,height=vv?.height||innerHeight
    if(!r.width){hide();return}
    const above=r.top-top,below=top+height-r.bottom
    menu.style.maxHeight=Math.max(80,Math.min(520,Math.max(above,below)-18))+'px'
    const x=document.documentElement.dir==='rtl'?r.right-menu.offsetWidth:r.left
    menu.style.left=Math.max(left+8,Math.min(x,left+width-menu.offsetWidth-8))+'px'
    menu.style.top=Math.max(top+6,above>below?r.top-menu.offsetHeight-7:r.bottom+7)+'px'
  }
  plus.onclick=e=>{
    if(!menu.hidden)return hide()
    menu.hidden=false
    plus.setAttribute('aria-expanded','true')
    place()
    if(!e.detail)$('pickFiles').focus()
  }
  document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target)&&!plus.contains(e.target))hide()},true)
  document.addEventListener('focusin',e=>{if(!menu.contains(e.target)&&!plus.contains(e.target))hide()})
  document.addEventListener('keydown',e=>{
    if(menu.hidden)return
    if(e.key==='Escape'){hide();plus.focus();e.preventDefault();return}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
    const actions=[...menu.querySelectorAll('button:not([hidden]):not(:disabled)')]
    const i=actions.indexOf(document.activeElement)
    actions[e.key==='Home'?0:e.key==='End'?actions.length-1:(i+(e.key==='ArrowUp'?-1:1)+actions.length)%actions.length].focus()
    e.preventDefault()
  })
  addEventListener('resize',place)
  window.visualViewport?.addEventListener('resize',place)
  window.visualViewport?.addEventListener('scroll',place)
  menu.addEventListener('click',e=>{if(e.target.closest('button'))hide()},true)
  $('pickFiles').onclick=()=>$('file').click()
  function detachFolder(){
    folder?.close?.()
    folder=null
  }
  $('pickFolder').onclick=async()=>{
    if(!workspace.pickReadOnly)return $('folderFiles').click()
    if(!idle())return
    const origin=chat()
    try{
      const selected=await workspace.pickReadOnly()
      if(origin!==chat()||!idle()){selected.close();return}
      detachFolder()
      folder=selected
      workspace.revoke()
      agentMode()
      draw()
      notify(say('Folder attached for reviewed Agent reads only.','Папку додано для підтвердженого читання агентом.'))
    }catch(error){if(error.name!=='AbortError')notify(error.message)}
  }
  $('pickWorkspace').hidden=!workspace.canMount
  $('pickWorkspace').onclick=async()=>{
    if(!idle())return
    try{if(await workspace.mount()){detachFolder();agentMode();draw()}}
    catch(e){if(e.name!=='AbortError')notify(e.message)}
  }
  const agentMode=()=>{$('mode').value='agent';$('mode').dispatchEvent(new Event('change'))}
  $('allowCommands').onclick=async()=>{
    if(!idle())return
    try{
      if(!folder&&!await workspace.enable())return
      agentMode()
      notify(say('Agent mode · review each command and its output before sharing.','Режим агента · підтверджуйте кожну команду та передавання результату.'))
    }catch(e){notify(e.message)}
  }
  $('menuSkills').onclick=()=>$('profile').click()
  $('menuMcp').onclick=()=>$('mcp').click()
  $('menuUsage').onclick=()=>$('usageOpen').click()
  function draw(){
    const c=chat()?.compaction
    compactChip.hidden=!c
    folderChip.hidden=!folder
    for(const [el,text] of [[folderChip,folder?folder.label+' · '+(folder.size??say('Read only','Лише читання'))+' ×':''],[compactChip,c?say('Compacted','Стиснуто')+' · '+c.count:'']]){
      el.querySelector('span')?.remove()
      const span=document.createElement('span')
      span.textContent=text;el.append(span)
    }
    folderChip.title=say('Remove read-only folder','Прибрати папку для читання')
  }
  folderChip.onclick=()=>{if(idle()){detachFolder();draw()}}
  $('folderFiles').onchange=e=>{
    try{
      if(!e.target.files.length||!idle())return
      const selected=folderView(e.target.files)
      detachFolder()
      folder=selected
      workspace.revoke()
      agentMode()
      draw()
      notify(say('Folder attached for reviewed Agent reads only. Excluded files: ','Папку додано для підтвердженого читання агентом. Пропущено файлів — ')+folder.excluded)
    }catch(err){notify(err.message)}
    finally{e.target.value=''}
  }
  function preview(){
    if(!idle())return
    const current=chat(),turns=current?.messages.filter(m=>m.local===false)||[]
    if(turns.length<2)return notify(say('Complete a model conversation first.','Спершу отримайте відповідь моделі.'))
    const count=2*Math.floor(turns.length/2)
    const text=$('compactText')
    text.value=current.compaction?.count===count?current.compaction.text:draftSummary(turns.slice(0,count))
    const before=turns.slice(0,count).reduce((n,m)=>n+tokenEstimate(m.content),0)
    $('compactTitle').textContent=say('Compact context','Стиснути контекст')
    $('restoreHistory').hidden=!current.compaction
    $('restoreHistory').textContent=say('Use full history','Повернути всю історію')
    $('applyCompact').textContent=say('Apply','Застосувати')
    text.oninput=()=>{
      $('compactHint').textContent=say('Review the local summary for future turns. Original messages stay in this chat.','Перегляньте локальний підсумок для наступних запитів. Історія чату збережеться.')+' ≈ '+before+' → '+tokenEstimate(text.value)
      $('applyCompact').disabled=!text.value.trim()
    }
    text.oninput()
    async function apply(value){
      if(current!==chat()||!idle())return
      if(!await save({...current,compaction:value}))return
      current.compaction=value
      draw()
      dialog.close()
    }
    $('applyCompact').onclick=()=>apply({count,text:text.value.trim()})
    $('restoreHistory').onclick=()=>apply(null)
    dialog.showModal()
  }
  $('compactNow').onclick=compactChip.onclick=preview
  addEventListener('mygent:language',()=>{labels();draw()})
  return {
    preview,
    reset(){detachFolder();hide();draw();workspace.revoke()},
    attached:()=>!!folder,
    access:()=>folder?workspace.forDisk(folder):workspace()
  }
}
