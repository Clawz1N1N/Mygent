

// A row describes one immutable checkpoint. Parents reflect actual selected
// leaves, including mixed selections, and never toggle other projects.
export function components(item){
  const parts=[]
  if(item.auto||item.chat.messages.length)parts.push(['chat',item.auto?'Conversation · current and future messages':item.chat.messages.length+' messages'])
  if(item.auto||item.events.length)parts.push(['log',item.auto?'Prompts, actions and attachments':item.events.length+' activity records · may include prompts and files'])
  for(const f of item.files)parts.push(['file:'+f.path,f.path+' · '+Math.ceil(new TextEncoder().encode(f.text).length/1024)+' KiB'])
  return parts
}

export function pickParts(item,selected){
  const transcript=selected.has('chat')
  return {...item,chat:{...item.chat,title:transcript?item.chat.title:'Selected backup items',
    messages:transcript?item.chat.messages:[]},events:selected.has('log')?item.events:[],
    files:item.files.filter(f=>selected.has('file:'+f.path))}
}

export function picker(node,direction,signal,apply){
  const incoming=direction==='restore',auto=direction==='auto'
  const dialog=node('dialog',null,'checkpointPicker')
  dialog.id='checkpointPicker'
  const heading=node('h2',incoming?'Restore from cloud':auto?'Automatic chat backup':'Back up to cloud')
  heading.id='checkpointHeading'
  dialog.setAttribute('aria-labelledby',heading.id)
  const info=node('p',incoming?'Import reviewed copies. Original chats and files stay unchanged. Activity records may include prompts, responses and attached text.':
    auto?'Save encrypted progress and the final reply. Only the selected project paths will be included in future updates.':
    'Save new encrypted copies of the selected items. Automatic backup settings stay unchanged.')
  const top=node('div',null,'checkpointBar'),cancel=node('button','Cancel'),all=node('button','Select all'),none=node('button','Clear')
  const body=node('div',null,'checkpointTree'),bottom=node('div',null,'checkpointBar')
  const progress=node('output','Checking projects…'),count=node('span')
  progress.setAttribute('aria-live','polite')
  const submit=node('button',incoming?'Restore selected':auto?'Enable backup':'Upload selected','primary')
  submit.id='applyCheckpoints'
  const groups=new Map(),rows=[]
  let loading=true,busy=false
  const sync=()=>{
    let total=0
    for(const group of groups.values()){
      let n=0,size=0
      for(const row of group.rows){
        const k=row.selected.size
        size+=row.parts.length;n+=k
        row.check.checked=!!k&&k===row.parts.length
        row.check.indeterminate=k>0&&!row.check.checked
      }
      group.check.disabled=!size
      group.check.checked=!!n&&n===size
      group.check.indeterminate=!!n&&n<size
      total+=n
    }
    submit.disabled=busy||loading||!total
    count.textContent=total+' selected'
    all.disabled=none.disabled=busy||loading
  }
  function boxes(label,host,action){
    const wrap=node('label'),input=node('input')
    input.type='checkbox'
    wrap.append(input,node('span',label))
    host.append(wrap)
    input.onchange=()=>{action(input.checked);sync()}
    return input
  }
  function mark(row,on){
    for(const [key,el] of row.controls){
      el.checked=on
      if(on)row.selected.add(key)
      else row.selected.delete(key)
    }
  }
  function add(item){
    const parts=components(item)
    if(!parts.length)return
    const key=item.group||item.project||'Unfiled chats'
    let group=groups.get(key)
    if(!group){
      const card=node('section'),head=node('div')
      group={card,rows:[],into:null}
      group.check=boxes(item.project||'Unfiled chats',head,on=>group.rows.forEach(row=>mark(row,on)))
      group.check.dataset.scope='project'
      head.append(node('small',item.status||''))
      card.append(head)
      if(incoming&&item.existing){
        group.into=boxes('Add copies to existing project · keep files in a separate restore folder',card,()=>{})
      }
      groups.set(key,group)
      body.append(card)
    }
    const section=node('div',null,'checkpointEntry'),row={item,parts,controls:new Map(),selected:new Set(),group}
    const title=item.chat.title||'New chat'
    row.check=boxes(title,section,on=>mark(row,on))
    row.check.dataset.scope='checkpoint'
    if(item.time)section.append(node('small',new Date(item.time).toLocaleString()+' · '+item.phase))
    for(const [key,label] of parts){
      const el=boxes(label,section,on=>on?row.selected.add(key):row.selected.delete(key))
      el.dataset.part=key
      row.controls.set(key,el)
    }
    if(auto){
      for(const key of ['chat','log']){row.controls.get(key).checked=true;row.selected.add(key)}
    }
    group.card.append(section)
    group.rows.push(row);rows.push(row)
    sync()
  }
  all.onclick=()=>{rows.forEach(r=>mark(r,true));sync()}
  none.onclick=()=>{rows.forEach(r=>mark(r,false));sync()}
  const close=()=>dialog.close()
  cancel.onclick=close
  dialog.oncancel=e=>{if(busy)e.preventDefault()}
  signal.addEventListener('abort',close,{once:true})
  dialog.onclose=()=>{signal.removeEventListener('abort',close);dialog.remove()}
  submit.onclick=async()=>{
    if(submit.disabled)return
    busy=true;cancel.disabled=true;body.inert=true;sync()
    try{
      const selected=rows.filter(row=>row.selected.size).map(row=>({
        item:row.item, keys:new Set(row.selected),complete:row.parts.length===row.selected.size,
        into:row.group.into?.checked===true,done(){mark(row,false);row.controls.forEach(el=>el.disabled=true);row.check.disabled=true;row.controls.clear();row.parts=[]}
      }))
      await apply(selected,msg=>progress.textContent=msg)
      close()
    }catch(error){
      progress.textContent=error.message
      busy=false;cancel.disabled=false;body.inert=false;sync()
    }
  }
  top.append(all,none,count);bottom.append(cancel,submit)
  dialog.append(heading,info,top,body,progress,bottom)
  document.body.append(dialog);sync();dialog.showModal()
  return {add,open:()=>dialog.open,progress:msg=>progress.textContent=msg,
    ready(msg){loading=false;progress.textContent=msg||(!rows.length?'Nothing available.':'');sync()}}
}
