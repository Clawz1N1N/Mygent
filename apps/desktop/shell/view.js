const el=s=>document.querySelector(s)
const act=(op,arg)=>window.tabs.run(op,arg).catch(e=>el('p').textContent=e.message)
el('#add').onclick=()=>act('new')
el('#back').onclick=()=>act('back')
el('form').onsubmit=e=>{e.preventDefault();act('go',el('input').value)}
window.tabs.frame(data=>{el('img').src=data;el('p').textContent=''})
window.tabs.changed(({list,index,paused})=>{
  const nav=el('nav')
  nav.replaceChildren()
  list.forEach((item,i)=>{
    const b=document.createElement('button')
    b.textContent=i?item.title.slice(0,27)||'Personal tab':'◉ Agent'
    b.className=i===index?'active':''
    b.onclick=()=>act('select',i)
    nav.append(b)
    if(i){const close=document.createElement('button');close.textContent='×';close.onclick=()=>act('close',i);nav.append(close)}
  })
  for(const control of el('form').elements)control.disabled=!index
  el('input').value=list[index].url
  el('small').textContent=index?'Personal':paused?'Manual · agent paused':'View only'
  el('img').removeAttribute('src')
  el('p').textContent=index?'Enter a web address':paused?'':'Waiting for a frame…'
})
act('ready')
