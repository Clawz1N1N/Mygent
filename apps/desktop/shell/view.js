const el=s=>document.querySelector(s)
const field=el('#location input')
let index=-1,manual=false,loading=false,editable=false,panel='',pageURL=''
const act=(op,arg)=>window.tabs.run(op,arg).catch(e=>{
  field.setCustomValidity(e.message.split('Error: ').pop());field.reportValidity()
})
field.oninput=()=>field.setCustomValidity('')
field.onfocus=()=>field.select()
el('#add').onclick=()=>act('new')
el('#back').onclick=()=>act('back')
el('#forward').onclick=()=>act('forward')
el('#reload').onclick=()=>act(loading?'stopLoading':'reload')
el('#handoff').onclick=()=>act(manual?'assist':'takeover')
el('#profile').onchange=e=>act('profile',e.target.value)
el('#forgetProfile').onclick=()=>act('forgetProfile',el('#profile').value)
el('#createProfile').onsubmit=async event=>{
  event.preventDefault()
  const input=el('#profileName')
  await act('addProfile',input.value)
  if(field.validity.valid)input.value=''
}
for(const op of ['home','devtools','source','site','shield'])el('#'+op).onclick=()=>act(op)
el('#engine').onchange=e=>act('engine',e.target.value)
el('#barMode').onchange=e=>act('bar',e.target.value)
el('#star').onclick=()=>act('bookmark')
el('#more').onclick=()=>act('panel',panel==='tools'?'':'tools')
el('#rules').onclick=async()=>{
  const n=await act('rules')
  if(n)el('#rules').textContent=n+' host rules'
}
const find=(step,reverse=false)=>act('find',{text:el('#query').value,step,reverse})
el('#query').oninput=()=>{
  el('#findCount').textContent=''
  find(false)
}
el('#find').onsubmit=e=>{e.preventDefault();find(true)}
el('#prev').onclick=()=>find(true,true)
el('#findBtn').onclick=()=>act('panel','find')
window.tabs.found(result=>{el('#findCount').textContent=result})
el('#mediaBtn').onclick=()=>act('panel','media')
function showMedia(options){
  const select=el('#media select')
  select.replaceChildren()
  for(const label of options)select.add(new Option(label))
  if(!options.length)select.add(new Option('No public direct media found'))
  el('#saveMedia').disabled=!options.length
}
el('#saveMedia').onclick=()=>act('media',el('#media select').selectedIndex)
for(const b of document.querySelectorAll('.close'))b.onclick=()=>act('panel','')
for(const form of document.querySelectorAll('#location,#search'))form.onsubmit=e=>{
  e.preventDefault()
  const input=form.querySelector('input')
  if(input.value.trim()){input.blur();act('go',input.value)}
}
function shortcut(key){
  if(key==='l'){field.focus();field.select()}
  if(key==='t')act('new')
  if(key==='w'&&index>0)act('close',index)
  if(!editable||!pageURL)return
  if(key==='d')act('bookmark')
  if(key==='s')act('source')
  if(key==='f'){
    if(panel==='find'){el('#query').focus();el('#query').select()}
    else act('panel','find')
  }
}
window.tabs.shortcut(shortcut)
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&panel)act('panel','')
  if(!e.ctrlKey&&!e.metaKey)return
  const key=e.key.toLowerCase()
  if(['f','l','t','w','d','s'].includes(key)){e.preventDefault();shortcut(key)}
})
function library(lib,home,bar){
  el('#engine').value=lib.engine
  el('#barMode').value=lib.bar
  el('#bar').hidden=!bar
  document.body.classList.toggle('bar',bar)
  el('#bar').replaceChildren()
  el('#grid').replaceChildren()
  for(const item of lib.bookmarks){
    const link=()=>{
      const button=document.createElement('button')
      button.textContent=item.title
      button.title=item.url
      button.onclick=()=>editable?act('go',item.url):act('newBookmark',item.url)
      return button
    }
    if(bar)el('#bar').append(link())
    if(home){
      const card=document.createElement('div')
      const open=link(),site=document.createElement('span')
      site.textContent=new URL(item.url).hostname
      open.append(site)
      const remove=document.createElement('button')
      remove.setAttribute('aria-label','Remove '+item.title)
      remove.title='Remove bookmark'
      remove.textContent='−'
      remove.onclick=()=>act('forget',item.url)
      card.append(open,remove)
      el('#grid').append(card)
    }
  }
}
window.tabs.frame(data=>{
  if(editable)return
  el('img').src=data;el('p').textContent=''
})
window.tabs.changed(state=>{
  const {list,paused,home}=state
  if(!list[state.index])return
  const changed=index!==state.index||manual!==paused
  index=state.index
  manual=paused
  const nav=el('nav')
  nav.replaceChildren()
  list.forEach((item,i)=>{
    const b=document.createElement('button')
    b.textContent=(i?'':'◉ ')+(item.title||item.url||(i?'New tab':'Agent tab'))
    b.title=item.title||item.url
    b.className=i===index?'active':''
    b.onclick=()=>act('select',i)
    nav.append(b)
    if(i){
      const close=document.createElement('button')
      close.className='remove';close.textContent='×';close.title='Close tab'
      close.onclick=()=>act('close',i);nav.append(close)
    }
  })
  const item=list[index]
  const accounts=state.profiles||[]
  const active=accounts.find(row=>row.id===state.profile)
  el('#account').hidden=!!index||!active
  el('#account').textContent=active?'Test · '+active.name:''
  el('#profiles').hidden=!home||!!index||!manual||!active
  if(!el('#profiles').hidden){
    el('#profile').replaceChildren(...accounts.map(row=>new Option(row.name,row.id)))
    el('#profile').value=state.profile
    el('#profile').disabled=!!state.switching
    el('#forgetProfile').disabled=state.switching||state.profile==='default'
    el('#createProfile button').disabled=state.switching||accounts.length>=9
  }
  editable=!!index||manual
  pageURL=item.url||''
  if(changed||document.activeElement!==field)field.value=pageURL
  field.setCustomValidity('')
  field.readOnly=!editable
  el('#back').disabled=!editable||!item.back
  el('#forward').disabled=!editable||!item.forward
  el('#reload').disabled=!editable||!item.url
  loading=item.loading
  el('#reload').textContent=loading?'×':'↻'
  el('#handoff').hidden=!!index
  el('#handoff').disabled=manual&&(!item.url||loading)
  el('#handoff').textContent=manual?'Ask Mygent':'Take control'
  el('small').textContent=index?'Personal':manual?'Manual':'View only'
  if(editable||changed)el('img').removeAttribute('src')
  el('p').textContent=editable||el('img').hasAttribute('src')?'':'Waiting for a frame…'
  el('#start').hidden=!home
  el('#home').disabled=!editable||home
  el('#more').disabled=!editable
  el('#star').disabled=!editable||!pageURL
  const marked=state.library.bookmarks.some(b=>b.url===pageURL.split('#')[0])
  el('#star').textContent=marked?'★':'☆'
  el('#star').setAttribute('aria-pressed',marked)
  for(const id of ['findBtn','source','mediaBtn','devtools','site'])el('#'+id).disabled=home
  el('#shield').textContent='Ads · '+(state.shield?state.blockedCount+' blocked':'off')
  el('#shield').setAttribute('aria-pressed',state.shield)
  document.body.classList.toggle('tools',!!state.panel)
  el('#more').setAttribute('aria-expanded',!!state.panel)
  for(const id of ['tools','find','media'])el('#'+id).hidden=state.panel!==id
  if(panel!=='find'&&state.panel==='find'){
    el('#findCount').textContent=''
    el('#query').value=''
    el('#query').focus()
  }
  if(state.panel==='media'&&panel!=='media')showMedia(state.choices)
  panel=state.panel
  library(state.library,home,state.bar)
  if(!home)el('#search input').value=''
  if(changed){nav.querySelector('.active')?.scrollIntoView({block:'nearest'});if(home)field.focus()}
})
act('ready')
