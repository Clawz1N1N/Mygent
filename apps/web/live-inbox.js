import {$,node} from './ui.js'

// Messages received during another turn are inert. Review never auto-runs on
// completion, cancellation, reconnect, reload or change of model.
const pending=new Map()
const uk=()=>document.documentElement.lang==='uk'
export function discardIncoming(link){
  for(const item of [...pending.values()])if(!link||item.link===link)item.remove('expired')
}
export function enqueue({link,title,text,review,receipt}){
  if(pending.size>=10||[...pending.values()].filter(v=>v.link===link).length>=3)return false
  const row=node('div',null,'pendingMessage')
  const body=node('details'),summary=node('summary',title+' · '+(uk()?'Нове повідомлення':'Incoming message'))
  body.append(summary,node('p',text))
  const open=node('button',uk()?'Розглянути':'Review')
  const discard=node('button',uk()?'Відхилити':'Decline')
  const info=node('small')
  row.append(body,open,discard,info)
  const timer=setTimeout(()=>remove('expired'),900000)
  function remove(status){
    if(!pending.delete(row))return
    clearTimeout(timer)
    row.remove()
    receipt(status)
  }
  open.onclick=()=>{
    const decision=review()
    if(decision==='queued'){
      body.open=true
      info.textContent=uk()?'Завершіть поточну дію та збережіть чернетку.':'Finish the current action and resolve any draft first.'
    }else remove(decision?'delivered':'declined')
  }
  discard.onclick=()=>remove('declined')
  pending.set(row,{link,remove})
  $('taskDock').append(row)
  return true
}

export function initReceipts(){
  const waiting=new Map()
  function ack({id,state}){
    const entry=waiting.get(id)
    if(!entry)return
    clearTimeout(entry.timer)
    waiting.delete(id)
    entry.resolve(state)
  }
  return {
    ack,
    close(){for(const id of waiting.keys())ack({id,state:'unknown'})},
    wait(id){
      return new Promise(resolve=>{
        const timer=setTimeout(()=>ack({id,state:'unknown'}),45000)
        waiting.set(id,{timer,resolve})
      })
    }
  }
}

// The full composer can be occupied by a local turn, a draft or a test
// dialog. A quick reply is scoped to this verified connection and chat.
export function quickReply(link,title,chat,send){
  if(link.replyBox?.open)return link.replyBox.querySelector('textarea').focus()
  const box=node('dialog'),field=node('textarea'),info=node('output')
  const controls=node('div'),actions=node('div',null,'row')
  controls.dataset.liveControls=''
  field.maxLength=4000
  field.rows=4
  field.setAttribute('aria-label',uk()?'Повідомлення':'Message')
  const close=node('button',uk()?'Закрити':'Close')
  const submit=node('button',uk()?'Надіслати':'Send','primary push')
  const drafts=link.replyDrafts??=new Map()
  field.value=drafts.get(chat)||''
  field.oninput=()=>{
    if(!field.value)drafts.delete(chat)
    else drafts.set(chat,field.value)
    if(drafts.size>10)drafts.delete(drafts.keys().next().value)
  }
  const hint=uk()?'Чернетка доступна до від’єднання.':'This draft lasts until disconnection.'
  actions.append(close,submit)
  box.append(node('h2',title),controls,field,node('small',hint),info,actions)
  document.body.append(box)
  link.replyBox=box
  close.onclick=()=>box.close()
  box.onclose=()=>{
    if(link.replyBox===box)link.replyBox=null
    box.remove()
  }
  submit.onclick=async()=>{
    if(!field.value.trim()||field.readOnly)return
    field.readOnly=submit.disabled=true
    info.textContent=uk()?'Очікування підтвердження…':'Waiting for receipt…'
    const sent=field.value
    try{
      if(await send(sent.trim())){
        if(drafts.get(chat)===sent)drafts.delete(chat)
        if(box.open)box.close()
      }else info.textContent=uk()?'Повідомлення не прийнято.':'Message not accepted.'
    }catch(error){info.textContent=error.message}
    finally{field.readOnly=submit.disabled=false}
  }
  box.showModal()
  field.focus()
}
