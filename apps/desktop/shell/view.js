const el=s=>document.querySelector(s)
const field=el('input')
let index=-1,manual=false,loading=false
const act=(op,arg)=>window.tabs.run(op,arg).catch(e=>{
  field.setCustomValidity(e.message);field.reportValidity()
})
field.oninput=()=>field.setCustomValidity('')
field.onfocus=()=>field.select()
el('#add').onclick=()=>act('new')
el('#back').onclick=()=>act('back')
el('#forward').onclick=()=>act('forward')
el('#reload').onclick=()=>act(loading?'stopLoading':'reload')
el('#handoff').onclick=()=>act(manual?'assist':'takeover')
el('form').onsubmit=e=>{
  e.preventDefault()
  if(field.value.trim()){field.blur();act('go',field.value)}
}
document.addEventListener('keydown',e=>{
  if(!e.ctrlKey&&!e.metaKey)return
  if(e.key==='l'){e.preventDefault();field.focus();field.select()}
  if(e.key==='t'){e.preventDefault();act('new')}
  if(e.key==='w'&&index>0){e.preventDefault();act('close',index)}
})
window.tabs.frame(data=>{el('img').src=data;el('p').textContent=''})
window.tabs.changed(state=>{
  const {list,paused}=state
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
  const item=list[index],editable=!!index||manual
  if(changed||document.activeElement!==field)field.value=item.url||''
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
  if(changed){nav.querySelector('.active')?.scrollIntoView({block:'nearest'});if(!item.url)field.focus()}
})
act('ready')
