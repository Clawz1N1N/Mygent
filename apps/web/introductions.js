// A mutual device connects two consenting live peers. An introduction conveys
// no workspace rights. New endpoints authenticate a separate hybrid channel.
import {Peer} from './mesh.js'
import {uid} from './store.js'
import {b64,un64} from './backup.js'
import {node} from './ui.js'

const routes=new Map()
const safe=s=>typeof s==='string'&&s.length<=40&&/^[\p{L}\p{M}\p{N} ._()-]+$/u.test(s)
const current=r=>routes.get(r.id)===r
const wire=(r,l,op,body={})=>l.send({kind:'route',route:r.id,op,...body})
const one=(r,op,body)=>wire(r,r.links[0],op,body)
let refresh,notice,attach
export const introducedPeers=()=>[...routes.values()].filter(r=>r.live).map(r=>
  (r.live.remoteName()||r.name)+(r.relay?' · via '+r.links[0].label:' · direct'))

function finish(r,message,except){
  if(!current(r))return
  routes.delete(r.id)
  clearTimeout(r.timer)
  if(!r.independent)for(const l of r.links)if(l.id!==except){
    try{Promise.resolve(wire(r,l,'end')).catch(()=>{})}catch{}
  }
  r.live?.close()
  r.peer?.close()
  notice.textContent=message
  refresh()
}
function add(r){
  routes.set(r.id,r)
  r.timer=setTimeout(()=>finish(r,'Introduction expired.'),600000)
  refresh()
}
function signal(r,op,value){
  if(new TextEncoder().encode(value).length>28000)throw Error('Route description too large.')
  return one(r,op,{value})
}
function endpoint(r){
  const tunnel=r.relay?{id:r.id,readyState:'connecting',bufferedAmount:0,close(){this.readyState='closed'},
    send:bytes=>one(r,'frame',{value:b64(new Uint8Array(bytes))})}:undefined
  r.peer=new Peer({tunnel,
    receive:()=>{},receiveFile:()=>{},
    receiveLive:packet=>r.live?.receive(packet),
    compare:code=>{r.code=code;refresh()},
    status:text=>{
      if(!current(r))return
      if(r.peer?.closed)return finish(r,'Peer route closed.')
      r.status=text
      if(r.peer?.ready&&!r.live){
        clearTimeout(r.timer)
        r.independent=!r.relay
        r.live=attach({introduced:true,name:(r.relay?'Routed ':'Direct ')+r.id.slice(0,6),send:p=>r.peer.sendLive(p)})
        one(r,'ready').catch(()=>{if(r.relay)finish(r,'Route lost.')})
      }
      refresh()
    }})
}
function valid(p){
  if(p.op==='frame')return typeof p.value==='string'&&p.value.length<=16408
  if(p.op==='offer'||p.op==='answer')return typeof p.value==='string'&&new TextEncoder().encode(p.value).length<=28000
  return ['accept','start','ready','open','end'].includes(p.op)
}
async function forward(r,link,p){
  const [a,b]=r.links
  const other=a.id===link.id?b:a
  if(p.op==='accept'&&!r.started){
    r.accepted.add(link.id)
    if(r.accepted.size===2){
      r.started=true
      r.status='Establishing the private connection…'
      refresh()
      await wire(r,a,'start')
    }
    return
  }
  if(!r.started)return
  if(p.op==='ready'){
    r.verified.add(link.id)
    if(r.verified.size===2){
      clearTimeout(r.timer)
      if(!r.relay){
        r.independent=true
        return finish(r,'Direct route established. Both devices can now disconnect from here.')
      }
      r.status='Forwarding encrypted packets'
      refresh()
    }
    return
  }
  if(p.op==='offer'&&link.id===a.id&&!r.offered)r.offered=true
  else if(p.op==='answer'&&link.id===b.id&&r.offered&&!r.answered)r.answered=true
  else if(p.op==='open'&&link.id===a.id&&r.answered&&!r.open)r.open=true
  else if(!(p.op==='frame'&&r.open&&r.relay))return
  await wire(r,other,p.op,p.value?{value:p.value}:{})
}
async function processPacket(r,link,p){
  if(!current(r)||r.independent)return
  if(p.op==='end')return finish(r,'Introduction ended.',link.id)
  if(r.bridge)return forward(r,link,p)
  if(!r.accepted)return
  if(p.op==='start'&&r.first&&!r.peer){
    endpoint(r)
    await signal(r,'offer',await r.peer.offer())
  }else if(p.op==='offer'&&!r.first&&!r.peer){
    endpoint(r)
    await signal(r,'answer',await r.peer.answer(p.value))
  }else if(p.op==='answer'&&r.first&&r.peer&&!r.peer.tx){
    await r.peer.finish(p.value)
    await one(r,'open')
    if(r.relay){r.peer.dc.readyState='open';r.peer.update()}
  }else if(p.op==='open'&&!r.first&&r.relay&&r.peer?.tx){
    r.peer.dc.readyState='open'
    r.peer.update()
  }else if(p.op==='frame'&&r.relay&&r.peer?.dc.readyState==='open'){
    await r.peer.read(un64(p.value).buffer)
  }
}
export function receiveIntroduction(link,p){
  if(!refresh||!link.introductions||typeof p.route!=='string'||!/^[a-f0-9]{32}$/.test(p.route))return
  const r=routes.get(p.route)
  if(!r){
    if(p.op!=='invite'||!safe(p.name)||typeof p.first!=='boolean'||typeof p.relay!=='boolean'||routes.size>=8)return
    if([...routes.values()].some(x=>!x.accepted&&x.links[0].id===link.id))return
    add({id:p.route,links:[link],name:p.name,first:p.first,relay:p.relay,status:'Invitation awaiting review'})
    return
  }
  if(!r.links.some(l=>l.id===link.id)||!valid(p))return
  // Keep the forwarding queue bounded and preserve packet order across
  // asynchronous transport, including the first encrypted confirmation.
  r.pending=(r.pending||0)+1
  if(r.pending>96)return finish(r,'Route overloaded. Try again.')
  r.chain=(r.chain||Promise.resolve()).then(()=>processPacket(r,link,p))
    .catch(()=>finish(r,'Route could not be established or verified.'))
    .finally(()=>r.pending--)
  return r.chain
}
export function mountIntroductions(root,links,activate){
  attach=activate
  const box=node('section',null,'hub-section introductions')
  const list=node('div'),pickA=node('select'),pickB=node('select'),mode=node('select')
  notice=node('output')
  notice.setAttribute('aria-live','polite')
  function button(text,fn){
    const b=node('button',text)
    b.type='button'
    b.onclick=async()=>{
      b.disabled=true
      try{await fn()}catch(e){notice.textContent=e.message}
      finally{if(b.isConnected)b.disabled=false}
    }
    return b
  }
  const available=()=>links().filter(l=>l.introductions)
  const invite=button('Introduce devices',async()=>{
    const [a,b]=[pickA,pickB].map(select=>available().find(l=>l.id===select.value))
    if(!a||!b||a.id===b.id||routes.size>=8)throw Error('Choose two different live devices. Limit of eight routes.')
    const r={id:uid(),links:[a,b],relay:mode.value==='relay',bridge:true,accepted:new Set(),verified:new Set(),status:'Waiting for both devices'}
    add(r)
    try{
      await Promise.all(r.links.map(l=>wire(r,l,'invite',{first:l===a,relay:r.relay,name:l===a?b.remote:a.remote})))
    }catch{finish(r,'Could not reach both devices.')}
  })
  for(const [el,label] of [[pickA,'First device'],[pickB,'Second device'],[mode,'Connection method']])el.setAttribute('aria-label',label)
  mode.append(new Option('Direct WebRTC','direct'),new Option('Encrypted through this device','relay'))
  box.append(node('h3','Connect two devices'),node('p','Introduce two live devices. Direct mode shares network addresses during setup. Use this device as a bridge when networks block a direct connection. Both owners must approve and compare codes privately.'),pickA,pickB,mode,invite,list,notice)
  root.append(box)
  refresh=()=>{
    const devices=available()
    for(const [i,select] of [pickA,pickB].entries()){
      const previous=select.value
      select.replaceChildren(new Option(i?'Second device':'First device',''),...devices.map(l=>new Option(l.label,l.id)))
      if(devices.some(l=>l.id===previous))select.value=previous
    }
    invite.disabled=devices.length<2||routes.size>=8
    list.replaceChildren()
    for(const r of routes.values()){
      const row=node('div',null,'route-card')
      row.append(node('b',r.bridge?r.links.map(l=>l.label).join(' ↔ '):r.name+' · introduced by '+r.links[0].label),
        node('p',(r.relay?'Encrypted via mutual device':'Direct WebRTC')+' · '+r.status))
      if(!r.bridge&&!r.accepted){
        row.append(node('small',r.relay?'The bridge sees traffic timing and size.':'Your network addresses will be shared with both devices.'),button('Accept introduction',async()=>{
          r.accepted=true
          r.status='Waiting for the peer'
          refresh()
          try{await one(r,'accept')}catch{finish(r,'Invitation no longer available.')}
        }))
      }
      if(r.code&&!r.live){
        row.append(node('strong',r.code))
        if(!r.peer.local&&r.peer.dc.readyState==='open')row.append(button('Codes match · enable live workspace',()=>r.peer.confirm()))
      }
      row.append(button(r.bridge?'End introduction':r.accepted?'Disconnect route':'Decline',()=>finish(r,'Route closed.')))
      list.append(row)
    }
  }
  addEventListener('mygent:links',()=>{
    const present=available()
    for(const r of routes.values())if(!r.independent&&r.links.some(l=>!present.some(x=>x.id===l.id)))finish(r,'Mutual device disconnected.')
    refresh()
  })
  addEventListener('pagehide',()=>{for(const r of routes.values())finish(r,'Route closed.')})
  refresh()
}
