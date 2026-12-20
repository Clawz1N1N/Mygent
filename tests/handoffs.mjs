import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {assistants,coordinate,readHandoff} from '../apps/web/handoffs.js'

const lead={id:'a',provider:'codex',model:'alpha',enabled:true}
const worker={id:'b',provider:'antigravity',model:'beta',label:'personal@example.test',enabled:true,
  reasoning:'high',variants:{high:'beta-high',low:'beta-low'}}
const peers=assistants('ask beta-low to help',lead,[lead,worker,{...worker,id:'x',enabled:false}])
const handoff='Initial work\nMYGENT_HANDOFF {"to":1,"task":"Check the result","resume":true}'
const messages=[{role:'system',content:'Private notes'},{role:'user',content:'My question'}]
test('Turn-scoped assignments separate accounts, variant overrides, sleeping leads and worker prompts',async()=>{
  assert.equal(peers.length,1)
  assert.equal(readHandoff(handoff,peers).target.reasoning,'low')
  assert.equal(worker.reasoning,'high')
  assert.equal(readHandoff(handoff.replace('"to":1','"to":0'),peers),undefined)
  const events=[],calls=[],progress=[]
  const result=await coordinate({peers,accounts:[lead],messages,signal:new AbortController().signal,
    authorize:()=>true,onExchange:e=>events.push(e),onAssignment:()=>{},onToken:()=>{},
    onWorker:(i,detail,phase)=>progress.push(phase),
    invoke:async args=>{
      calls.push(structuredClone(args.messages))
      return {accountId:args.accounts[0].id,text:[handoff,'Worker report','Verified'][calls.length-1]}
    }})
  assert.equal(calls.length,3)
  assert.deepEqual(events.map(e=>e.content),['Initial work','Check the result','Worker report','Verified'])
  assert.match(result.text,/Verified$/)
  assert.ok(progress.includes('Waiting'))
  assert.doesNotMatch(JSON.stringify(calls),/personal@example/)
  assert.doesNotMatch(JSON.stringify(calls[1]),/Private notes|My question/)
  assert.match(calls[2].at(-1).content,/Worker report/)
})
test('Independent agents can run on the same model. A refusal never starts a worker',async()=>{
  const same=assistants('start a subagent',lead,[lead])
  assert.equal(same[0].shared,true)
  for(const allow of [true,false]){
    let calls=0
    await coordinate({peers:same,accounts:[lead],messages,signal:new AbortController().signal,
      authorize:()=>allow,onExchange:()=>{},onAssignment:()=>{},onWorker:()=>{},onToken:()=>{},
      invoke:async()=>({accountId:'a',text:++calls===1?handoff.replace('true','false'):'Done'})})
    assert.equal(calls,allow?2:1)
  }
})
const url=process.env.MYGENT_TEST_URL
test('Blank task before selecting a model, per-profile limits, automatic handoff and wake-up in the same chat',{skip:!url,timeout:90000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'})
  const errors=[],requests=[],reviews=[]
  page.setDefaultTimeout(16000)
  page.on('pageerror',error=>errors.push(error.message))
  page.on('dialog',async dialog=>{reviews.push(dialog.message());await dialog.accept()})
  await page.route('https://worker.invalid/**',async route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{data:[]}})
    requests.push(route.request().postDataJSON())
    const content=[handoff,'Worker output','Lead final answer'][requests.length-1]
    await route.fulfill({json:{choices:[{message:{content}}]}})
  })
  await page.goto(url)
  await page.waitForFunction(()=>!!document.getElementById('composer').onsubmit)
  await page.click('#workToggle')
  await page.locator('#workboard').getByText('Customize',{exact:true}).click()
  await page.click('#models')
  await page.click('[data-tab=api]')
  for(const name of ['beta','alpha']){
    await page.click('#add')
    await page.selectOption('#provider','custom')
    await page.fill('#nickname','Profile '+name)
    await page.fill('#modelName',name)
    await page.fill('#base','https://worker.invalid/v1')
    await page.click('#account .primary')
    await page.waitForSelector('#account',{state:'hidden'})
  }
  const limits=page.locator('.apiModel').filter({hasText:'Profile beta'}).locator('.modelLimits')
  await limits.locator('summary').click()
  await limits.getByLabel('Requests').fill('8')
  await limits.getByLabel('Tokens').fill('50000')
  await limits.getByText('Save limits',{exact:true}).click()
  await limits.getByText(/Saved\./).waitFor()
  await page.click('#settings [data-close]')
  await page.selectOption('#mode','auto')
  await page.fill('#prompt','First do your work, then ask beta to check it.')
  await page.click('#send')
  await page.locator('.parallelTurn').filter({hasText:'Lead final answer'}).waitFor()
  assert.deepEqual(requests.map(r=>r.model),['alpha','beta','alpha'])
  assert.ok(reviews.some(m=>m.includes('Check the result')))
  assert.equal(await page.locator('.parallelTurn').count(),4)
  assert.equal(await page.locator('.parallelTurn').evaluateAll(rows=>new Set(rows.map(r=>r.style.getPropertyValue('--speaker'))).size),2)
  await page.reload()
  await page.waitForFunction(()=>!!document.getElementById('composer').onsubmit)
  await page.click('#models')
  await page.click('[data-tab=api]')
  await limits.locator('summary').click()
  await page.waitForFunction(()=>document.querySelector('.modelLimits[open] input')?.value==='8')
  assert.equal(await limits.getByLabel('Tokens').inputValue(),'50000')
  assert.deepEqual(errors,[])
})
