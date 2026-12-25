import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {generate} from '../apps/web/providers.js'

test('Payment pause frees a worker, preserves the turn and retries only the selected account',async t=>{
  const accounts=['primary','reserve'].map((id,i)=>({
    id,model:id,provider:'openai',key:'private'+i,fallback:!!i
  }))
  const calls=[]
  t.mock.method(globalThis,'fetch',async(_,{body})=>{
    calls.push(JSON.parse(body))
    if(calls.length<3)return Response.json({error:{code:'insufficient_quota'}},{status:429})
    return Response.json({choices:[{message:{content:'done'}}]})
  })
  const signal=new AbortController().signal,recovery=new Map()
  const paused=Promise.withResolvers(),retry=Promise.withResolvers()
  const result=generate({accounts,worker:{number:2},signal,recovery,
    messages:[{role:'user',content:'unchanged'}],
    park:pending=>{paused.resolve();return pending},
    onTopUp:(rows,sig,worker)=>{
      assert.equal(sig,signal)
      assert.equal(worker,2)
      assert.equal(rows.length,2)
      assert.ok(rows.every(a=>!('key' in a)))
      return retry.promise
    }})
  await Promise.race([paused.promise,result])
  assert.equal(calls.length,2)
  assert.equal([...recovery.values()].every(x=>x.until===Infinity),true)
  retry.resolve(1)
  assert.equal((await result).accountId,'reserve')
  assert.deepEqual(calls.map(c=>c.model),['primary','reserve','reserve'])
  assert.deepEqual(calls[1],calls[2])
  assert.equal(recovery.size,1)
})

test('Chat waits for top-up without polling, resumes once or stops on request',
  {skip:!process.env.MYGENT_TEST_URL||!process.env.CHROMIUM_PATH,timeout:35000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(6500)
  const errors=[],calls=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  await page.route('https://paid.invalid/**',async route=>{
    if(route.request().method()!=='POST')return route.fulfill({json:{data:[]}})
    calls.push(route.request().postDataJSON())
    if(calls.length===2)return route.fulfill({json:{choices:[{message:{content:'Recovered.'}}]}})
    return route.fulfill({status:402,json:{error:{code:'insufficient_credits'}}})
  })
  await page.goto(process.env.MYGENT_TEST_URL)
  await page.waitForFunction(()=>!!document.getElementById('composer').onsubmit)
  await page.click('#models')
  await page.click('[data-tab=api]')
  await page.click('#add')
  await page.selectOption('#provider','custom')
  await page.fill('#nickname','Test paid')
  await page.fill('#modelName','sample')
  await page.fill('#base','https://paid.invalid/v1')
  await page.click('#account .primary')
  await page.click('#settings [data-close]')
  await page.selectOption('#mode','chat')
  const retry=page.locator('#topUps button')
  await page.fill('#prompt','continue this request')
  await page.click('#send')
  await retry.waitFor()
  await page.locator('#workboard .jobTabs [data-phase="Waiting for balance"]').waitFor({state:'attached'})
  await page.locator('#workboard .agentState[data-phase="Balance"]').waitFor({state:'attached'})
  assert.match(await retry.textContent(),/Test paid/)
  assert.equal(calls.length,1)
  await retry.click()
  await page.locator('#feed .assistant .content:text("Recovered.")').waitFor()
  assert.equal(calls.length,2)
  assert.deepEqual(calls[0].messages.at(-1),calls[1].messages.at(-1))
  await page.fill('#prompt','stop here')
  await page.click('#send')
  await retry.waitFor()
  await page.click('#send')
  await retry.waitFor({state:'detached'})
  assert.equal(calls.length,3)
  assert.deepEqual(errors,[])
})
