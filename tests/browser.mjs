import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {observeTab} from '../apps/web/control-core.js'

test('Adaptive browser capture ignores control ID churn, follows new content and stops on revoked grants',async()=>{
  const origin='https://test.invalid',controller=new AbortController(),{signal}=controller
  let captures=0
  async function capture(){
    const id=String(++captures)
    return {origin,granted:true,text:captures<3?'Home':'Welcome',controls:[{id,kind:'click',label:'Open'}]}
  }
  const first=await observeTab(origin,null,signal,capture)
  assert.equal(captures,1)
  const next=await observeTab(origin,first.signature,signal,capture)
  assert.equal(captures,3)
  assert.equal(next.view.controls[0].id,'3')
  assert.deepEqual(next.controls,[{index:1,kind:'click',label:'Open'}])
  for(const override of [{paused:true},{granted:false},{origin:'https://other.invalid'}]){
    await assert.rejects(observeTab(origin,null,signal,async()=>({...next.view,...override})),/Site changed/)
  }
  const pending=observeTab(origin,next.signature,signal,capture)
  setTimeout(()=>controller.abort(),10)
  await assert.rejects(pending,{name:'AbortError'})
  assert.equal(captures,4)
})

const url=process.env.MYGENT_TEST_URL
test('Browser requires site grant, supports sign-in pause and reviews a fresh control before clicking',{skip:!url,timeout:60000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(15000)
  page.on('dialog',d=>d.accept())
  const sent=[]
  await page.route('https://worker.invalid/**',async r=>{
    if(r.request().method()==='GET')return r.fulfill({json:{data:[]}})
    sent.push(r.request().postDataJSON())
    const action=sent.length===2?{action:'done',answer:'Read the manual'}:{action:'click',index:1}
    await r.fulfill({json:{choices:[{message:{content:JSON.stringify(action)}}]}})
  })
  await page.goto(url)
  await page.waitForFunction(()=>!!document.querySelector('#composer').onsubmit)
  await page.click('#models')
  await page.click('[data-tab=api]')
  await page.click('#add')
  await page.selectOption('#provider','custom')
  await page.fill('#nickname','Browser test')
  await page.fill('#modelName','testing')
  await page.fill('#base','https://worker.invalid/v1')
  await page.click('#account .primary')
  await page.waitForSelector('#account',{state:'hidden'})
  await page.click('#settings [data-close]')
  await page.evaluate(()=>{
    window.actions=[]
    let state={open:false}
    addEventListener('message',e=>{
      const d=e.data
      if(d?.source!=='mygent-browser')return
      window.actions.push(d.action)
      if(d.action==='open')state={open:true,granted:false,origin:'https://example.invalid'}
      if(d.action==='pause')state.paused=true
      if(d.action==='resume'){state.paused=false;state.granted=true}
      if(d.action==='click'&&d.target==='control-1')state.clicked=true
      const result=d.action==='snapshot'?{...state,text:state.clicked?'manual':'home',controls:[{id:'control-1',label:'Manual',kind:'click'}]}:state
      window.postMessage({source:'mygent-browser-result',id:d.id,ok:true,result},location.origin)
    })
  })
  await page.click('#browser')
  const panel=page.locator('#browserPanel')
  const click=name=>panel.getByRole('button',{name,exact:true}).click()
  await panel.locator('input').fill('https://example.invalid')
  await click('Open')
  await panel.getByText(/Show the tab and click/).waitFor()
  assert.ok(await panel.getByRole('button',{name:'Run task'}).isDisabled())
  await click('Private sign-in')
  await panel.getByText(/paused/).waitFor()
  assert.ok(await panel.locator('textarea').isHidden())
  await click('Resume')
  await panel.locator('textarea').fill('Look for the manual')
  await click('Run task')
  await panel.locator('pre').waitFor()
  assert.equal(sent.length,1)
  assert.equal(await page.evaluate(()=>window.actions.includes('click')),false)
  await click('Allow once')
  await panel.locator('li').filter({hasText:'Read the manual'}).waitFor()
  assert.equal(sent.length,2)
  assert.equal(await page.evaluate(()=>window.actions.filter(x=>x==='click').length),1)
  assert.match(JSON.stringify(sent[1]),/manual/)
  assert.doesNotMatch(JSON.stringify(sent),/control-1/)
  await click('Run task')
  await panel.locator('pre').waitFor()
  await click('Allow once')
  await panel.locator('li').filter({hasText:'Repeated action stopped'}).waitFor()
  assert.equal(sent.length,4)
  assert.equal(await page.evaluate(()=>window.actions.filter(x=>x==='click').length),2)
  await click('Close tab')
})
