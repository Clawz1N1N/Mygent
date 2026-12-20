import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {chromium} from 'playwright-core'

test('User sees the exact role recipients before sending and can cancel without a generation request',
  {skip:!process.env.CHROMIUM_PATH,timeout:30000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultNavigationTimeout(18000)
  page.setDefaultTimeout(6000)
  const unexpected=[]
  // Fulfill only static resources from the workspace. No real endpoint is contacted.
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.href==='http://127.0.0.1/bridge/status'&&route.request().method()==='POST'&&route.request().postData()==='{}')
      return route.fulfill({json:{result:{login:'chatgpt',ordinaryUsageAllowed:true}}})
    if(url.origin!=='http://127.0.0.1'||route.request().method()!=='GET'||
      !/^\/[\w.-]+\.(js|css|html|wasm|svg|json|webmanifest)$/.test(url.pathname)){
      unexpected.push(url.pathname)
      return route.abort()
    }
    const path='apps/web'+url.pathname
    return route.fulfill(existsSync(path)?{path}:{status:404})
  })
  await page.goto('http://127.0.0.1/index.html')
  await page.waitForFunction(()=>!!document.querySelector('#composer').onsubmit)
  await page.click('#models')
  await page.click('[data-page=general]')
  const languages=page.locator('#language')
  assert.ok(await languages.locator('option').count()>=29)
  await languages.selectOption('uk')
  assert.equal(await page.textContent('#settingsTitle'),'Налаштування')
  assert.match(await page.getAttribute('#prompt','placeholder'),/Запитайте/)
  await languages.selectOption('ar')
  assert.equal(await page.getAttribute('html','dir'),'rtl')
  await languages.selectOption('ur')
  assert.equal(await page.getAttribute('html','dir'),'rtl')
  for(const code of ['mr','pa','te','ta','jv','wuu','yue']){
    await languages.selectOption(code)
    assert.equal(await page.getAttribute('html','dir'),'ltr')
    assert.notEqual(await page.textContent('#settingsTitle'),'Settings')
  }
  await languages.selectOption('en')
  assert.equal(await page.getAttribute('html','dir'),'ltr')
  await page.click('[data-page=models]')
  await page.click('[data-tab=api]')
  for(const provider of ['deepseek','codex']){
    await page.click('#add')
    await page.selectOption('#provider',provider)
    if(provider==='deepseek')await page.fill('#modelName','deepseek-chat')
    await page.click('#account .primary')
  }
  await page.click('#settings [data-close]')
  const goal='Нехай API DeepSeek розбирає файли, а ChatGPT аналізує, доробляє, тестує'
  await page.fill('#prompt',goal)
  const consent=page.waitForEvent('dialog')
  const submit=page.click('#send')
  const dialog=await consent
  const plan=dialog.message()
  await dialog.dismiss()
  await submit
  assert.match(plan,/File review → DeepSeek.*api\.deepseek\.com/)
  assert.match(plan,/Analysis and refinement → ChatGPT/)
  assert.match(plan,/Testing → ChatGPT/)
  assert.equal(await page.inputValue('#prompt'),goal)
  assert.equal(await page.locator('#feed article').count(),0)
  await page.setViewportSize({width:360,height:760})
  await page.click('#expand')
  await page.click('#models')
  await page.click('[data-tab=local]')
  await page.click('#openDispatcher')
  const panel=page.locator('#dispatcherDialog')
  assert.equal(await panel.isVisible(),true)
  assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
  assert.deepEqual(unexpected,[])
})
