// Optional, strictly local test with the catalog's SmolLM2-135M Q4_K_M fixture.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createReadStream} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const fixture=process.env.MYGENT_GGUF
test('Installed GGUF chooses allowed stages and recovery with the browser offline',
  {skip:!fixture||fixture==='hub'||!!process.env.MYGENT_LFM3,timeout:120000},async t=>{
  const assets=['/dispatcher-core.js','/dispatcher.js','/ui.js','/engine.js','/agent-queue.js','/engine-runtime.js',
    '/engine.wasm','/engine-compat.wasm','/catalog-data.js']
  const server=createServer(async(req,res)=>{
    if(req.url==='/fixture')return createReadStream(fixture).on('error',()=>res.destroy()).pipe(res)
    if(req.url==='/'){
      res.setHeader('Content-Type','text/html; charset=utf-8')
      return res.end('<canvas></canvas><button id="openDispatcher"></button>')
    }
    if(req.url==='/sw.js'){
      res.setHeader('Content-Type','text/javascript')
      return res.end('oninstall=e=>e.waitUntil(caches.open("dispatch").then(c=>c.addAll('+JSON.stringify(['/',...assets])+')));onfetch=e=>e.respondWith(caches.match(e.request))')
    }
    if(!assets.includes(req.url))return res.writeHead(404).end()
    res.setHeader('Content-Type',req.url.endsWith('.wasm')?'application/wasm':'text/javascript')
    res.end(await readFile('apps/web'+req.url))
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const external=[]
  await page.route(/^https:/,route=>{external.push(route.request().url());return route.abort()})
  await page.goto('http://127.0.0.1:'+server.address().port)
  const id=await page.evaluate(async()=>{
    const {downloadModel}=await import('./engine.js')
    const {starters}=await import('./catalog-data.js')
    const repo=starters[1]
    const original=window.fetch
    window.fetch=(url,options)=>original(url.startsWith('https://huggingface.co/')?'/fixture':url,options)
    try{return await downloadModel(repo,repo.files[0])}
    finally{window.fetch=original}
  })
  await page.evaluate(async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready})
  await page.context().setOffline(true)
  await page.reload()
  const result=await page.evaluate(async model=>{
    const {initDispatcher}=await import('./dispatcher.js')
    const {planRequest}=await import('./dispatcher-core.js')
    const {localGenerate}=await import('./engine.js')
    const route=()=>[{id:1,enabled:true},{id:2,enabled:true,fallback:true}]
    route.profiles=route
    const dispatcher=initDispatcher(route)
    window.dispatchEvent(new CustomEvent('mygent:dispatcher-model',{detail:{model}}))
    const select=document.querySelector('#dispatcherDialog select')
    while(select.disabled)await new Promise(r=>setTimeout(r,20))
    let prediction,error
    const plan=await planRequest('Implement a parser and test it.',route,dispatcher.settings(),undefined,async args=>{
      try{return prediction=await localGenerate(args)}
      catch(e){error=e.message;throw e}
    })
    const action=await dispatcher.recover({category:'rate-limit',canSwitch:true,canWait:true,waitMs:20000})
    return {selected:select.value,prediction,roles:plan?.roles,error,action}
  },id)
  t.diagnostic(JSON.stringify(result))
  assert.equal(result.selected,id)
  assert.match(result.prediction??'',/^\s*[12]\s*$/,result.error)
  assert.equal(result.roles?.length,Number(result.prediction)+1)
  assert.equal(result.roles.at(-1),'Testing')
  assert.ok(['wait','switch','stop'].includes(result.action))
  assert.deepEqual(external,[])
})
