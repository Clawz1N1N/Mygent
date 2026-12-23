import test from 'node:test'
import assert from 'node:assert/strict'
import {androidSteps, androidProposal, mountMobile} from '../../web/mobile.js'

test('Android Freefall drafts are restricted to the reviewed view IDs and postconditions', () => {
  const allow = ['save','saved','list']
  const steps = 'forward list\nenabled save\ntap save\nselected saved'
  assert.equal(androidSteps(steps.replaceAll('\n','\r\n'), allow), steps)
  assert.equal(androidSteps('  disabled  saved\nunchecked\tlist '), 'disabled saved\nunchecked list')
  assert.equal(androidSteps('visible list\ntap save\ngone list', allow), 'visible list\ntap save\ngone list')
  assert.throws(()=>androidSteps('tap save\ngone list', allow))
  for(const direction of ['scrollUp','scrollDown','scrollLeft','scrollRight']){
    const step=direction+' list'
    const script=step+'\nvisible save'
    assert.equal(androidSteps(script,allow),script)
    assert.throws(()=>androidSteps(step+'\ntap save\nvisible saved',allow))
    assert.throws(()=>androidSteps(step+'\nvisible missing',allow))
  }
  const long='tap save\nenabled saved\n'.repeat(50).trim()
  assert.equal(androidSteps(long, allow),long)
  assert.throws(()=>androidSteps(long+'\ntap list',allow))
  for (const text of [null,'','tap save','tap save\nenabled unknown','enabled list\nlongPress saved',
    'tap save\ntap list\nchecked saved','text save\nselected list','enabled list\n'.repeat(2000),
    'enabled list\nselected list\n\ntap list\ndisabled saved','enabled list\nenabled saved extra',
    'enabled list\nselected saved\u202e']) assert.throws(()=>androidSteps(text,allow))
})

test('single-action planner still requires local text and never accepts batch fields', () => {
  const text = '{"operation":"text","viewId":"field"}'
  assert.throws(()=>androidProposal(text,['field'],''))
  assert.equal(androidProposal(text,['field'],'dummy').viewId,'field')
  assert.throws(()=>androidProposal('{"operation":"tap","viewId":"view","steps":[]}', ['view']))
})

test('local Android panel submits just the reviewed sequence, rejecting invalid edits before the bridge', async t=>{
  const packets=[], elements=[]
  const host=Object.assign(new EventTarget(), {
    location:new URL('https://appassets.androidplatform.net/index.html'),
    MygentAndroid:{device(request){
      packets.push(JSON.parse(request))
      return '{"testActions":true,"peerStatus":"off"}'
    }}
  })
  host.top=host
  globalThis.window=host
  globalThis.Option=class {constructor(label,value){this.value=value}}
  globalThis.document=Object.assign(new EventTarget(), {
    documentElement:{lang:'en'},getElementById(){},
    createElement(tag){
      const element=Object.assign(new EventTarget(),{
        tag,isConnected:true,append(){},add(item){this.value ||= item.value},setAttribute(){},replaceChildren(){}
      })
      elements.push(element)
      return element
    }
  })
  t.after(()=>{delete globalThis.window;delete globalThis.document;delete globalThis.Option})
  mountMobile({append(){}})
  await new Promise(resolve=>setImmediate(resolve))
  const editor=elements.find(el=>el.placeholder?.startsWith('tap save_button'))
  const submit=elements.find(el=>el.textContent==='Review sequence in Android')
  assert.equal(submit.disabled,false)
  editor.value='tap save\ntap save'
  await submit.onclick()
  assert.deepEqual(packets,[{op:'probe'}])
  editor.value='tap save\nenabled complete'
  await submit.onclick()
  assert.deepEqual(packets.at(-1),{op:'testAction',steps:editor.value})
  await elements.find(el=>el.textContent==='Cancel test').onclick()
  assert.deepEqual(packets.slice(-2),[{op:'stopTest'},{op:'probe'}])
})
