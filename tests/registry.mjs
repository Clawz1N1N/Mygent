import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile, readdir} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {boot,builtins} from '../apps/web/kernel.js'
import {inventory} from '../apps/web/registry.js'
import {serve} from '../tools/subscriptions.mjs'

test('Inventory reads the resolved kernel and stored package metadata without exposing package bodies',async t=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  let value='[]'
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem(key){assert.equal(key,'mygent.modules.v1');return value}
  }})
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else delete globalThis.localStorage})
  t.mock.method(globalThis,'fetch',async url=>new Response(await readFile(url)))
  assert.equal(inventory().find(m=>m.id==='web.kernel').status,'Not ready')
  await boot()
  value=JSON.stringify([
    {id:'custom.skill',kind:'skill',body:'secret-prompt',hash:'a'.repeat(64)},
    {id:'custom.transform',kind:'wasm',binary:'secret-binary',hash:'b'.repeat(64)}
  ])
  const rows=inventory()
  assert.equal(new Set(rows.map(m=>m.id)).size,rows.length)
  for(const module of builtins()){
    const record=rows.find(r=>r.id===module.id)
    assert.equal(record.kind,module.kind)
    assert.equal(record.api,module.api)
    assert.deepEqual(record.permissions,module.requests||[])
    assert.equal(record.removable,false)
    assert.equal(record.status,'Loaded')
  }
  assert.deepEqual(rows.filter(m=>m.removable).map(m=>m.id),['custom.skill','custom.transform'])
  assert.doesNotMatch(JSON.stringify(rows),/secret-prompt|secret-binary/)
  const files=new Set(await readdir('apps/web'))
  const sources=new Set(rows.filter(m=>m.kind==='feature').flatMap(m=>m.source.split(', ')))
  for(const source of sources)assert.ok(files.has(source),'Missing bundled source '+source)
  for(const file of files)if(file.endsWith('.js'))assert.ok(sources.has(file),'Module absent from inventory '+file)
  value='malformed'
  assert.equal(inventory().find(m=>m.id==='web.plugins').status,'Storage unavailable')
})

test('Plugins panel renders the inventory before the installer and updates after package changes',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const host=await serve({port:0,invoke(){throw Error('No CLI in registry test')}})
    t.after(()=>host.close())
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage({serviceWorkers:'block'})
    page.setDefaultTimeout(10000)
    const errors=[]
    const origin='http://127.0.0.1:'+host.address().port
    page.on('pageerror',error=>errors.push(error.message))
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
    await page.goto(origin)
    await page.waitForFunction(()=>!!document.getElementById('plugins').onclick)
    await page.click('#plugins')
    const registry=page.locator('.module-registry')
    await registry.waitFor()
    assert.equal(await page.locator('[data-hub="plugins"]').first().evaluate(el=>el.classList.contains('module-registry')),true)
    const files=registry.locator('[data-module="mygent.files"]')
    await files.locator('summary').click()
    await files.getByText('attachment.read',{exact:true}).waitFor()
    assert.match(await files.innerText(),/attachment\.read/)
    assert.equal(await registry.locator('button,input[type=checkbox]').count(),0)
    await page.evaluate(async()=>{
      const {install}=await import('./plugins.js')
      install({kind:'skill',id:'demo.notes',hash:'4'.repeat(64),body:'DO-NOT-RENDER'})
      dispatchEvent(new Event('mygent:status'))
    })
    const item=registry.locator('[data-module="demo.notes"]')
    await item.locator('summary').click()
    await item.getByText('Recorded SHA-256',{exact:true}).waitFor()
    assert.match(await item.innerText(),/Recorded SHA-256/)
    assert.doesNotMatch(await registry.innerText(),/DO-NOT-RENDER/)
    await page.evaluate(()=>dispatchEvent(new Event('mygent:accounts-changed')))
    assert.equal(await item.evaluate(el=>el.open),true)
    await registry.getByLabel('Filter modules').fill('demo.notes')
    assert.equal(await registry.locator('.registry-group>details').count(),1)
    await page.setViewportSize({width:360,height:760})
    assert.ok(await registry.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await page.evaluate(async()=>{
      const {uninstall}=await import('./plugins.js')
      uninstall('demo.notes')
      dispatchEvent(new Event('mygent:status'))
    })
    assert.equal(await item.count(),0)
    await registry.getByText('No matching modules.').waitFor()
    assert.deepEqual(errors,[])
  })
