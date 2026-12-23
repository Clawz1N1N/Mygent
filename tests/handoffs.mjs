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
    workerPrompt:()=>"Harness policy\n",authorize:()=>true,onExchange:e=>events.push(e),onAssignment:()=>{},onToken:()=>{},
    onWorker:(i,detail,phase)=>progress.push(phase),
    invoke:async args=>{
      calls.push(structuredClone(args.messages))
      return {accountId:args.accounts[0].id,text:[handoff,'Worker report','Verified'][calls.length-1]}
    }})
  assert.equal(calls.length,3)
  assert.match(calls[1][0].content,/^Harness policy\nYou are a Mygent worker/)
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

test('A proposal can open many workers, ordered isolated results and further rounds',async()=>{
  const many=Array.from({length:30},(_,i)=>({...worker,id:String(i)}))
  assert.equal(assistants('compare',lead,many).length,30)
  const tasks=many.map((_,i)=>({to:i%2,task:'job '+i}))
  const exchange=[],statuses=[]
  let rounds=0,calls=0,active=0,peak=0
  const batch=tasks=>'MYGENT_HANDOFF '+JSON.stringify({tasks,resume:true})
  const output=await coordinate({accounts:[lead],peers,messages,signal:new AbortController().signal,
    onAssignment:()=>{},onExchange:e=>exchange.push(e),onWorker:(id,detail,status)=>statuses.push([id,status]),onToken:()=>{},
    authorize:()=>true,authorizeBatch:()=>true,invoke:async args=>{
      if(!args.worker){
        if(rounds===1){
          const reports=JSON.parse(args.messages.at(-1).content.split('\n')[1])
          assert.equal(reports.length,tasks.length)
          assert.equal(reports[8].failed,true)
          assert.equal(reports[0].result,'ok job 0')
          assert.equal(reports.at(-1).result,'ok job 29')
        }
        return {text:rounds++===0?batch(tasks):rounds<6?batch([{to:0,task:'next '+rounds}]):'Done'}
      }
      calls++
      const task=args.messages.at(-1).content
      assert.equal(args.messages.length,2)
      assert.doesNotMatch(JSON.stringify(args.messages),/Private notes|My question/)
      peak=Math.max(peak,++active)
      await new Promise(r=>setTimeout(r,task==='job 0'?10:1))
      active--
      if(task==='job 8')throw Error('synthetic failure')
      return {text:'ok '+task}
    }})
  assert.ok(peak>=2)
  assert.ok(peak<=navigator.hardwareConcurrency+1)
  assert.equal(calls,34)
  assert.ok(statuses.some(([,s])=>s==='Failed'))
  assert.equal(exchange.length,69)
  assert.match(output.text,/Done$/)
})

test('Malformed and declined batches are atomic. Cancellation skips all pending slots.',async()=>{
  const json=tasks=>'MYGENT_HANDOFF '+JSON.stringify({tasks,resume:true})
  const jobs=Array.from({length:3},(_,i)=>({to:0,task:'work '+i}))
  assert.equal(readHandoff(json([...jobs,{to:3,task:'wrong'}]),peers,lead),undefined)
  assert.equal(readHandoff(json(jobs).replace('true','false'),peers,lead),undefined)
  let n=0
  await coordinate({accounts:[lead],peers,messages,signal:new AbortController().signal,onToken:()=>{},
    authorizeBatch:()=>false,onExchange:()=>{},invoke:async()=>{n++;return{text:json(jobs)}}})
  assert.equal(n,1)
  const ctl=new AbortController()
  await assert.rejects(coordinate({accounts:[lead],peers,messages,signal:ctl.signal,onToken:()=>{},
    authorizeBatch:()=>true,onExchange:()=>{},onWorker:()=>{},onAssignment:()=>{},
    invoke:async args=>{
      if(!args.worker)return {text:json(jobs)}
      n++
      ctl.abort()
      return {text:'stopped'}
    }}),{name:'AbortError'})
  assert.equal(n,2)
})

test('Browser approval dispatches a batch to independent workers on the selected model', {skip:!url,timeout:90000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1280,height:850},serviceWorkers:'block'})
  const requests=[],errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  const tasks=Array.from({length:6},(_,i)=>({to:0,task:'focus '+(i+1)}))
  await page.route('https://worker.invalid/**',async route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{data:[]}})
    const {messages}=route.request().postDataJSON()
    requests.push(messages)
    const content=requests.length===1?'MYGENT_HANDOFF '+JSON.stringify({tasks,resume:true}):
      requests.length===tasks.length+2?'Finished all agents':'Reviewed '+messages.at(-1).content
    await route.fulfill({json:{choices:[{message:{content}}]}})
  })
  await page.goto(url)
  await page.waitForFunction(()=>!!document.getElementById('composer').onsubmit)
  await page.click('#models')
  await page.click('[data-tab=api]')
  await page.click('#add')
  await page.selectOption('#provider','custom')
  await page.fill('#nickname','Alpha')
  await page.fill('#modelName','alpha')
  await page.fill('#base','https://worker.invalid/v1')
  await page.click('#account .primary')
  await page.waitForSelector('#account',{state:'hidden'})
  await page.click('#settings [data-close]')
  await page.selectOption('#mode','auto')
  await page.fill('#prompt','Prepare six independent checks')
  await page.click('#send')
  await page.waitForSelector('#agentReview[open]')
  assert.equal(await page.locator('#agentReview li').count(),6)
  assert.equal(requests.length,1)
  await page.click('#agentReview .primary')
  await page.locator('.parallelTurn').filter({hasText:'Finished all agents'}).waitFor()
  const jobs=await page.evaluate(async()=>{
    const {readPlan}=await import('./workboard.js')
    const tasks=Array.from({length:12},(_,i)=>({goal:'goal '+i,order:[1]}))
    return readPlan(JSON.stringify({parallel:true,tasks}),[{id:'a'}]).jobs.length
  })
  assert.equal(jobs,12)
  assert.equal(requests.length,8)
  assert.deepEqual(requests.slice(1,-1).map(x=>x.at(-1).content).sort(),tasks.map(t=>t.task))
  assert.equal(await page.locator('.parallelTurn').count(),13)
  assert.deepEqual(errors,[])
})

test('Context pressure retires only old rounds. Every round keeps the original task and latest evidence.',async()=>{
  const ctl=new AbortController()
  let n=0,retired=0
  await coordinate({accounts:[{...lead,maxInput:1150}],peers,messages,signal:ctl.signal,
    onAssignment:()=>{},onExchange:()=>{},onWorker:()=>{},onToken:()=>{},onCompact:k=>retired+=k,
    authorize:()=>true,invoke:async args=>{
      if(args.worker)return {text:'result '+n}
      assert.deepEqual(args.messages[1],messages[1])
      if(n)assert.match(args.messages.at(-1).content,new RegExp('result '+n))
      return {text:++n<=20?handoff:'Done'}
    }})
  assert.equal(n,21)
  assert.ok(retired>0)
})
