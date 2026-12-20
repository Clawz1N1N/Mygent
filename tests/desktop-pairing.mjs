import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const privateId='p-'+'3'.repeat(32), agyId='a-'+'4'.repeat(32)
for(const [profiles,choice,action,provider='codex'] of [
  [[], '', 'existing','antigravity'],
  [[], '', 'login','antigravity'],
  [[agyId,'Mygent',privateId,'../invalid'], agyId, 'login','antigravity'],
  [['Mygent',privateId,'../untrusted',privateId],privateId,'existing'],
  [[], '', 'existing'],
  [['Mygent','Other'], '', 'login'],
  [['Mygent','Other'], 'Mygent', 'existing'],
  [['Mygent','Other'], 'Mygent', 'login']
])test('Pages companion requires approval and confines '+provider+' '+action+' to '+(choice||'system')+' profile',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const ctx=await browser.newContext({serviceWorkers:'block'})
  const site='https://clawz1n1n.github.io/Mygent/'
  const app='http://127.0.0.1:17347/'
  const agy=provider==='antigravity'
  const calls=[]
  await ctx.route('**/*',async route=>{
    const req=route.request(),url=req.url()
    if(url===site||url===site+'other')return route.fulfill({contentType:'text/html',body:'<button>Pair</button>'})
    const file=new URL(url).pathname.split('/').at(-1)
    if((url.startsWith(site)||url.startsWith(app))&&['subscription-window.html','subscription-window.js','subscription-link.js'].includes(file))
      return route.fulfill({contentType:file.endsWith('.html')?'text/html':'text/javascript',body:await readFile('apps/web/'+file)})
    if(url.startsWith(app+'bridge/')){
      const routeName=url.slice((app+'bridge/').length)
      calls.push(routeName)
      assert.equal(req.method(),'POST')
      assert.equal(req.headers().origin,app.slice(0,-1))
      if(routeName===(agy?'agy-profiles':'profiles'))return route.fulfill({json:{profiles}})
      const operation=routeName.split('/')[0].replace(/^agy-/,'')
      return route.fulfill({json:{result:['status','login','profile-login'].includes(operation)?{login:agy?'antigravity':'chatgpt'}:['models','codex-models'].includes(operation)?{models:['demo']}:'reply'}})
    }
    return route.abort()
  })
  const page=await ctx.newPage()
  page.setDefaultTimeout(12000)
  await page.goto(site+'other')
  assert.equal(await page.evaluate(async()=> (await import('./subscription-link.js')).officialPage()),false)
  await page.goto(site)
  await page.evaluate(async provider=>{
    window.link=await import('./subscription-link.js')
    document.querySelector('button').onclick=()=>{window.done=link.pairDesktop(provider)}
  },provider)
  const win=page.waitForEvent('popup')
  await page.click('button')
  const popup=await win
  await popup.waitForSelector('[data-connect=existing]:visible',{timeout:12000})
  const discovery=agy?['agy-profiles']:['profiles']
  assert.deepEqual(calls,discovery)
  assert.equal(await popup.locator('h1').innerText(),agy?'Connect Google Antigravity':'Connect ChatGPT')
  const select=popup.locator('#profile')
  assert.equal(await select.isVisible(),profiles.includes(agy?agyId:'Mygent'))
  if(profiles.length){
    assert.deepEqual(await select.locator('option').evaluateAll(rows=>rows.map(r=>r.value)),agy?['',agyId]:profiles.includes(privateId)?['','Mygent',privateId]:['','Mygent'])
    await select.selectOption(choice)
  }
  await popup.click('[data-connect='+action+']')
  await page.evaluate(()=>window.done)
  assert.equal(await select.isDisabled(),true)
  const results=await page.evaluate(async provider=>{
    const agy=provider==='antigravity'
    const get=(path,body='{}')=>link.subscriptionFetch('/bridge/'+path,{headers:{},body}).then(r=>r.json())
    const status=await get(agy?'agy-status':'status')
    const models=await get(agy?'agy-models':'codex-models')
    const reply=await get(agy?'agy-chat':'codex',JSON.stringify([{role:'user',content:'hi'}]))
    let refused=0
    for(const forbidden of ['claude-open','profiles','status/Mygent','codex/Other','profile-login/Mygent',agy?'status':'agy-status']){
      try{await get(forbidden)}catch{refused++}
    }
    link.disconnectDesktop(provider)
    return [status.result.login,models.result.models,reply.result,refused,link.canSubscribe(provider)]
  },provider)
  assert.deepEqual(results,[agy?'antigravity':'chatgpt',['demo'],'reply',6,false])
  const suffix=choice?'/'+choice:''
  if(agy){
    assert.deepEqual(calls,['agy-profiles',(action==='login'?'agy-login':'agy-status')+suffix,'agy-status'+suffix,'agy-models'+suffix,'agy-chat'+suffix])
    return
  }
  const login=choice?'profile-login'+suffix:'login'
  assert.deepEqual(calls,['profiles',action==='login'?login:'status'+suffix,'status'+suffix,'codex-models'+suffix,'codex'+suffix])
})

test('Two paired Antigravity sessions stay isolated and never expose a local route to the website',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const ctx=await browser.newContext({serviceWorkers:'block'})
  const site='https://clawz1n1n.github.io/Mygent/',app='http://127.0.0.1:17347/'
  const alias='web-'+'5'.repeat(32)
  const calls=[]
  await ctx.route('**/*',async route=>{
    const url=route.request().url(),file=new URL(url).pathname.split('/').at(-1)
    if(url===site)return route.fulfill({contentType:'text/html',body:'<button>Connect</button>'})
    if(['subscription-window.html','subscription-window.js','subscription-link.js'].includes(file))
      return route.fulfill({contentType:file.endsWith('.html')?'text/html':'text/javascript',body:await readFile('apps/web/'+file)})
    if(url===app+'bridge/agy-profiles')return route.fulfill({json:{profiles:[agyId]}})
    if(url.startsWith(app+'bridge/')){
      calls.push(url.slice((app+'bridge/').length))
      return route.fulfill({json:{result:{login:'antigravity',displayName:url.endsWith(agyId)?'Two':'One'}}})
    }
    return route.abort()
  })
  const page=await ctx.newPage()
  await page.goto(site)
  await page.evaluate(async()=>{
    window.link=await import('./subscription-link.js')
    document.querySelector('button').onclick=()=>{window.done=link.pairDesktop('antigravity',window.alias)}
    window.lookup=async path=>(await (await link.subscriptionFetch('/bridge/agy-status'+path,{headers:{},body:'{}'})).json()).result.displayName
  })
  for(const slot of ['',alias]){
    await page.evaluate(v=>{window.alias=v},slot)
    const win=page.waitForEvent('popup')
    await page.click('button')
    const popup=await win
    await popup.locator('#profile').selectOption(slot?agyId:'')
    await popup.click('[data-connect=existing]')
    await page.evaluate(()=>window.done)
  }
  assert.deepEqual(await page.evaluate(async alias=>[await lookup('/'+alias),await lookup('')],alias),['Two','One'])
  assert.deepEqual(calls,['agy-status','agy-status/'+agyId,'agy-status/'+agyId,'agy-status'])
  assert.deepEqual(await page.evaluate(async alias=>{
    link.disconnectDesktop('antigravity',alias)
    return [link.canSubscribe('antigravity',alias),await lookup('')]
  },alias),[false,'One'])
})
