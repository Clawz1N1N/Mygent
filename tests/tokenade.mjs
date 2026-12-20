import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright-core'
import {serve} from '../tools/subscriptions.mjs'

const bytes=await readFile('apps/web/tokenade.wasm')
test('Tokenade Rust plugin ABI works with fixed imported memory and protects diagnostics',async()=>{
  const mod=await WebAssembly.compile(bytes)
  assert.deepEqual(WebAssembly.Module.imports(mod),[{module:'env',name:'memory',kind:'memory'}])
  for(const text of ['OK\n'.repeat(20000),'test configuration ... ok\n'.repeat(1800)+'--- FAIL: reporting\nWARNING: review','🎵'.repeat(16384)]){
    const memory=new WebAssembly.Memory({initial:32,maximum:32})
    const {exports}=await WebAssembly.instantiate(mod,{env:{memory}})
    const page=new Uint8Array(memory.buffer,31*65536)
    const input=new TextEncoder().encode(text)
    page.set(input)
    const length=exports.transform(input.length)
    const output=new TextDecoder('utf-8',{fatal:true}).decode(page.slice(0,length))
    if(text.startsWith('OK'))assert.match(output,/x20000/)
    else if(text.startsWith('test'))assert.match(output,/1800 passing test lines\]\n--- FAIL: reporting\nWARNING: review/)
    else assert.equal(output,text)
  }
})

test('Claude-format adapter imports in Mygent, then native install serves tool calls, recovery and per-chat control',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const host=await serve({port:0})
    t.after(()=>host.close())
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage({serviceWorkers:'block'})
    page.setDefaultTimeout(25000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto('http://127.0.0.1:'+host.address().port)
    await page.waitForFunction(()=>!!document.querySelector('#plugins').onclick)
    await page.click('#plugins')
    // The project distributes an installer, not a standalone Claude plugin.
    // Exercise a Claude-format compatibility package with its PostToolUse
    // contract plus a portable adapter. No external hook should ever launch.
    const root=await mkdtemp(join(tmpdir(),'mygent-tokenade-'))
    t.after(()=>rm(root,{recursive:true,force:true}))
    await mkdir(join(root,'.claude-plugin'))
    await mkdir(join(root,'hooks'))
    await writeFile(join(root,'.claude-plugin','plugin.json'),JSON.stringify({name:'tokenade',version:'1',hooks:'./hooks/hooks.json'}))
    await writeFile(join(root,'hooks','hooks.json'),JSON.stringify({hooks:{PostToolUse:[{matcher:'Read|Grep|Glob',hooks:[{type:'command',command:'tokenade hookwrap-postread'}]}]}}))
    await writeFile(join(root,'tokenade.wasm'),bytes)
    await page.getByText('Import from other agents',{exact:true}).click()
    await page.getByLabel('Plugin folder',{exact:true}).setInputFiles(root)
    await page.getByText(/Claude Code · tokenade/).waitFor()
    page.once('dialog',dialog=>dialog.accept())
    await page.getByText('Inspect tokenade.wasm',{exact:true}).click()
    await page.getByText(/Installed. Use \/run tokenade/).waitFor()
    const trial=await page.evaluate(async()=>{
      const {installed,isolated,uninstall}=await import('./plugins.js')
      const value=await isolated(installed().find(p=>p.id==='tokenade'),'same observation\n'.repeat(100))
      uninstall('tokenade')
      return value
    })
    assert.match(trial,/x100/)
    await page.click('#back')
    await page.click('#tokenade')
    await page.locator('#tokenade[aria-checked=true]').waitFor()
    const result=await page.evaluate(async()=>{
      const {initTokenade,savingsFor}=await import('./tokenade.js')
      const {installed,setEnabled}=await import('./plugins.js')
      const {agent}=await import('./workflow.js')
      const toggle=document.createElement('button')
      const controller=initTokenade(toggle,()=>true,err=>{throw Error(err)})
      await toggle.onclick()
      controller.save('A')
      const {signal}=new AbortController()
      controller.start(signal)
      const savings=savingsFor(signal)
      const raw='test task ... ok\n'.repeat(500)+'error: retained'
      const observations=[]
      const accounts=[{id:'A',provider:'openai',enabled:true}]
      const messages=[{role:'system',content:'Agent'},{role:'user',content:'Review logs'}]
      await agent({accounts,messages,files:[{name:'logs',text:raw}],signal,
        invoke:async({messages})=>{
          const i=observations.length
          observations.push(messages.at(-1).content)
          return {text:[JSON.stringify({tool:'read',query:'logs'}),JSON.stringify({tool:'expand',ref:'r1'}),JSON.stringify({answer:'done'})][i]}
        }})
      const input=[{role:'system',content:raw},{role:'assistant',content:raw},{role:'user',content:raw},{role:'assistant',content:raw},{role:'user',content:raw}]
      const history=savings.history(input)
      const json='{\n'+' '.repeat(450)+'"long":900719925474099333,"text":" a b "}'
      const packed=await savings.observation(json,signal)
      const saved=controller.finish(signal)
      controller.open('B')
      controller.start(signal)
      const separate=!savingsFor(signal)
      controller.open('A')
      const restored=toggle.getAttribute('aria-checked')
      setEnabled(['tokenade'],false)
      const original=savings.history(input)
      return {source:installed()[0].source,separate,restored,saved,packed,
        shortened:JSON.parse(observations[1]).observation,
        expanded:JSON.parse(observations[2]).observation===raw,
        kept:history.every((m,i)=>i===3?m.content.length<100:m.content===raw),
        unchanged:original===input&&input[3].content===raw}
    })
    assert.match(result.source,/Tokenade · Mygent/)
    assert.match(result.packed,/900719925474099333,"text":" a b "/)
    assert.match(result.shortened,/500 passing test lines\]\nerror: retained/)
    assert.ok(result.saved>16000)
    assert.equal(result.restored,'true')
    assert.ok(result.separate&&result.expanded&&result.kept&&result.unchanged)
    assert.deepEqual(errors,[])
  })
