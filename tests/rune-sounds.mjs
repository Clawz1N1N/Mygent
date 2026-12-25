import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

test('Rune browser chimes prime once and produce two ramped tones',async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const code=(await readFile('apps/rune/src/sounds.rs','utf8')).match(/inline_js\s*=\s*r#"([\s\S]*?)"#/)[1]
  await page.setContent('<button>Enable</button>')
  await page.evaluate(async script=>{
    window.chime=await import(URL.createObjectURL(new Blob([script],{type:'text/javascript'})))
    window.starts=[]
    window.gains=[]
    const start=OscillatorNode.prototype.start,ramp=AudioParam.prototype.linearRampToValueAtTime
    OscillatorNode.prototype.start=function(t){starts.push([this.frequency.value,t]);return start.call(this,t)}
    AudioParam.prototype.linearRampToValueAtTime=function(v,t){gains.push(v);return ramp.call(this,v,t)}
    chime.notify(10,20,100)
    document.querySelector('button').onclick=()=>{chime.prime();chime.prime()}
  },code)
  await page.click('button')
  const [starts,gains,elapsed]=await page.evaluate(async()=>{
    const before=chime.clock()
    const cancelled=chime.wait(90000)
    chime.cancelWait()
    if(await cancelled || !(await chime.wait(40)))throw Error('timer cancellation failed')
    chime.notify(440,880,50)
    return [window.starts,window.gains,chime.clock()-before]
  })
  assert.deepEqual(starts.map(([hz])=>hz),[440,880])
  assert.ok(starts[1][1]-starts[0][1]>=.087)
  assert.deepEqual(gains,[.08,0,.08,0])
  assert.ok(elapsed>=25)
})
