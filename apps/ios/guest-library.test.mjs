import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mountIosLab, canRunIosCheck, runIosCheck} from '../web/ios-lab.js'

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
      return message.op==='guestLibraryCheck'?{passed:[true]}:{opened:true}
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
