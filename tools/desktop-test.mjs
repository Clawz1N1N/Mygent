// Run against a real Electron runtime, separate from headless web tests.
import {_electron as electron} from 'playwright-core'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {resolve} from 'node:path'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const server=createServer((req,res)=>{
  res.setHeader('Content-Type','text/html')
  res.end('<title>Fixture</title><button onclick="this.textContent=\'Done\'">Run</button><input type="search" placeholder="Search">')
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const fixture='http://127.0.0.1:'+server.address().port+'/'
let desktop
try{
  const home=process.env.MYGENT_TEST_DATA||await mkdtemp(resolve(tmpdir(),'mygent-test-'))
  desktop=await electron.launch({executablePath:resolve(process.env.MYGENT_ELECTRON),args:[resolve('apps/desktop/shell')],
    env:{...process.env,MYGENT_DATA:home},timeout:50000})
  const page=await desktop.firstWindow({timeout:30000})
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>console.error(e.message))
  await page.waitForFunction(()=>!!document.getElementById('composer')?.onsubmit)
  assert.equal(await page.evaluate(()=>typeof process),'undefined')
  console.log('Standalone window loaded')
  await page.click('#plugins')
  await page.waitForFunction(()=>document.querySelectorAll('.providerPackages .registry-actions').length===4)
  await page.click('#back')
  if(process.env.MYGENT_CHECK_CODEX){
    const plugins=await page.evaluate(()=>mygentDesktop.plugins())
    assert.ok(plugins.codex.installed||plugins.codex.system)
    await page.click('#models')
    await page.click('[data-tab=oauth]')
    await page.getByLabel('ChatGPT CLI profile').selectOption('')
    await page.click('#useCodexAccount')
    const account=page.locator('[data-oauth-provider=codex] .linkedProfile').filter({hasText:/[^ ]+@[^ ]+/}).first()
    await account.waitFor({timeout:30000})
    const models=await account.locator('.subscriptionModel').count()
    assert.ok(models>0)
    assert.equal(await account.locator('.modelLimits').count(),models)
    console.log('ChatGPT subscription status and model list',models)
    await page.keyboard.press('Escape')
  }
  await page.click('#browser')
  const panel=page.locator('#browserPanel')
  const click=name=>panel.getByRole('button',{name,exact:true}).click()
  await desktop.waitForEvent('window',{predicate:w=>w.url().endsWith('view.html'),timeout:5000}).catch(()=>{})
  const view=desktop.windows().find(p=>p.url().endsWith('view.html'))
  assert.ok(view)
  assert.equal(await panel.isVisible(),false)
  await view.fill('input',fixture)
  await view.press('input','Enter')
  await view.getByRole('button',{name:'Ask Mygent'}).click()
  await panel.locator('output').filter({hasText:/Background/}).waitFor()
  const call=(action,args={})=>page.evaluate(data=>mygentDesktop.browser(data),{action,...args})
  await page.waitForFunction(async()=>{try{return (await mygentDesktop.browser({action:'status'})).granted}catch{return false}})
  assert.equal((await call('status')).visible,false)
  const snapshot=await call('snapshot')
  const target=snapshot.controls.find(c=>c.label==='Run').id
  await call('click',{target})
  assert.ok((await call('snapshot')).controls.some(c=>c.label==='Done'))
  await click('Show tab')
  console.log('Checking watch window',!!view)
  assert.ok(view)
  await view.waitForFunction(()=>document.querySelector('img')?.naturalWidth>0,null,{timeout:10000})
  await view.click('#add')
  await view.fill('input',fixture)
  await view.press('input','Enter')
  await view.locator('nav button.active').filter({hasText:'Fixture'}).waitFor({timeout:10000})
  await view.locator('nav button').first().click()
  await call('pause')
  await assert.rejects(call('snapshot'),/private/)
  await call('resume')
  assert.equal((await call('status')).visible,false)
  await click('Show tab')
  await view.getByText('×',{exact:true}).click()
  await view.locator('nav button').nth(1).waitFor({state:'detached'})
  await call('stop')
  console.log('Background action, read-only viewer, personal tab, manual mode and stop passed')
}finally{
  server.close()
  if(desktop){
    const cleanup=setTimeout(()=>desktop.process().kill(),15000)
    try{await desktop.close()}finally{clearTimeout(cleanup)}
  }
}
