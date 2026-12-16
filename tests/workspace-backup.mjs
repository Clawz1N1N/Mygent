import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {decrypt} from '../apps/web/backup.js'

test('An opted-in backup sends only encrypted profiles, stops on request and defers merging until review',
  {skip:!process.env.MYGENT_TEST_URL,timeout:60000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  const writes=[]
  const endpoint='https://workspace.invalid/private.json'
  await page.route(endpoint,async route=>{
    const req=route.request()
    if(req.method()==='PUT'){
      writes.push(req.postData())
      return route.fulfill({status:200,body:''})
    }
    return route.fulfill({status:200,body:writes.at(-1)})
  })
  await page.goto(process.env.MYGENT_TEST_URL)
  await page.waitForFunction(()=>document.querySelector('#devices').onclick)
  await page.evaluate(async()=>{
    const {storage,transact}=await import('./store.js')
    const db=await storage()
    await transact(db,s=>{
      s.put({id:'project',kind:'project',name:'Sample project'},'project')
      s.put({id:'context',memory:'private profile text',privateSecret:'auth-file-DO-NOT-SEND'},'context')
    })
    db.close()
  })
  const confirmations=[]
  page.on('dialog',async d=>{
    confirmations.push(d.message())
    if(d.message().startsWith('Start automatic'))await d.accept()
    else await d.dismiss()
  })
  await page.click('#devices')
  const box=page.locator('[data-hub=backups]')
  await box.getByText('Workspace backup and schedule',{exact:true}).click()
  await box.getByRole('combobox',{name:'Service',exact:true}).selectOption('custom')
  const passphrase='archive-fixture-phrase'
  await box.getByLabel('File URL or ID').fill(endpoint)
  await box.getByLabel('Archive password').fill(passphrase)
  await box.getByText('Start automatic backup',{exact:true}).click()
  await box.getByText(/Automatic backup active/).waitFor()
  assert.equal(writes.length,1)
  assert.doesNotMatch(writes[0],/Sample project|archive-fixture-phrase|private profile text|auth-file/)
  assert.equal(JSON.parse(writes[0]).format,'mygent-workspace-v1')
  await assert.rejects(decrypt(writes[0],passphrase))
  await page.evaluate(async()=>{
    const {storage,transact}=await import('./store.js')
    const db=await storage()
    await transact(db,s=>s.put({id:'p2',kind:'project',name:'Second project'},'p2'))
    db.close()
    window.dispatchEvent(new Event('mygent:turn-complete'))
  })
  await page.waitForRequest(req=>req.url()===endpoint&&req.method()==='PUT')
  await box.getByText(/Automatic backup active/).waitFor()
  assert.equal(writes.length,2)
  await box.getByText('Stop automatic backup',{exact:true}).click()
  await box.getByLabel('Archive password').fill(passphrase)
  await box.getByText('Review cloud workspace',{exact:true}).click()
  await box.getByText('Import cancelled',{exact:true}).waitFor()
  assert.ok(confirmations.some(s=>s.includes('2 projects')&&s.includes('Merge this workspace')))
  assert.equal(await page.evaluate(async()=>{
    const {storage,transact}=await import('./store.js')
    const db=await storage()
    const keys=await transact(db,s=>s.getAllKeys(),'readonly')
    db.close()
    return keys.some(k=>String(k).startsWith('profile-import-'))
  }),false)
})
