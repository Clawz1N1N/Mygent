import {removeProfileBinding} from './profiles.js'
import {removePermissions} from './permissions.js'
import {removeParticipants} from './participants.js'
import {hasDraft,chatKey,newKey,removeDraft} from './drafts.js'
import {$,node,icon,button} from './ui.js'
import {t} from './lang.js'
import {uid,transact} from './store.js'
import {noteCommand,retrieve} from './notes.js'
import {facts,saveFacts} from './kernel.js'

export function initProjects({entries,db,chats,active,profile,openChat,requireIdle,onError,usage}){
  const projects=entries.filter(e=>e.kind==='project')
  const folded=new Set()
  let editing,draft=''
  function project(id=active()?.projectId??draft){return projects.find(p=>p.id===id)}
  function row(chat){
    const wrap=node('div',null,'chatRow row')
    const open=node('button')
    open.title=chat.title
    open.classList.toggle("hasDraft",hasDraft(chatKey(chat.id)))
    open.append(node('span',chat.title))
    open.onclick=()=>openChat(chat)
    wrap.classList.toggle('active',active()===chat)
    if(chat.projectId)wrap.classList.add('nested')
    else icon(open,'chat')
    wrap.append(open)
    const menu=node('div',null,'chatMenu row')
    if(projects.length){
      const move=node('label',null,'move')
      move.title='Move chat'
      icon(move,'folder')
      const select=node('select')
      select.setAttribute('aria-label',move.title)
      select.add(new Option(t('looseChats'),''))
      for(const p of projects)select.add(new Option(p.name,p.id))
      select.value=chat.projectId||''
      select.onchange=async()=>{
        const id=select.value
        select.value=chat.projectId||''
        if(!requireIdle()||!confirm('Move chat? Its project memory will change. Existing messages stay in this chat.'))return
        try{
          await transact(db,s=>s.put({...chat,projectSearch:false,projectId:id},chat.id))
          chat.projectId=id
          chat.projectSearch=false
          folded.delete(id)
          draw()
        }catch{onError()}
      }
      move.append(select)
      menu.append(move)
    }
    menu.append(button('trash','Delete chat',async()=>{
      if(!requireIdle()||!confirm('Delete this chat, its notes and attachments from this device?'))return
      try{if(db)await transact(db,s=>s.delete(chat.id))}catch{return onError()}
      removeDraft(chatKey(chat.id))
      removeParticipants(chat.id)
      removePermissions(chat.id)
      removeProfileBinding(chat.id)
      chats.splice(chats.indexOf(chat),1)
      if(active()===chat)openChat(null)
      else draw()
      usage.draw()
    }))
    wrap.append(menu)
    return wrap
  }
  function draw(){
    const list=$('history'),query=$('query').value.toLowerCase().trim()
    list.replaceChildren()
    chats.sort((a,b)=>b.updated-a.updated)
    const filtered=chats.filter(c=>!query||c.title.toLowerCase().includes(query)||c.messages.some(m=>m.content.toLowerCase().includes(query)))
    for(const p of projects){
      const items=filtered.filter(c=>c.projectId===p.id)
      if(query&&!items.length&&!p.name.toLowerCase().includes(query))continue
      const header=node('div',null,'row folderRow')
      const folder=node('button')
      folder.append(node('span',p.name))
      folder.classList.toggle('hasDraft',hasDraft(newKey(p.id)))
      icon(folder,'folder')
      folder.setAttribute('aria-expanded',String(!folded.has(p.id)||!!query))
      folder.onclick=()=>{if(!folded.delete(p.id))folded.add(p.id);draw()}
      header.append(folder,button('more','Edit project',()=>edit(p)),button('plus','New project chat',()=>{folded.delete(p.id);openChat(null,p.id)}))
      list.append(header)
      if(!folded.has(p.id)||query)list.append(...items.map(row))
    }
    const loose=filtered.filter(c=>!c.projectId||!project(c.projectId))
    if(loose.length)list.append(node('small',t('looseChats'),'loose'),...loose.map(row))
    if(!list.childElementCount)list.append(node('small',document.documentElement.lang==='uk'?(query?'Нічого не знайдено':'Створіть проєкт кнопкою +'):(query?'No matches':'Create a project with +')))
    if(!$('chat').hidden)$('title').textContent=[project()?.name,active()?.title??t('new')].filter(Boolean).join('  /  ')
  }
  function edit(p){
    if(!requireIdle())return
    editing=p
    $('projectName').value=p?.name??''
    $('projectHeading').textContent=p?'Edit project':'New project'
    $('dropProject').hidden=!p
    $('projectDialog').showModal()
    $('projectName').focus()
  }
  $('newProject').onclick=()=>edit()
  $('projectForm').onsubmit=async e=>{
    e.preventDefault()
    const name=$('projectName').value.trim()
    if(!name)return
    const p={...editing,id:editing?.id??uid(),kind:'project',name}
    try{await transact(db,s=>s.put(p,p.id))}catch{return onError()}
    $('projectDialog').close()
    if(editing){Object.assign(editing,p);draw()}
    else{projects.push(p);openChat(null,p.id)}
  }
  $('dropProject').onclick=async()=>{
    if(!editing||!confirm('Delete project and project notes? Its chats will be kept outside the project.'))return
    const affected=chats.filter(c=>c.projectId===editing.id)
    try{
      await transact(db,s=>{
        s.delete(editing.id)
        for(const c of affected)s.put({...c,projectId:''},c.id)
      })
    }catch{return onError()}
    for(const c of affected)c.projectId=''
    projects.splice(projects.indexOf(editing),1)
    if(draft===editing.id)draft=''
    removeDraft(newKey(editing.id))
    removeParticipants('draft.'+editing.id)
    dispatchEvent(new CustomEvent('mygent:project-deleted',{detail:editing.id}))
    $('projectDialog').close()
    draw()
  }
  function scopes(){
    return [['chat',active()],['project',project()],['all',profile()]].filter(([,o])=>o).map(([scope,obj])=>{
      const prior=scope==='all'?facts():[]
      return [scope,[obj.memory,...prior].filter(Boolean).join('\n'),obj]
    })
  }
  async function save(rows){
    const next=rows.map(([,memory,obj])=>[obj,{...obj,memory,memoryUpdated:Date.now()}])
    await transact(db,s=>{for(const [,entry] of next)s.put(entry,entry.id)})
    for(const [obj,entry] of next)Object.assign(obj,entry)
    if(rows.some(([scope])=>scope==='all'))saveFacts([])
  }
  $('chatMemory').onclick=()=>{
    if(!requireIdle()||!active())return
    const fields=$('memoryScopes')
    fields.replaceChildren()
    const rows=scopes()
    for(const [scope,value,obj] of rows){
      const label=node('label',scope==='all'?'All chats':scope==='project'?'Project · '+obj.name:'This chat')
      const field=node('textarea')
      field.dataset.scope=scope
      field.maxLength=16000
      field.rows=3
      field.placeholder='One note per line. Start with ! to pin.'
      field.value=value
      label.append(field)
      fields.append(label)
    }
    const share=node('input')
    share.type='checkbox'
    share.checked=!!active().projectSearch
    if(project()){
      const permission=node('label',null,'row')
      permission.append(share,'Let Agent request excerpts from other chats in this project. Review every result before sharing.')
      fields.append(permission)
    }
    const preview=node('details')
    preview.append(node('summary','Preview context for the current draft'),node('pre'))
    const read=()=>rows.map(([key,,obj],i)=>[key,fields.querySelectorAll('textarea')[i].value,obj])
    function update(){preview.lastChild.textContent=retrieve(read(),$('prompt').value)||'No matching notes.'}
    fields.oninput=update
    fields.append(preview)
    update()
    $('saveMemory').onclick=async()=>{
      const old=active().projectSearch
      active().projectSearch=!!project()&&share.checked
      try{await save(read());$('memoryDialog').close()}catch{active().projectSearch=old;onError()}
    }
    $('memoryDialog').showModal()
  }
  addEventListener('mygent:language',draw)
  return {draw,list:()=>projects.map(({id,name})=>({id,name})),setDraft:id=>draft=id||'',draft:()=>draft,
    nameOf:id=>project(id||'')?.name||'',
    importCopy:p=>{projects.push(p);draw();usage.draw()},
    recall:query=>retrieve(scopes(),query),
    searchAccess(){
      const chat=active(),scope=project()
      if(!scope||!chat?.projectSearch)return null
      return query=>{
        if(!query.trim()||chat!==active()||scope!==project()||!chat.projectSearch)return 'Search unavailable'
        const term=query.toLowerCase(),matches=[]
        for(const other of chats){
          if(other===chat||other.projectId!==scope.id||other.restored)continue
          for(const m of [...other.messages].reverse()){
            if(m.local!==false||m.files||m.interrupted)continue
            const i=m.content.toLowerCase().indexOf(term)
            if(i<0)continue
            matches.push({role:m.role,excerpt:m.content.slice(Math.max(0,i-150),i+350)})
            if(matches.length>=4)break
          }
          if(matches.length>=4)break
        }
        if(!matches.length)return 'No matching messages'
        const result=JSON.stringify(matches)
        return confirm('Share these project excerpts with the selected model?\n'+result)?result:'Declined'
      }
    },
    async command(text){
      const rows=scopes(),result=noteCommand(text,rows)
      if(result?.scope){
        const row=rows.find(([key])=>key===result.scope)
        row[1]=result.value
        await save([row])
      }
      return result?.message
    }}
}
