import { chromium } from "playwright-core"
import { execFileSync } from "node:child_process"
import { strict as assert } from "node:assert"
// Use the signed package as the sole asset source. Native dialogs require a device.
const assets=JSON.parse(execFileSync(process.env.PYTHON || "python",["-c",[
"from zipfile import ZipFile",
"import json,base64",
"f=ZipFile('apps/android/build/mygent-debug.apk')",
"print(json.dumps({x[7:]:base64.b64encode(f.read(x)).decode() for x in f.namelist() if x.startswith('assets/')}))"
].join("\n")],{maxBuffer:64*1024**2}))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
try {
 const page=await browser.newPage({viewport:{width:390,height:812},isMobile:true,userAgent:"Chrome Android MygentAndroid/1"})
 page.setDefaultTimeout(4500)
 const issues=[]
 const commands=[]
 await page.exposeFunction("recordCommand",op=>commands.push(op))
 await page.addInitScript(()=>{
   let enabled = false, count = 0
   const changed = () => window.dispatchEvent(new Event('mygent:peer-status'))
   window.notificationStop=()=>{enabled=false;changed()}
   window.MygentAndroid={
     device(raw) {
       const {op,connected}=JSON.parse(raw)
       window.recordCommand(op==='links' ? [op,connected] : op)
       if(op==='updateInfo')return JSON.stringify({current:'0.6.0'})
       if(['enablePeers','disablePeers','links'].includes(op)){
         if(op==='links')count=connected
         else enabled=op==='enablePeers'
         queueMicrotask(changed)
       }
       const peerStatus=!enabled?'off':count?'active':'waiting'
       return JSON.stringify(op==="probe" ? {system:"Android 15",uid:10321,ram:8*2**30,free:6*2**30,
           battery:70,service:"permission required",environment:"Root unverified",active:false,peerStatus,optimized:true} : {})
     }
   }
 })
 page.on('pageerror',e=>issues.push(e.message))
 const origin="https://appassets.androidplatform.net"
 await page.route("**/*",async route=>{
   const url = new URL(route.request().url())
   if(url.href==='https://api.github.com/repos/Clawz1N1N/Mygent/releases?per_page=50'){
     assert.equal(route.request().method(),'GET')
     return route.fulfill({status:200,json:[],headers:{'Access-Control-Allow-Origin':origin}})
   }
   const path=url.pathname.slice(1)
   if(url.origin!==origin||!Object.hasOwn(assets,path)){issues.push(url.href);return route.abort()}
   const type={js:'text/javascript',css:'text/css',wasm:'application/wasm',html:'text/html',json:'application/json',svg:'image/svg+xml',webmanifest:'application/manifest+json'}[path.split('.').at(-1)]
   await route.fulfill({status:200,headers:{'X-Content-Type-Options':'nosniff','Content-Security-Policy':"frame-src 'none'; frame-ancestors 'none'"},contentType:type,body:Buffer.from(assets[path],'base64')})
 })
 await page.goto(origin+"/index.html")
 await page.locator("#file").setInputFiles({name:"тест.txt", mimeType:"text/plain", buffer:Buffer.from("Раз два три")})
 await page.locator('#files button').first().waitFor()
 await page.locator('#prompt').fill("/stats")
 await page.locator('#send').click()
 await page.locator('#feed').getByText(/words 3/).waitFor()
 await page.locator('#expand').click()
 await page.locator('#devices').click()
 await page.locator('#hub').getByText(/Direct connection/).first().waitFor()
 const panel=page.locator('.mobile-device')
 await panel.getByText('Android 15 · Mygent').waitFor()
 await panel.getByRole('button',{name:'Request Shizuku access'}).click()
 await panel.getByRole('button',{name:'Take screenshot'}).click()
 await panel.getByRole('textbox',{name:/Text to share via the system/}).fill('Привіт')
 await panel.getByRole('button',{name:'Share…'}).click()
 assert.deepEqual(commands.filter(x=>x!=='probe'),['updateInfo','service','capture','share'])
 await panel.getByRole('button',{name:'Enable in background'}).click()
 await panel.getByText(/waiting for a live connection/).waitFor()
 await panel.getByRole('button',{name:'Battery settings'}).click()
 await page.clock.install()
 await page.evaluate(async()=>{
   for(const connected of [-1,1.5,9,'2']) window.dispatchEvent(
     new CustomEvent('mygent:presence',{detail:{connected}}))
   const {attachLink}=await import('./live.js')
   const link=attachLink({name:'paired',send:async()=>{}})
   window.endLink=link.close
   const hello={v:1,type:'hello',name:'Peer',tools:[]}
   await link.receive(hello)
   await link.receive(hello)
 })
 await panel.getByText(/Background service active/).waitFor()
 await page.clock.fastForward(91_000)
 await page.evaluate(()=>window.notificationStop())
 await panel.getByRole('button',{name:'Enable in background'}).waitFor()
 await page.clock.fastForward(310_000)
 await panel.getByRole('button',{name:'Enable in background'}).click()
 await panel.getByText(/Background service active/).waitFor()
 await page.evaluate(()=>window.endLink())
 await panel.getByText(/waiting for a live connection/).waitFor()
 await page.clock.fastForward(91_000)
 await panel.getByRole('button',{name:'Turn off'}).click()
 await panel.getByRole('button',{name:'Enable in background'}).waitFor()
 assert.deepEqual(commands.filter(x=>x!=='probe').slice(4),[
   'enablePeers','battery',['links',1],['links',1],['links',1],'enablePeers',['links',0],'disablePeers'])
 // The signed assets must treat remote task descriptions as text, preserve
 // session IDs on cancellation, and route native Stop to a single local task.
 const bridge=await page.evaluate(async()=>{
   const {runAndroidCheck,canRunAndroidCheck}=await import('./mobile.js')
   const {activity,endActivity}=await import('./activity.js')
   const previous=window.MygentAndroid.device
   const calls=[]
   window.MygentAndroid.device=raw=>{
     const payload=JSON.parse(raw)
     if(payload.op==='checkAvailable')return '{"available":true}'
     if(['checkAndroid','cancelCheck'].includes(payload.op)){
       calls.push(payload)
       return '{}'
     }
     return previous(raw)
   }
   try{
     const capable=canRunAndroidCheck()
     const stop=new AbortController()
     const pending=runAndroidCheck({goal:'Verify a test control',signal:stop.signal})
     stop.abort()
     const aborted=await pending.catch(error=>error.name)
     const second=runAndroidCheck({goal:'Check again'})
     for(const call of [calls[0],calls[2]])window.dispatchEvent(new CustomEvent('mygent:android-result',
         {detail:{id:call.id,outcome:call===calls[2]?'pass':'fail'}}))
     const report=await second
     const stopped=[]
     for(const id of ['worker:one','worker:two','observer'])
       activity(id,{title:'Check',status:'Working',stop:id==='observer'?null:()=>stopped.push(id)})
     for(const id of ['worker:two','observer','missing'])window.dispatchEvent(
       new CustomEvent('mygent:activity-stop',{detail:{id}}))
     for(const id of ['worker:one','worker:two','observer'])endActivity(id)
     return {capable,aborted,stopped,passed:report.startsWith('PASS'),
       scoped:calls[0].id===calls[1].id && calls[1].op==='cancelCheck' && calls[2].id!==calls[0].id,
       fields:Object.keys(calls[0]).sort()}
   }finally{window.MygentAndroid.device=previous}
 })
 assert.deepEqual(bridge,{capable:true,aborted:'AbortError',stopped:['worker:two'],passed:true,
   scoped:true,fields:['goal','id','op']})
 assert.equal(await panel.evaluate(box=>box.scrollWidth>box.clientWidth),false)
 // Simulate the one-frame handoff after native consent. It must stay local.
 assert.equal(await page.locator('#controlDialog').count(),0)
 await page.evaluate(()=>{
   const canvas=document.createElement('canvas')
   canvas.width=320;canvas.height=180
   window.dispatchEvent(new CustomEvent('mygent:screen',{detail:{url:canvas.toDataURL('image/jpeg')}}))
 })
 await page.waitForFunction(()=>document.querySelector('#controlDialog canvas')?.width===320)
 await page.keyboard.press('Escape')
 await page.locator('#controlDialog').waitFor({state:'detached'})
 // Test only the JS side of the export interface.
 const report=await page.evaluate(async()=>{
    const {encrypt,decrypt,download}=await import('./backup.js')
    const raw=await encrypt({version:1,chats:[]},"this is a test")
    let sent=false
    window.MygentAndroid.saveText=(filename,text)=>{sent=filename==="mygent.json"&&text===raw}
    download("mygent.json",raw)
    const opened=await decrypt(raw,"this is a test")
    return {sent,version:opened.version,sw:(await navigator.serviceWorker.getRegistrations()).length,overflow:document.documentElement.scrollWidth-innerWidth}
 })
 console.log({report,issues})
 assert.deepEqual(report,{sent:true,version:1,sw:0,overflow:0})
 assert.deepEqual(issues,[])
} finally {await browser.close()}
