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
