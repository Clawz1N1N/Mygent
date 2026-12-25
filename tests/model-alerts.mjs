import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {serve} from '../tools/subscriptions.mjs'

test('Model toast and local chime follow manual changes, handoffs and per-worker recovery', {
  skip:!process.env.CHROMIUM_PATH,timeout:60000
},async t=>{
  const host=await serve({port:0})
  t.after(()=>host.close())
  const url='http://127.0.0.1:'+host.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:780}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(15000)
  await page.route('**/*',route=>{
    const req=route.request(),uri=new URL(req.url())
    if(uri.origin===url){
      if(uri.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:`
        import {initAccounts} from './accounts.js'
        import {initLanguage} from './lang.js'
        initLanguage()
        const accounts=['alpha','beta','gamma'].map((model,i)=>({
          model,provider:'custom',baseUrl:'https://models.invalid/v1',label:'private@example.org',
          id:'profile'+i,enabled:true,fallback:i===2
        }))
        window.route=initAccounts({accounts,selected:'profile0'},()=>{})
      `})
      return route.continue()
    }
    if(uri.origin!=='https://models.invalid'||req.method()!=='POST')return route.abort()
    if(req.postDataJSON().model==='beta'&&req.postData().includes('busy'))
      return route.fulfill({status:503,body:''})
    return route.fulfill({json:{choices:[{message:{content:'ok'}}]}})
  })
  await page.addInitScript(()=>{
    window.tones=[]
    const start=OscillatorNode.prototype.start
    OscillatorNode.prototype.start=function(...args){
      tones.push(this.frequency.value)
      return start.apply(this,args)
    }
  })
  await page.goto(url)
  await page.waitForFunction(()=>window.route)
  const notices=page.locator('#modelAlerts>div')
  assert.equal(await notices.count(),0)
  await page.click('#prompt')
  await page.selectOption('#model','profile1')
  await notices.first().waitFor()
  assert.match(await notices.first().textContent(),/alpha → #2 beta/)
  assert.equal(await page.evaluate(()=>tones.length),2)
  const box=await notices.first().boundingBox()
  assert.ok(box.y>390&&box.x+box.width<=390&&box.x>=0)
  await page.selectOption('#model','profile1')
  assert.equal(await notices.count(),1)
  await page.evaluate(()=>document.getElementById('modelSound').click())
  assert.equal(await page.evaluate(()=>localStorage.getItem('mygent.modelSound')),'off')
  await page.evaluate(async()=>{
    const {generate}=await import('./providers.js')
    await generate({accounts:window.route(),messages:[{role:'user',content:'busy'}]})
  })
  assert.match(await notices.last().textContent(),/beta → #3 gamma/)
  assert.doesNotMatch(await notices.last().textContent(),/private/)
  await page.evaluate(async()=>{
    const {team}=await import('./workflow.js')
    const messages=[{role:'system',content:'help'},{role:'user',content:'hello'}]
    await team({accounts:window.route.profiles().slice(0,2),messages,onStage:()=>{}})
  })
  assert.match(await notices.last().textContent(),/alpha → #2 beta/)
  await page.evaluate(async()=>{
    const {parallel}=await import('./parallel.js')
    const [a,b,c]=window.route.profiles()
    const messages=[{role:'system',content:'help'},{role:'user',content:'busy'}]
    await parallel({accounts:[a,b],routes:[[a],[b,c]],messages})
  })
  assert.match(await notices.last().textContent(),/switched · #2.*beta → #3 gamma/)
  assert.equal(await page.evaluate(()=>tones.length),2)
  await page.reload()
  await page.waitForFunction(()=>window.route)
  assert.equal(await page.isChecked('#modelSound'),false)
  await page.evaluate(()=>{document.documentElement.lang='uk';window.dispatchEvent(new Event('mygent:language'))})
  await page.selectOption('#model','profile1')
  assert.match(await notices.first().textContent(),/Модель змінено/)
  assert.equal(await page.evaluate(()=>tones.length),0)
  await notices.first().waitFor({state:'detached'})
  await page.evaluate(async()=>{
    document.documentElement.lang='en'
    const {initProviderStrip}=await import('./provider-strip.js')
    const first={id:'first'},second={id:'second'}
    window.selectTestChat=other=>{window.route.chatScope(()=>other?second:first);window.route.refreshChat()}
    window.selectTestChat(false)
    initProviderStrip(window.route)
  })
  await page.click('.providerChip[data-provider=custom]')
  const details=page.locator('#providerDetails')
  await details.getByRole('button',{name:'gamma · Backup priority 0 +',exact:true}).click()
  assert.equal(await page.evaluate(()=>window.route.priority('profile2')),1)
  await page.evaluate(()=>window.selectTestChat(true))
  assert.equal(await page.evaluate(()=>window.route.priority('profile2')),0)
  await page.evaluate(()=>{
    window.selectTestChat(false)
    window.dispatchEvent(new CustomEvent('mygent:cooldown',{detail:{id:'profile2',model:'gamma',kind:'quota',until:Date.now()+60000}}))
  })
  await page.locator('.providerIndicator[data-state=quota]').waitFor()
  assert.equal(await page.evaluate(()=>window.route.priority('profile2')),1)
  assert.deepEqual(errors,[])
})
