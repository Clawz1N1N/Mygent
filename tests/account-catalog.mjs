import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, rm, mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright-core'
import {profileStore} from '../apps/desktop/shell/profiles.mjs'
import {serve} from '../tools/subscriptions.mjs'

test('Private profile handles persist, stay distinct and never expose arbitrary home directories',async t=>{
  const root=await mkdtemp(join(tmpdir(),'mygent-profiles-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const store=await profileStore(root)
  const first=await store.create(),second=await store.create()
  assert.notEqual(first,second)
  assert.notEqual(store.profiles.get(first),store.profiles.get(second))
  await mkdir(join(root,'profiles','unrelated'))
  const restored=await profileStore(root)
  assert.deepEqual(restored.profiles,store.profiles)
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
  let changed=false
  await page.route('**/bridge/**',route=>{
    const [op,profile]=new URL(route.request().url()).pathname.slice(8).split('/')
    if(op==='profiles')return route.continue()
    if(profile&&!store.profiles.has(profile))return route.abort()
    const displayName=profile?'studio@example.invalid':'personal@example.invalid'
    if(op==='profile-login')logins.push(profile)
    const models=profile?changed?['fast','new']:['fast','long']:['fast','default']
    return route.fulfill({json:{result:{login:'chatgpt',displayName,models,ordinaryUsageAllowed:true}}})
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
  await second.getByLabel('fast Enabled').uncheck()
  changed=true
  await second.getByText('Fetch models',{exact:true}).click()
  await second.getByRole('button',{name:'new',exact:true}).waitFor()
  assert.equal(await second.getByLabel('fast Enabled').isChecked(),false)
  assert.equal(await second.getByText('long',{exact:true}).count(),0)
  assert.equal(await page.locator('#model option').count(),4)
  await page.reload()
  await page.click('#models')
  await page.click('[data-tab=oauth]')
  await second.waitFor()
  assert.equal(await rows.count(),2)
  assert.deepEqual(errors,[])
})
