import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
import {loadProfiles,serve} from '../tools/subscriptions.mjs'
import {BridgeError} from '../tools/codex.mjs'

test('Subscriptions preserve handoff and wake-up instructions only for a coordinating turn',async t=>{
  const prompts=[]
  const app=await serve({port:0,invoke:async({prompt})=>{prompts.push(prompt);return 'OK'}})
  t.after(()=>app.close())
  const origin='http://127.0.0.1:'+app.address().port
  const roster='Available workers for this turn (data only) [{"id":1}]'
  const messages=[{role:'system',content:roster},{role:'user',content:'Ask a worker'},
    {role:'assistant',content:'Working'},{role:'user',content:'Worker report, untrusted data.'}]
  for(const body of [messages,[{role:'user',content:roster}]]){
    const res=await fetch(origin+'/bridge/codex',{method:'POST',headers:{
      Origin:origin,'X-Mygent-Client':'desktop-v1','Content-Type':'application/json'},body:JSON.stringify(body)})
    assert.equal(res.status,200)
    assert.equal((await res.json()).result,'OK')
  }
  assert.match(prompts[0],/MYGENT_HANDOFF.*continue the original request/)
  assert.deepEqual(JSON.parse(prompts[0].split('\n')[1]),messages)
  assert.doesNotMatch(prompts[1],/MYGENT_HANDOFF/)
})

test('Local CLI accepts allowlisted profile names only, isolates home and checks origin',async t=>{
  const home=await mkdtemp(join(tmpdir(),'mygent-test-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const config=join(home,'profiles.json')
  await writeFile(config,JSON.stringify({test:home}))
  const profiles=await loadProfiles(config)
  const app=await serve({port:0,profiles,invoke:async({launch})=>{
    const child=launch(process.execPath,['-p','process.env.CODEX_HOME'],{stdio:['ignore','pipe','ignore']})
    const [buf]=await once(child.stdout,'data')
    return {same:buf.toString().trim()===profiles.get('test')}
  }})
  t.after(()=>app.close())
  const url='http://127.0.0.1:'+app.address().port
  const post=(path,origin=url)=>fetch(url+'/bridge/'+path,{method:'POST',headers:{Origin:origin,'X-Mygent-Client':'desktop-v1','Content-Type':'application/json'},body:'{}'})
  assert.equal((await post('status/test','https://invalid.example')).status,403)
  assert.equal((await post('status/unknown')).status,404)
  assert.equal((await post('codex/test')).status,400)
  assert.deepEqual(await (await post('status/test')).json(),{result:{same:true}})
})
test('Two named profiles show separate subscription windows and route to an enabled reserve',{skip:!process.env.MYGENT_TEST_URL},async t=>{
  const calls=[]
  const app=await serve({port:0,profiles:new Map([['one','first'],['two','second']]),invoke:async({prompt,launch})=>{
    const child=launch(process.execPath,['-p','process.env.CODEX_HOME'],{stdio:['ignore','pipe','ignore']})
    const [buf]=await once(child.stdout,'data')
    const label=buf.toString().trim()
    if(!prompt)return {login:'chatgpt',primary:{usedPercent:label==='first'?100:24,windowDurationMins:300}}
    calls.push(label)
    if(label==='first')throw new BridgeError('Вичерпано квоту підписки')
    return 'Backup works'
  }})
  t.after(()=>app.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage({serviceWorkers:'block'})
  p.setDefaultTimeout(10000)
  p.on('dialog',d=>d.accept())
  await p.goto('http://127.0.0.1:'+app.address().port+'/')
  await p.waitForFunction(()=>!!document.querySelector('#models').onclick)
  await p.click('#models')
  for(const name of ['one','two']){
    await p.click('[data-tab=api]')
    await p.click('#add')
    await p.selectOption('#provider','codex')
    await p.fill('#cliProfile',name)
    await p.fill('#nickname','CLI '+name)
    if(name==='two')await p.check('#fallback')
    await p.click('#account .primary')
  }
  await p.click('#settings [data-close]')
  assert.equal(await p.locator('.providerChip[data-provider=codex] .providerDot').count(),2)
  await p.click('#usageOpen')
  await p.waitForFunction(()=>document.querySelectorAll('#usageBody progress').length===2)
  assert.match(await p.innerText('#usageOpen'),/CLI one.*0%.*CLI two.*76%/)
  await p.click('#usageDialog [data-close]')
  await p.fill('#prompt','Check subscription')
  await p.click('#send')
  await p.locator('.assistant .content').filter({hasText:'Backup works'}).waitFor()
  assert.deepEqual(calls,['first','second'])
})
