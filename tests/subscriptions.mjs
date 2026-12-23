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
  const app=await serve({port:0,invoke:async({prompt,system})=>{prompts.push({prompt,system});return 'OK'}})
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
  assert.match(prompts[0].prompt,/MYGENT_HANDOFF.*continue the original request/)
  assert.equal(prompts[0].system,roster)
  assert.deepEqual(JSON.parse(prompts[0].prompt.split('\n')[1]),messages.slice(1))
  assert.equal(prompts[1].system,undefined)
  assert.doesNotMatch(prompts[1].prompt,/MYGENT_HANDOFF/)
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
  assert.deepEqual(calls,['second'],'confirmed exhausted profile must be skipped before generation')
})

test('Aborting a queued request never starts its provider', {timeout:15000},async t=>{
  const active=[],seen=[]
  const server=await serve({port:0,capacity:()=>1,invoke:async({prompt})=>{
    seen.push(JSON.parse(prompt.split('\n')[1])[0].content)
    return new Promise(r=>active.push(r))
  }})
  t.after(()=>{active.forEach(r=>r('done'));server.close()})
  const origin='http://127.0.0.1:'+server.address().port
  const post=(content,signal)=>fetch(origin+'/bridge/codex',{method:'POST',signal,
    headers:{Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
    body:JSON.stringify([{role:'user',content}])})
  const first=post('one')
  await t.waitFor(()=>assert.equal(active.length,1))
  const ctl=new AbortController()
  const cancelled=post('cancelled',ctl.signal)
  const next=post('two')
  await new Promise(r=>setTimeout(r,100))
  ctl.abort()
  await assert.rejects(cancelled,/abort/i)
  await new Promise(r=>setTimeout(r,100))
  active.shift()('one')
  await first
  await t.waitFor(()=>assert.equal(active.length,1))
  assert.deepEqual(seen,['one','two'])
  active.shift()('two')
  assert.equal((await next).status,200)
})

test('Copilot receives one system instruction and Antigravity receives a single complete transcript',async t=>{
  const messages=[{role:'system',content:'Mygent role marker'},{role:'user',content:'Question'}]
  const seen=[]
  const invoke=async({prompt,system})=>{if(!system)assert.match(prompt,/Antigravity is the text engine/);seen.push([system,JSON.parse(prompt.split('\n')[1])]);return {result:'OK'}}
  const app=await serve({port:0,agy:invoke,copilot:invoke})
  t.after(()=>app.close())
  const origin='http://127.0.0.1:'+app.address().port
  for(const path of ['copilot-chat','agy-chat']){
    const r=await fetch(origin+'/bridge/'+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},body:JSON.stringify(messages)})
    assert.equal(r.status,200)
  }
  assert.deepEqual(seen,[[messages[0].content,messages.slice(1)],[undefined,messages]])
})

test('Startup metadata can overlap chat on the same profile without blocking the first request', {timeout:15000},async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers()
  const app=await serve({port:0,capacity:()=>2,invoke:async({prompt})=>{
    if(prompt)return 'reply'
    ready.resolve()
    await release.promise
    return {login:'chatgpt'}
  }})
  t.after(()=>{release.resolve();app.close()})
  const origin='http://127.0.0.1:'+app.address().port
  const post=path=>fetch(origin+'/bridge/'+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
    body:path==='codex'?'[{"role":"user","content":"test"}]':'{}'})
  const status=post('status')
  await ready.promise
  assert.equal((await post('login')).status,409)
  assert.equal((await (await post('codex')).json()).result,'reply')
  release.resolve()
  assert.equal((await status).status,200)
})

test('Only the authenticated private Codex bridge accepts a single inline JPEG frame', async t=>{
  const calls=[]
  const invoke=async data=>{ calls.push(data);return '[]' }
  const token='test-private'
  const host=await serve({port:0,rune:{token},invoke})
  const publicHost=await serve({port:0,invoke})
  t.after(()=>{host.close();publicHost.close()})
  const frame=Buffer.from([255,216,255,0,255,217]).toString('base64')
  const messages=[{role:'system',content:'plan'},{role:'user',content:'review'}]
  const post=async (app,path='codex',image=frame,session=token)=>{
    const origin='http://127.0.0.1:'+app.address().port
    const r=await fetch(origin+'/bridge/'+path,{method:'POST',headers:{
      Origin:origin,'X-Mygent-Client':'desktop-v1','Content-Type':'application/json',
      'X-Mygent-Session':session,'X-Mygent-Frame':'jpeg'},body:JSON.stringify({frame:image,messages})})
    await r.text()
    return r.status
  }
  assert.equal(await post(publicHost),403)
  assert.equal(await post(host,'codex',frame,'wrong'),403)
  assert.equal(await post(host,'agy-chat'),403)
  assert.equal(await post(host,'codex','https://invalid.test/x'),400)
  assert.equal(await post(host),200)
  assert.equal(calls.length,1)
  assert.equal(calls[0].frame,'data:image/jpeg;base64,'+frame)
  assert.equal(calls[0].system,'plan')
  assert.ok(!calls[0].prompt.includes(frame))
})
