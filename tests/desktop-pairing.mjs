import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

test('Pages companion requires approval, permits Codex only and stops when disconnected',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const ctx=await browser.newContext({serviceWorkers:'block'})
  const site='https://clawz1n1n.github.io/Mygent/'
  const app='http://127.0.0.1:17347/'
  const calls=[]
  await ctx.route('**/*',async route=>{
    const req=route.request(),url=req.url()
    if(url===site||url===site+'other')return route.fulfill({contentType:'text/html',body:'<button>Pair</button>'})
    const file=new URL(url).pathname.split('/').at(-1)
    if((url.startsWith(site)||url.startsWith(app))&&['subscription-window.html','subscription-window.js','subscription-link.js'].includes(file))
      return route.fulfill({contentType:file.endsWith('.html')?'text/html':'text/javascript',body:await readFile('apps/web/'+file)})
    if(url.startsWith(app+'bridge/')){
      calls.push(file)
      assert.equal(req.method(),'POST')
      assert.equal(req.headers().origin,app.slice(0,-1))
      return route.fulfill({json:{result:file==='status'?{login:'chatgpt'}:file==='codex-models'?{models:['demo']}:'reply'}})
    }
    return route.abort()
  })
  const page=await ctx.newPage()
  page.setDefaultTimeout(12000)
  await page.goto(site+'other')
  assert.equal(await page.evaluate(async()=> (await import('./subscription-link.js')).officialPage()),false)
  await page.goto(site)
  await page.evaluate(async()=>{
    window.link=await import('./subscription-link.js')
    document.querySelector('button').onclick=()=>{window.done=link.pairDesktop()}
  })
  const win=page.waitForEvent('popup')
  await page.click('button')
  const popup=await win
  await popup.waitForSelector('[data-connect=existing]:visible',{timeout:12000})
  assert.deepEqual(calls,[])
  await popup.click('[data-connect=existing]')
  await page.evaluate(()=>window.done)
  const results=await page.evaluate(async()=>{
    const get=(path,body='{}')=>link.subscriptionFetch('/bridge/'+path,{headers:{},body}).then(r=>r.json())
    const models=await get('codex-models')
    const reply=await get('codex',JSON.stringify([{role:'user',content:'hi'}]))
    let refused=false
    try{await get('claude-open')}catch{refused=true}
    link.disconnectDesktop()
    return [models.result.models,reply.result,refused,link.canSubscribe('codex')]
  })
  assert.deepEqual(results,[['demo'],'reply',true,false])
  assert.deepEqual(calls,['status','codex-models','codex'])
})
