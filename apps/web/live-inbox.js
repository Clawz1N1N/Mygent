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
