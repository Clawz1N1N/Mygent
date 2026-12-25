import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {mountIosLab, canRunIosCheck, runIosCheck} from '../web/ios-lab.js'

test('Rune cold launch is a native guest-only verification, separate from reviewed WDA gestures', async()=>{
  const [ui,runner]=await Promise.all(['RuneTestsController','WebDriverAgentPlugin'].map(name=>
    readFile(new URL('./Sources/'+name+'.swift',import.meta.url),'utf8')))
  assert.match(ui,/restartGuest\.isHidden = linkedGuest == nil/)
  assert.match(ui,/command\(restartGuest, .*submit\("restartGuest"\)/)
  assert.match(runner,/if action == "restartGuest" && linkedGuest == nil \{\s*throw LabError/)
  assert.match(runner,/restarting \? \.destructive : \.default/)
  assert.equal(runner.match(/options\["forceAppLaunch"\] = .*/g)?.join(''), 'options["forceAppLaunch"] = action == "restartGuest"')
  assert.match(runner,/while !\(try await inspect\(\(guestTest\.marker, "visible"\)\)\)[\s\S]*?if action == "verifyGuest" \|\| action == "restartGuest" \{\s*return \["verifiedGuest": true/)
})

function openLab(protocol) {
  const elements = [], messages = []
  const createElement = tag => {
    const element = {
      tag, value:'', dataset: {}, isConnected:true,
      add(item) {this.value ||= item.value}, append() {}, setAttribute() {}, replaceChildren() {},
      focus() {}, remove() {}, removeAttribute() {}, showModal() {},
      close(value) {this.returnValue=value;this.onclose()},
      querySelectorAll() {return elements.filter(x=>x.tag==='input'||x.tag==='select')}
    }
    elements.push(element)
    return element
  }
  globalThis.document = {createElement,querySelector:()=>null,body:{append(){}}}
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>null}})
  globalThis.window = {webkit: {messageHandlers: {
    mygentDevice: {async postMessage(message) {
      messages.push(message)
      return message.op==='guestLibraryCheck'||message.op==='linkedGuest'&&message.action==='check'?{passed:[true]}:{opened:true}
    }}
  }}}
  window.top = window
  globalThis.location = {protocol, host:'localhost', pathname:'/index.html'}
  globalThis.Option = class {constructor(label,value){this.value=value}}
  globalThis.dispatchEvent = globalThis.addEventListener = () => {}
  mountIosLab(createElement('div'))
  return {elements,messages, open:elements.find(x=>x.tag==='button'&&x.textContent.startsWith('Open IPA'))}
}

test('the iOS library bridge only requests a local sheet after a trusted tap', async()=>{
  const {open,messages}=openLab('mygent:')
  assert.ok(open)
  await open.onclick({isTrusted:false})
  assert.deepEqual(messages,[])
  await open.onclick({isTrusted:true})
  assert.deepEqual(messages,[{op:'guestLibrary'}])
  assert.equal(open.disabled,false)
})

test('a public web client cannot select a guest through the native lab',()=>{
  assert.equal(openLab('https:').open,undefined)
})

test('linked Freefall uses registered UIKit controls, no bundle ID or external runner',async()=>{
  const {elements,messages}=openLab('mygent:')
  window.addEventListener=window.removeEventListener=()=>{}
  const scene={id:'a',name:'Linked example',controls:['add','count'],tappable:['add']}
  window.webkit.messageHandlers.mygentDevice.postMessage=async packet=>{
    messages.push(packet)
    return packet.action==='catalog'?{scenes:[scene]}:{passed:[true,false],times:[18,2000]}
  }
  const select=elements.find(e=>e.textContent==='Freefall · Choose linked app')
  await select.onclick({isTrusted:false})
  assert.deepEqual(messages,[])
  await select.onclick({isTrusted:true})
  assert.deepEqual(messages.shift(),{op:'linkedGuest',action:'catalog'})
  const pending=elements.find(e=>e.textContent==='Run batch · Linked example').onclick({isTrusted:true})
  const [first,act,second,check]=elements.filter(e=>e.tag==='select').slice(-4)
  first.value=second.value='count'
  act.value='tap'
  check.value='visible'
  const approve=elements.find(e=>e.textContent==='Run checks')
  approve.onclick({isTrusted:true})
  assert.deepEqual(messages,[])
  first.value='add'
  approve.onclick({isTrusted:true})
  await pending
  const [{checkId,...packet}]=messages
  assert.match(checkId,/^[a-f0-9]{32}$/)
  assert.deepEqual(packet,{op:'linkedGuest',action:'batch',scene:'a',checks:[{element:'add',expect:'tap'},{element:'count',expect:'visible'}]})
  assert.match(elements.find(e=>e.tag==='output').textContent,/FAIL · 2000 ms · visible count/)
})

test('local WDA batch needs trusted approval, validates postconditions and keeps timing local',async()=>{
  const {elements,messages}=openLab('mygent:')
  const run=elements.find(x=>x.textContent==='Run fast batch')
  elements.find(x=>x.placeholder==='com.example.TestApp').value='local.mygent.app'
  window.webkit.messageHandlers.mygentDevice.postMessage=async data=>{
    messages.push(data)
    return {passed:[true,true],times:[8,51]}
  }
  await run.onclick({isTrusted:false})
  assert.equal(elements.find(x=>x.textContent==='Run checks'),undefined)
  const pending=run.onclick({isTrusted:true})
  const [a,b]=elements.filter(x=>x.tag==='input').slice(-2)
  const [one,two]=elements.filter(x=>x.tag==='select').slice(-2)
  a.value='go'
  b.value='done'
  one.value='tap'
  const confirm=elements.find(x=>x.textContent==='Run checks')
  for(const gesture of ['tap','doubleTap','longPress','twoFingerTap','swipeLeft']){
    two.value=gesture
    confirm.onclick({isTrusted:true})
    assert.match(elements.filter(x=>x.tag==='output').at(-1).textContent,/follow every gesture with a check/)
    assert.deepEqual(messages,[])
  }
  two.value='selected'
  confirm.onclick({isTrusted:false})
  assert.deepEqual(messages,[])
  confirm.onclick({isTrusted:true})
  await pending
  const {checkId,...packet}=messages[0]
  assert.match(checkId,/^[a-f0-9]{32}$/)
  assert.deepEqual(packet,{op:'wda',action:'batch',bundleId:'local.mygent.app',
    checks:[{element:'go',expect:'tap'},{element:'done',expect:'selected'}]})
  assert.match(elements.find(x=>x.tag==='output').textContent,/PASS · 51 ms · selected done/)
  assert.equal(elements.find(x=>x.textContent==='Stop batch').hidden,true)
})

test('cancelling a linked batch is scoped to its scene and its own request',async()=>{
  const {elements,messages}=openLab('mygent:')
  const events=new EventTarget()
  window.addEventListener=events.addEventListener.bind(events)
  window.removeEventListener=events.removeEventListener.bind(events)
  let finish
  const completed=new Promise(resolve=>{finish=resolve})
  window.webkit.messageHandlers.mygentDevice.postMessage=async packet=>{
    messages.push(packet)
    if(packet.action==='catalog')return {scenes:[{id:'demo',name:'Demo',controls:['item'],tappable:[]}]}
    if(packet.action==='batch')return completed
    if(packet.action==='cancelCheck')finish({cancelled:true})
    return {}
  }
  await elements.find(e=>e.textContent==='Freefall · Choose linked app').onclick({isTrusted:true})
  const pending=elements.find(e=>e.textContent==='Run batch · Demo').onclick({isTrusted:true})
  elements.find(e=>e.textContent==='Run checks').onclick({isTrusted:true})
  await new Promise(resolve=>setImmediate(resolve))
  events.dispatchEvent(new Event('pagehide'))
  await pending
  assert.equal(messages[1].action,'batch')
  assert.deepEqual(messages[2],{op:'linkedGuest',action:'cancelCheck',scene:'demo',checkId:messages[1].checkId})
})

test('a peer goal never becomes a selector, action, native input or shared output', async()=>{
  const {elements,messages}=openLab('mygent:')
  const permit=elements.find(x=>x.type==='checkbox')
  assert.equal(canRunIosCheck(),false)
  permit.checked=true
  permit.onchange({isTrusted:true})
  try{
    assert.equal(canRunIosCheck(),true)
    const pending=runIosCheck({goal:'tap library.delete'})
    const approve=elements.find(x=>x.textContent==='Run checks')
    assert.deepEqual(messages,[])
    approve.onclick({isTrusted:true})
    const report=await pending
    assert.match(report,/PASS/)
    assert.doesNotMatch(report,/library\.|tap/)
    const [{checkId,...body}]=messages
    assert.match(checkId,/^[a-f0-9]{32}$/)
    assert.deepEqual(body,{op:'guestLibraryCheck',action:'check',checks:[{element:'library.import',expect:'unique'}]})
  }finally{
    permit.checked=false
    permit.onchange({isTrusted:true})
    assert.equal(canRunIosCheck(),false)
  }
})

test('linked apps stay local and every paired step targets a registered guest control',async()=>{
  const find=({elements})=>elements.find(x=>x.tag==='button'&&x.textContent==='Open linked apps')
  assert.equal(find(openLab('https:')),undefined)
  const lab=openLab('mygent:')
  const {elements,messages}=lab
  await find(lab).onclick({isTrusted:false})
  assert.deepEqual(messages,[])
  await find(lab).onclick({isTrusted:true})
  assert.deepEqual(messages.shift(),{op:'linkedGuest'})
  const [library,guest]=elements.filter(e=>e.type==='checkbox')
  guest.checked=true
  guest.onchange({isTrusted:true})
  try{
    assert.equal(library.checked,false)
    assert.equal(canRunIosCheck(),true)
    const pending=runIosCheck({goal:'tap library.delete'})
    const [id,action]=elements.filter(e=>e.tag==='select').slice(-2)
    const approve=elements.find(e=>e.textContent==='Run checks')
    id.value='library.delete'
    action.value='tap'
    approve.onclick({isTrusted:true})
    assert.deepEqual(messages,[])
    id.value='board.add'
    approve.onclick({isTrusted:true})
    const report=await pending
    const [{checkId,...payload}]=messages
    assert.match(checkId,/^[a-f0-9]{32}$/)
    assert.deepEqual(payload,{op:'linkedGuest',action:'check',checks:[{element:'board.add',expect:'tap'}]})
    assert.match(report,/linked app checks\n1\. Tap once · PASS/)
    assert.doesNotMatch(report,/board\.|library\.|image/)
  }finally{
    guest.checked=false
    guest.onchange({isTrusted:true})
  }
})

test('only an interrupted Mygent test enables recovery, without replaying actions',async()=>{
  const {elements,messages}=openLab('mygent:')
  const check=elements.find(x=>x.textContent==='Check runner')
  const end=elements.find(x=>x.textContent==='End interrupted session')
  const batch=elements.find(x=>x.textContent==='Run fast batch')
  const bundle=elements.find(x=>x.placeholder==='com.example.TestApp')
  bundle.value='local.example.demo'
  await end.onclick({isTrusted:true})
  assert.deepEqual(messages,[])
  window.webkit.messageHandlers.mygentDevice.postMessage=async data=>{
    messages.push(data)
    return data.action==='status'?{ready:false,canRecover:true,message:'Interrupted'}:{ready:true,message:'Ready'}
  }
  await check.onclick({isTrusted:true})
  assert.equal(batch.disabled,true)
  assert.equal(end.disabled,false)
  await end.onclick({isTrusted:false})
  await end.onclick({isTrusted:true})
  assert.deepEqual(messages.map(x=>x.action),['status','recover'])
  assert.ok(messages.every(m=>m.op==='wda'&&!m.sessionId))
  assert.equal(batch.disabled,false)
  assert.equal(end.disabled,true)
  assert.equal(elements.find(e=>e.tag==='output').textContent,'Ready')
})

test('LiveContainer document handoff opens the local library without sending file paths',async()=>{
  const {elements,messages}=openLab('mygent:')
  const choose=elements.find(e=>e.textContent==='Choose IPA for LiveContainer')
  await choose.onclick({isTrusted:false})
  assert.deepEqual(messages,[])
  await choose.onclick({isTrusted:true})
  assert.deepEqual(messages,[{op:'guestLibrary'}])
  assert.match(elements.find(e=>e.tag==='output').textContent,/Open IPA in/)
})
