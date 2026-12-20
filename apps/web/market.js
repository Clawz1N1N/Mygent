// Discovery retrieves public metadata only. The importer pins and reviews
// files from a selected repository separately, never on a background refresh.
import {examples} from './agent-packages.js'

const cacheKey='mygent.market.v1'
const freshFor=30*60*1000
const clean=value=>typeof value==='string'?value.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/gu,' ').slice(0,240):''

function repository(name,description,stars){
  if(typeof name!=='string'||!/^[a-z\d-]{1,39}\/[\w.-]{1,100}$/i.test(name)||/\/\.{1,2}$/.test(name))return
  return {name,description:clean(description),stars:Number.isSafeInteger(stars)&&stars>=0?stars:0}
}

export function cachedMarket(storage){
  try{
    const data=JSON.parse(storage.getItem(cacheKey))
    if(!Number.isFinite(data?.updated)||data.updated>Date.now()||!Array.isArray(data.items)||data.items.length>1000)return
    const items=data.items.map(item=>repository(item.name,item.description,item.stars)).filter(Boolean)
    return {updated:data.updated,partial:Boolean(data.partial),items}
  }catch{}
}

export async function discoverMarket({storage,force=false}={}){
  const cache=cachedMarket(storage)
  if(!force&&cache&&Date.now()-cache.updated<freshFor)return cache
  const found=new Map()
  let partial=false
  for(let page=1;page<=10;page++){
    const url='https://api.github.com/search/repositories?q=topic%3Amygent+fork%3Atrue&sort=stars&order=desc&per_page=100&page='+page
    const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)})
    if(!response.ok)throw Error('GitHub HTTP '+response.status)
    const result=await response.json()
    if(!Array.isArray(result?.items)||!Number.isSafeInteger(result.total_count)||result.total_count<0)throw Error('GitHub')
    partial ||= Boolean(result.incomplete_results)||result.total_count>1000
    for(const raw of result.items){
      const item=repository(raw?.full_name,raw?.description,raw?.stargazers_count)
      if(item)found.set(item.name.toLowerCase(),item)
    }
    if(page*100>=result.total_count||!result.items.length){
      partial ||= found.size<result.total_count
      break
    }
  }
  const data={updated:Date.now(),partial,items:[...found.values()]}
  // Never evict the user's last complete catalog on GitHub search timeout.
  if(!partial||!cache)try{storage.setItem(cacheKey,JSON.stringify(data))}catch{}
  return data
}

export function mountMarket(box,review){
  const label=(en,uk)=>document.documentElement.lang.startsWith('uk')?uk:en
  function node(parent,tag,text){
    const el=document.createElement(tag)
    if(text)el.textContent=text
    parent.append(el)
    return el
  }
  function button(parent,title,fn){
    const el=node(parent,'button',title)
    el.type='button'
    el.onclick=fn
    return el
  }
  const root=document.createElement('section')
  root.className='hub-section plugin-market'
  const toggle=document.createElement('button')
  toggle.textContent=label('Plugin Market','Каталог плагінів')
  toggle.className='market-toggle'
  toggle.type='button'
  toggle.setAttribute('aria-expanded','false')
  toggle.setAttribute('aria-controls','plugin-market')
  root.id='plugin-market'
  root.hidden=true
  toggle.onclick=()=>{
    root.hidden=!root.hidden
    toggle.setAttribute('aria-expanded',String(!root.hidden))
  }
  box.parentElement.prepend(toggle,root)
  const bar=node(root,'div')
  bar.className='market-bar'
  node(bar,'h3',label('Plugin Market','Каталог плагінів'))
  const refresh=button(bar,label('Refresh','Оновити'),()=>update(true))
  node(root,'p',label('Public GitHub projects tagged mygent. Review files and permissions before installing.','Публічні проєкти GitHub з темою mygent. Перевірте файли й дозволи перед встановленням.'))
  const status=node(root,'output')
  status.setAttribute('aria-live','polite')
  const search=node(root,'input')
  search.type='search'
  search.placeholder=label('Filter by repository or description','Пошук за назвою або описом')
  search.setAttribute('aria-label',search.placeholder)
  const results=node(root,'div')
  mountDirectory(root,{review})
  const starters=node(root,'details')
  node(starters,'summary',label('Starter templates from other agents','Готові шаблони інших агентів'))
  const presets=node(starters,'div')
  presets.className='market-presets'
  for(const item of examples)button(presets,item.label,()=>review(item.url))
  let storage
  try{storage=localStorage}catch{}
  let data=cachedMarket(storage),limit=10
  function render(){
    results.replaceChildren()
    search.hidden=!data?.items.length
    if(!data)return
    if(!data.items.length){
      if(!data.partial)node(results,'p',label('No repositories found. Publish a plugin with the GitHub topic mygent or choose a starter template.','Репозиторіїв не знайдено. Додайте тему mygent до свого плагіна на GitHub або оберіть готовий шаблон.'))
      return
    }
    const query=search.value.trim().toLowerCase()
    const rows=data.items.filter(r=>(r.name+' '+r.description).toLowerCase().includes(query))
    if(!rows.length)node(results,'p',label('No matching repositories.','Немає збігів.'))
    for(const item of rows.slice(0,limit)){
      const row=node(results,'div')
      row.className='market-repo'
      const info=node(row,'div')
      node(info,'b',item.name)
      node(info,'small','★ '+item.stars)
      if(item.description)node(info,'p',item.description)
      button(row,label('Review','Переглянути'),()=>review('https://github.com/'+item.name))
    }
    if(rows.length>limit)button(results,label('Show more','Показати ще')+' · '+(rows.length-limit),()=>{limit+=10;render()})
  }
  function summary(){
    if(!data)return ''
    return data.items.length+' · '+new Date(data.updated).toLocaleString()+
      (data.partial?label(' · Partial GitHub results (up to 1,000)',' · Неповні результати GitHub (до 1 000)'):'')
  }
  async function update(force=false){
    if(refresh.disabled)return
    refresh.disabled=true
    status.textContent=label('Checking GitHub…','Перевіряємо GitHub…')
    try{
      const next=await discoverMarket({storage,force})
      if(data?.updated!==next.updated){data=next;render()}
      status.textContent=summary()
    }catch(error){
      const message=/^GitHub HTTP \d+$/.test(error.message)?error.message:label('GitHub unavailable','GitHub недоступний')
      status.textContent=message+(data?label(' · Cached ',' · З кешу ')+summary():'')
    }finally{refresh.disabled=false}
  }
  search.oninput=()=>{limit=10;render()}
  render()
  status.textContent=summary()
  // The hub is also mounted for devices and backups. Avoid network access
  // until the user expands Plugin Market. Suspend polling while hidden.
  let timer
  const observer=new IntersectionObserver(([entry])=>{
    clearInterval(timer)
    if(entry.isIntersecting&&!root.hidden){
      update()
      timer=setInterval(()=>{
        if(!root.isConnected){observer.disconnect();clearInterval(timer)}
        else if(!document.hidden&&!root.hidden)update()
      },freshFor)
    }
  })
  observer.observe(root)
}

import {catalogs,pluginPage,mcpPage,documentationServers,mcpProjects,inspectServerProject} from './market-sources.js'

// All directories render in Mygent. A search sends only the entered term
// to the selected services. Picking an entry always opens local review.
const snapshots=new Map()
export function mountDirectory(parent,{review,add}){
  const mcp=!!add
  const t=(en,uk)=>document.documentElement.lang.startsWith('uk')?uk:en
  function element(parent,tag,text,cls){
    const el=document.createElement(tag)
    if(text)el.textContent=text
    if(cls)el.className=cls
    parent.append(el)
    return el
  }
  function button(parent,text,fn){
    const el=element(parent,'button',text)
    el.type='button'
    el.onclick=fn
    return el
  }
  const box=element(parent,'section',null,'agent-directory')
  const title=mcp?t('MCP Market','Каталог MCP'):t('Agent plugins','Плагіни інших агентів')
  const toggle=button(box,title,()=>{
    body.hidden=!body.hidden
    toggle.setAttribute('aria-expanded',String(!body.hidden))
    if(body.hidden)controller?.abort()
    else load()
  })
  toggle.className='directoryToggle'
  toggle.setAttribute('aria-expanded','false')
  const body=element(box,'div')
  body.hidden=true
  const tools=element(body,'div',null,'directoryBar')
  const source=element(tools,'select')
  source.setAttribute('aria-label',t('Catalog','Каталог'))
  const options=mcp?[['docs',t('Documentation servers','Сервери документації')],['registry','MCP Registry'],['projects','GitHub · mcp-server']]:catalogs
  for(const [id,name] of options)source.add(new Option(name,id))
  const search=element(tools,'input')
  search.type='search'
  search.maxLength=72
  search.placeholder=t('Search catalog','Пошук у каталозі')
  search.setAttribute('aria-label',search.placeholder)
  const submit=button(tools,t('Search','Шукати'),()=>load(false,true))
  submit.className='primary'
  const help=element(body,'p')
  const status=element(body,'output')
  status.setAttribute('aria-live','polite')
  const results=element(body,'div',null,'directoryResults')
  const footer=element(body,'div',null,'directoryBar')
  let controller,items,offset,more,page,query,omitted
  function render(){
    results.replaceChildren()
    footer.replaceChildren()
    const current=items.slice(offset,offset+8)
    for(const item of current){
      const row=element(results,'article',null,'directoryRow')
      const info=element(row,'div')
      element(info,'strong',item.name)
      element(info,'small',[item.origin,item.version,item.auth?t('Check authentication','Перевірте авторизацію'):''].filter(Boolean).join(' · '))
      if(item.description)element(info,'p',item.description)
      element(info,'code',item.link)
      if(!mcp)button(row,t('Review plugin','Переглянути плагін'),()=>review(item.link))
      else if(source.value==='projects'){
        const inspect=button(row,t('Check compatibility','Перевірити сумісність'),async()=>{
          inspect.disabled=true
          const message=element(info,'small',t('Checking server.json…','Перевіряємо server.json…'))
          try{
            const matches=await inspectServerProject(item.link,controller.signal)
            message.textContent=matches.length?'':t('No compatible HTTPS endpoint.','Сумісної адреси HTTPS немає.')
            for(const found of matches){
              element(info,'small',found.origin)
              element(info,'code',found.link)
              install(info,found)
            }
          }catch{
            message.textContent=t('Cannot verify server.json. Check GitHub access or choose another project.','Не вдалося перевірити server.json. Перевірте доступ до GitHub або виберіть інший проєкт.')
          }
        })
      }else install(row,item)
    }
    if(!current.length)element(results,'p',t('No matching entries.','Немає збігів.'))
    const top=()=>{render();source.scrollIntoView({block:'nearest'})}
    if(offset>0)button(footer,t('Previous','Назад'),()=>{offset=Math.max(0,offset-8);top()})
    if(items.length)element(footer,'small',(offset+1)+'–'+(offset+current.length)+' / '+items.length)
    if(offset+current.length<items.length)button(footer,t('Next','Далі'),()=>{offset+=8;top()})
    else if(more)button(footer,t('Load next page','Завантажити далі'),()=>load(true,true))
  }
  function install(row,item){
    button(row,t('Add to Mygent','Додати в Mygent'),()=>{
      try{
        if(!confirm(t('Save this server address in Mygent? It can sync to your other devices. No connection or agent access is granted.','Зберегти цю адресу в Mygent? Її можна синхронізувати з іншими пристроями. Підключення й дозвіл для агента доступні окремо.')+'\n\n'+item.link))return
        add(item.link)
        body.hidden=true
        toggle.setAttribute('aria-expanded','false')
      }catch(error){status.textContent=error.message}
    })
  }
  async function load(append=false,force=false){
    controller?.abort()
    controller=new AbortController()
    const {signal}=controller
    const id=source.value
    if(!append){
      query=search.value.trim()
      items=[]
      page=0
      offset=omitted=0
      more=false
      footer.replaceChildren()
      results.replaceChildren()
    }
    help.textContent=!mcp?t('GitHub topics, npm and available official catalogs. Review supported files and permissions in Mygent. No provider installation hooks run.','Теми GitHub, npm і доступні офіційні каталоги. Перевірте сумісні файли та дозволи в Mygent. Скрипти інсталяції провайдерів не запускаються.'):
      id==='projects'?t('Search GitHub by topic. Check a repository to inspect its server.json at a pinned commit.','Пошук на GitHub за темою. Перевірте server.json репозиторію на конкретній ревізії.'):
        t('HTTPS · Streamable HTTP. Confirm the domain before saving. Availability depends on browser permissions and server sign-in.','HTTPS · Streamable HTTP. Перевірте домен перед збереженням. Доступність залежить від дозволів браузера й авторизації.')
    const key=id+' '+query
    const cache=snapshots.get(key)
    const useCache=!force&&!append&&cache&&Date.now()-cache.updated<freshFor
    status.textContent=t('Searching…','Пошук…')
    submit.disabled=true
    try{
      const args={signal,page:page+1,cursor:more,query}
      const data=useCache?cache.data:!mcp?await pluginPage(id,args):
        id==='docs'?{items:documentationServers.filter(r=>(r.name+' '+r.link).toLowerCase().includes(query.toLowerCase()))}:
        id==='registry'?await mcpPage(args):await mcpProjects(args)
      if(signal.aborted||!box.isConnected)return
      if(!append&&!useCache&&!data.errors?.length&&!data.partial){
        if(snapshots.size>=10)snapshots.delete(snapshots.keys().next().value)
        snapshots.set(key,{data,updated:Date.now()})
      }
      page++
      more=data.more
      omitted+=data.omitted||0
      const seen=new Set(items.map(item=>item.link))
      const old=items.length
      for(const item of data.items)if(!seen.has(item.link)){items.push(item);seen.add(item.link)}
      if(append&&items.length>old)offset=Math.floor(old/8)*8
      status.textContent=[data.errors?.length?t('Unavailable · ','Недоступно · ')+data.errors.join(', '):'',
        data.partial?t('Partial GitHub results','Неповні результати GitHub'):'',
        omitted?t('Incompatible or inactive · ','Несумісні або неактивні · ')+omitted:''].filter(Boolean).join(' · ')
      render()
      if(append)source.scrollIntoView({block:'nearest'})
    }catch(error){
      if(!signal.aborted)status.textContent=t('Search unavailable. Try again.','Пошук недоступний. Спробуйте ще раз.')+(/^HTTP \d+$/.test(error.message)?' '+error.message:'')
    }finally{if(!signal.aborted)submit.disabled=false}
  }
  source.onchange=()=>{search.value='';load()}
  search.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();load(false,true)}}
}
