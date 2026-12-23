import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import test from 'node:test'
import {refreshBalance,balanceFor,parseBalance} from '../apps/web/balance.js'

test('Billing probes are origin-bound, coalesced and never follow redirects',async t=>{
  const account={id:'one',provider:'deepseek',baseUrl:'https://api.deepseek.com/v1',key:'demo'}
  let count=0
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    count++
    assert.equal(url,'https://api.deepseek.com/user/balance')
    assert.equal(options.redirect,'error')
    assert.equal(options.credentials,'omit')
    return Response.json({balance_infos:[{currency:'USD',total_balance:'0.60'}]})
  })
  assert.equal(await refreshBalance({...account,baseUrl:'https://other.invalid'}),null)
  await Promise.all([refreshBalance(account),refreshBalance(account)])
  assert.equal(balanceFor(account).remaining,.6)
  assert.equal(count,1)
  assert.equal(parseBalance('openrouter',{data:{total_credits:10,total_usage:9}}).remaining,1)
  assert.equal(parseBalance('openrouter',{data:{total_credits:null,total_usage:9}}),null)
})

const url=process.env.MYGENT_TEST_URL
test('Account exclusion filters model picker per chat and survives reload', {skip:!url},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(10000)
  await page.route('https://worker.invalid/**',r=>r.fulfill({json:{data:[]}}))
  await page.goto(url)
  await page.evaluate(async()=>{
    const {storage,transact}=await import('./store.js')
    const db=await storage()
    const accounts=['worker','manager'].map(id=>({id,provider:'custom',model:id,label:id,baseUrl:'https://worker.invalid/v1',enabled:true}))
    await transact(db,s=>s.put({id:'accounts',accounts,selected:'manager'},'accounts'))
    for(const id of ['topic-one','topic-two']){
      const usage=[{accountId:'worker',input:11,output:10,cached:7,elapsed:1000,estimated:[],provider:'custom',model:'worker'}]
      const messages=[{role:'user',content:id},{role:'assistant',content:'test',usage}]
      await transact(db,s=>s.put({id,title:id,messages,updated:Date.now()},id))
    }
  })
  await page.reload()
  const open=title=>page.getByText(title,{exact:true}).first().click()
  await open('topic-one')
  await page.click('#efficient')
  const quick=()=>page.getAttribute('#efficient','aria-checked')
  assert.equal(await quick(),'true')
  await page.click('.providerChip[data-provider=custom]')
  assert.match(await page.innerText('#providerDetails'),/Input 22/)
  await page.click('[data-chat-account=worker]')
  const hasWorker=()=>page.locator('#model option[value=worker]').count()
  assert.equal(await hasWorker(),0)
  await page.keyboard.press('Escape')
  await open('topic-two')
  assert.equal(await quick(),'false')
  assert.equal(await hasWorker(),1)
  await page.reload()
  await open('topic-one')
  assert.equal(await quick(),'true')
  assert.equal(await hasWorker(),0)
  await page.click('.providerChip[data-provider=custom]')
  await page.click('[data-chat-account=worker]')
  assert.equal(await hasWorker(),1)
})
