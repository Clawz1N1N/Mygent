import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, rm, mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright-core'
import {profileStore} from '../apps/desktop/shell/profiles.mjs'
import {serve} from '../tools/subscriptions.mjs'
import {BridgeError} from '../tools/codex.mjs'
import {once} from 'node:events'

test('Blocked system profile offers isolated desktop sign-in without a download or changing profiles silently',async t=>{
  const root=await mkdtemp(join(tmpdir(),'mygent-recover-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const store=await profileStore(root)
  const env=process.env.MYGENT_CODEX_BIN
  delete process.env.MYGENT_CODEX_BIN
  t.after(()=>{if(env!==undefined)process.env.MYGENT_CODEX_BIN=env})
  const attempts=[]
  const host=await serve({port:0,profiles:store.profiles,systemCodex:process.execPath,
    invoke:async({listModels})=>{
      if(listModels)return {models:['test-chat']}
      if(attempts.length)return {login:'chatgpt',displayName:'user@example.test',ordinaryUsageAllowed:true}
      throw Object.assign(new BridgeError('Access denied'),{code:'profile-access'})
    },
    login:async({launch})=>{
      const child=launch('missing-private-bin',['-p','process.env.CODEX_HOME'],{stdio:['ignore','pipe','ignore']})
      attempts.push((await once(child.stdout,'data'))[0].toString().trim())
      return {login:'chatgpt',displayName:'user@example.test',ordinaryUsageAllowed:true}
    }})
  t.after(()=>host.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(10000)
  await page.exposeFunction('addProfile',store.create)
  await page.addInitScript(()=>{
    window.mygentDesktop={
      createProfile:()=>window.addProfile(),
      plugins:async()=>({codex:{installed:false,system:true}}),
      install:async()=>{throw Error('Unnecessary install')},
      progress:async()=>[]
    }
  })
  await page.goto('http://127.0.0.1:'+host.address().port+'/')
  await page.click('#models')
  await page.click('[data-tab=oauth]')
  const profile=page.getByLabel('ChatGPT CLI profile')
  await profile.selectOption('')
  await page.click('#useCodexAccount')
  await page.locator('#recoverCodex').waitFor()
  assert.equal(await profile.inputValue(),'')
  assert.deepEqual(attempts,[])
  await page.click('#recoverCodex')
  await page.locator('[data-oauth-provider=codex] .linkedProfile').filter({hasText:'user@example.test'}).waitFor()
  const id=await profile.inputValue()
  assert.match(id,/^p-[0-9a-f]{32}$/)
  assert.deepEqual(attempts,[store.profiles.get(id)])
  assert.equal(store.profiles.get(''),undefined)
})

test('Private profile handles persist, stay distinct and never expose arbitrary home directories',async t=>{
  const root=await mkdtemp(join(tmpdir(),'mygent-profiles-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const store=await profileStore(root)
  const first=await store.create(),second=await store.create()
  assert.notEqual(first,second)
  assert.notEqual(store.profiles.get(first),store.profiles.get(second))
  const privateAgy=await store.create('antigravity')
  assert.ok(store.agyProfiles.has(privateAgy))
  assert.ok(!store.profiles.has(privateAgy))
  assert.ok(!store.agyProfiles.has(first))
  await mkdir(join(root,'profiles','unrelated'))
  const restored=await profileStore(root)
  assert.deepEqual(restored.profiles,store.profiles)
  assert.deepEqual(restored.agyProfiles,store.agyProfiles)
  assert.equal(restored.profiles.get(''),undefined)
})

test('Desktop settings connect an existing Codex login and a separate profile with independent catalogs',async t=>{
  const root=await mkdtemp(join(tmpdir(),'mygent-profile-ui-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const store=await profileStore(root)
  const host=await serve({port:0,profiles:store.profiles})
  t.after(()=>host.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  const errors=[],logins=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.exposeFunction('addProfile',store.create)
  await page.addInitScript(()=>{
    window.mygentDesktop={
      createProfile:()=>window.addProfile(),
      plugins:async()=>({codex:{installed:false,system:true}}),
      install:async()=>true,
      progress:async()=>[]
    }
  })
  page.on('dialog',d=>d.accept())
  let changed=false,reloaded=false,catalogRequests=0
  await page.route('**/bridge/**',route=>{
    const [op,profile]=new URL(route.request().url()).pathname.slice(8).split('/')
    if(op==='profiles')return route.continue()
    if(profile&&!store.profiles.has(profile))return route.abort()
    const displayName=profile?reloaded?'renamed@example.invalid':'studio@example.invalid':'personal@example.invalid'
    if(op==='codex-models')catalogRequests++
    if(op==='profile-login')logins.push(profile)
    const models=profile?changed?['fast','new']:['fast','long']:['fast','default']
    return route.fulfill({json:{result:{login:'chatgpt',displayName,models,ordinaryUsageAllowed:true,efforts:{fast:['low','high']}}}})
  })
  await page.goto('http://127.0.0.1:'+host.address().port+'/')
  await page.click('#models')
  await page.click('[data-tab=oauth]')
  await page.getByLabel('ChatGPT CLI profile').selectOption('')
  await page.click('#useCodexAccount')
  const rows=page.locator('[data-oauth-provider=codex] .linkedProfile')
  await rows.filter({hasText:'personal@example.invalid'}).waitFor()
  await page.click('#addCodexAccount')
  const second=rows.filter({hasText:'studio@example.invalid'})
  await second.waitFor()
  assert.equal(await rows.count(),2)
  assert.equal(logins.length,1)
  assert.match(logins[0],/^p-[a-f0-9]{32}$/)
  assert.equal(await page.locator('#model option').count(),5)
  await second.getByLabel('fast Enabled').waitFor()
  await second.getByLabel('fast Reasoning').selectOption('high')
  assert.equal(await rows.first().getByLabel('fast Reasoning').inputValue(),'auto')
  await second.getByLabel('fast Enabled').uncheck()
  changed=true
  await second.getByText('Fetch models',{exact:true}).click()
  await second.getByRole('button',{name:'new',exact:true}).waitFor()
  assert.equal(await second.getByLabel('fast Enabled').isChecked(),false)
  assert.equal(await second.getByText('long',{exact:true}).count(),0)
  assert.equal(await page.locator('#model option').count(),4)
  const beforeReload=catalogRequests
  reloaded=true
  await page.reload()
  await page.click('#models')
  await page.click('[data-tab=oauth]')
  const renamed=rows.filter({hasText:'renamed@example.invalid'})
  await renamed.waitFor()
  assert.equal(await page.getByLabel('ChatGPT CLI profile').locator('option').filter({hasText:'renamed@example.invalid'}).count(),1)
  assert.equal(await renamed.getByLabel('fast Reasoning').inputValue(),'high')
  assert.equal(catalogRequests,beforeReload)
  assert.equal(await rows.count(),2)
  assert.deepEqual(errors,[])
})

test('Antigravity add account isolates profile discovery, effort, quota and chat from the signed-in account',async t=>{
  const root=await mkdtemp(join(tmpdir(),'mygent-agy-ui-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const store=await profileStore(root)
  const calls=[]
  const agy=async({action,home,model})=>{
    calls.push({action,home,model})
    if(action==='chat')return {result:'fixture response'}
    if(action==='models')return {result:{models:['suite-high','suite-low','suite-xhigh','other-high']}}
    const displayName=home?'work@example.org':'personal@example.org'
    return {result:{login:'antigravity',displayName,additional:[{name:'quota',primary:{usedPercent:home?20:10}}]}}
  }
  const host=await serve({port:0,...store,agy})
  t.after(()=>host.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.exposeFunction('addProfile',store.create)
  await page.addInitScript(()=>{
    window.mygentDesktop={createProfile:window.addProfile,plugins:async()=>({agy:{installed:true}}),progress:async()=>[]}
  })
  await page.goto('http://127.0.0.1:'+host.address().port+'/')
  await page.click('#models')
  await page.click('[data-tab=oauth]')
  await page.click('#useAgyAccount')
  const groups=page.locator('[data-oauth-provider=antigravity] .linkedProfile')
  const first=groups.filter({hasText:'personal@example.org'})
  await first.waitFor()
  await page.click('#addAgyAccount')
  const second=groups.filter({hasText:'work@example.org'})
  await second.waitFor()
  assert.equal(await groups.count(),2)
  assert.equal(await second.locator('.subscriptionModel').count(),2)
  assert.equal(await second.locator('.modelLimits').count(),2)
  assert.equal(await first.getByLabel('suite Reasoning').inputValue(),'high')
  await second.getByLabel('suite Reasoning').selectOption('low')
  assert.equal(await first.getByLabel('suite Reasoning').inputValue(),'high')
  await page.click('#settings [data-close]')
  assert.equal(await page.locator('#effort').inputValue(),'low')
  await page.reload()
  await page.waitForFunction(()=>document.getElementById('effort')?.value==='low')
  await page.fill('#prompt','hello')
  await page.click('#send')
  await page.locator('.assistant .content').filter({hasText:'fixture response'}).waitFor()
  const privateHome=[...store.agyProfiles.values()].find(Boolean)
  assert.deepEqual(calls.filter(c=>c.action==='chat'),[{action:'chat',home:privateHome,model:'suite-low'}])
  for(const action of ['status','models'])for(const home of [undefined,privateHome])
    assert.ok(calls.some(c=>c.home===home&&c.action===action))
  assert.deepEqual(errors,[])
})
