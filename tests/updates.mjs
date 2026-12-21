import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'

const fixture=async(t,desktop=false,init)=>{
  let next=false
  const index=await readFile('apps/web/index.html','utf8')
  const controls=index.match(/<button [^>]*id="updateReminder".*?<\/button>/)[0]+index.match(/<dialog id="releaseDialog"[\s\S]*?<\/dialog>/)[0]
  const html='<!doctype html><html lang="en" '+(desktop?'data-desktop-host':'')+'><body>'+controls+'<button id="checkUpdate"></button><output id="updateStatus"></output><button id="applyUpdate" hidden></button><script type="module">import {initUpdates} from "./updates.js";initUpdates({idle:()=>!window.occupied,save:()=>localStorage.setItem("draft","saved")})</script>'
  const template=await readFile('tools/service-worker.js','utf8')
  const calls=[]
  let updateFetches=0
  const server=createServer(async(req,res)=>{
    const path=req.url.slice(1)
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type',path.endsWith('.js')?'text/javascript':path==='update'?'application/json':'text/html')
    if(path==='update'){
      const chunks=[]
      for await(const chunk of req)chunks.push(chunk)
      const body=JSON.parse(Buffer.concat(chunks).toString())
      calls.push(body)
      res.end(JSON.stringify(body.version?{installed:true}:{available:true,version:'2.0.0',digest:'approved',asset:'test'}))
    }else if(path==='sw.js'){
      res.end(template.replace('__VERSION__',next?'new':'old').replace('/* SHELL */','["index.html","updates.js","ui.js","action-labels.js"]'))
    }else if(next&&path==='ui.js'&&++updateFetches===1){
      res.writeHead(503)
      res.end()
    }else if(path==='ui.js')res.end('export const $=id=>document.getElementById(id)')
    else if(['updates.js','action-labels.js'].includes(path))res.end(await readFile('apps/web/'+path))
    else res.end(html+(next?'new edition':'old edition'))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  if(init)await page.addInitScript(init)
  page.setDefaultTimeout(10000)
  await page.goto('http://127.0.0.1:'+server.address().port+'/')
  return {page,calls,advance(){next=true},fetches:()=>updateFetches}
}

test('browser update waits for approval, preserves drafts and serves refreshed assets offline',async t=>{
  const {page,advance,fetches}=await fixture(t)
  await page.evaluate(async()=>{
    await navigator.serviceWorker.register('./sw.js')
    await navigator.serviceWorker.ready
  })
  await page.waitForFunction(()=>navigator.serviceWorker.controller)
  advance()
  await page.click('#checkUpdate')
  await page.waitForSelector('#applyUpdate')
  assert.equal(fetches(),2)
  assert.match(await page.innerText('body'),/old edition/)
  await page.click('#applyUpdate')
  await page.getByText('new edition').waitFor()
  assert.equal(await page.evaluate(()=>localStorage.getItem('draft')),'saved')
  await page.context().setOffline(true)
  await page.reload()
  assert.match(await page.innerText('body'),/new edition/)
})

test('desktop update request is bound to the reviewed release and digest',async t=>{
  const {page,calls}=await fixture(t,true)
  await page.click('#checkUpdate')
  await page.waitForSelector('#applyUpdate')
  await page.locator('#releaseDialog form button').click()
  assert.deepEqual(calls,[{}])
  await page.click('#applyUpdate')
  await page.getByText(/Restart Mygent/).waitFor()
  assert.deepEqual(calls,[{},{version:'2.0.0',digest:'approved'}])
})

test('Installed desktop shows review, treats notes as text and preserves the reviewed package while busy',async t=>{
  const {page}=await fixture(t,false,()=>{
    window.actions=[]
    window.mygentDesktop={update:async body=>{
      window.actions.push(body)
      return body.version?{downloaded:true,file:'Mygent.msi'}:{
        available:true,version:'2.0.0',asset:'Mygent-windows-x64.msi',digest:'a'.repeat(64),
        notes:'New feature\n<img src=x onerror=alert(1)>',size:2048}
    }}
  })
  await page.click('#updateReminder')
  assert.match(await page.innerText('#releaseFile'),/x64\.msi/)
  assert.match(await page.innerText('#releaseNotes'),/<img/)
  assert.equal(await page.locator('#releaseNotes img').count(),0)
  await page.evaluate(()=>window.occupied=true)
  await page.click('#releaseInstall')
  assert.match(await page.innerText('#releaseProgress'),/active tasks/)
  assert.deepEqual(await page.evaluate(()=>window.actions),[{}])
  await page.evaluate(()=>window.occupied=false)
  await page.click('#releaseInstall')
  await page.locator('#releaseProgress').getByText(/MSI wizard/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.actions),[{},{version:'2.0.0',digest:'a'.repeat(64)}])
  assert.equal(await page.isHidden('#updateReminder'),true)
})

test('Release discovery skips unrelated, prerelease, unsigned and ambiguous packages',async t=>{
  const {page}=await fixture(t)
  const choices=await page.evaluate(async()=>{
    const {selectRelease}=await import('./updates.js')
    const name='Mygent-android-debug.apk'
    const file={name,state:'uploaded',size:100,digest:'sha256:'+'a'.repeat(64)}
    const stable={tag_name:'v1.10.0',assets:[file],draft:false,prerelease:false}
    const other={...stable,tag_name:'v2.0.0'}
    const list=[{...other,assets:[{...file,name:'Mygent-ios-unsigned.ipa'}]},{...other,prerelease:true},
      {...other,draft:true},{...other,assets:[{...file,digest:null}]},{...other,assets:[file,file]},
      {...other,tag_name:'v20.1.0-rc1'},stable,{...stable,tag_name:'v1.9.2'}]
    return [selectRelease(list,'1.9.1',name).version,selectRelease(list,'1.10.0',name).available,
      selectRelease(list,'1.9.1','Mygent-ios-unsigned.ipa').version,selectRelease([],'1.9.1',name).available]
  })
  assert.deepEqual(choices,['1.10.0',false,'2.0.0',false])
})

test('Android startup checks metadata only and passes reviewed tag and hash to the installer',async t=>{
  const {page}=await fixture(t)
  const calls=[]
  page.on('pageerror',e=>calls.push(e.message))
  await page.addInitScript(()=>{
    window.mobile=[]
    window.MygentAndroid={device:raw=>{
      const req=JSON.parse(raw)
      window.mobile.push(req)
      return JSON.stringify(req.op==='updateInfo'?{current:'0.6.0'}:{ok:true})
    }}
  })
  const base=new URL(page.url()).origin
  await page.route('https://appassets.androidplatform.net/**',async route=>{
    const body=await (await fetch(base+new URL(route.request().url()).pathname)).text()
    return route.fulfill({contentType:route.request().url().endsWith('.js')?'text/javascript':'text/html',body})
  })
  await page.route('https://api.github.com/**',route=>{
    calls.push(route.request().url())
    return route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:[{
      tag_name:'v0.7.0',body:'Faster launch',draft:false,prerelease:false,
      assets:[{name:'Mygent-android-debug.apk',state:'uploaded',size:2048,digest:'sha256:'+'b'.repeat(64)}]
    }]})
  })
  await page.goto('https://appassets.androidplatform.net/index.html')
  await page.click('#updateReminder')
  assert.deepEqual(calls,['https://api.github.com/repos/Clawz1N1N/Mygent/releases?per_page=50'])
  assert.deepEqual(await page.evaluate(()=>window.mobile),[{op:'updateInfo'}])
  assert.equal(await page.innerText('#releaseNotes'),'Faster launch')
  await page.click('#releaseInstall')
  assert.deepEqual(await page.evaluate(()=>window.mobile[1]),{op:'update',version:'0.7.0',digest:'b'.repeat(64)})
})
