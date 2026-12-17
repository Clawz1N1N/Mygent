import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'

const fixture=async(t,desktop=false)=>{
  let next=false
  const html='<!doctype html><html lang="en" '+(desktop?'data-desktop-host':'')+'><body><button id="checkUpdate"></button><output id="updateStatus"></output><button id="applyUpdate" hidden></button><script type="module">import {initUpdates} from "./updates.js";initUpdates({idle:()=>true,save:()=>localStorage.setItem("draft","saved")})</script>'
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
  assert.deepEqual(calls,[{}])
  await page.click('#applyUpdate')
  await page.getByText(/Restart Mygent/).waitFor()
  assert.deepEqual(calls,[{},{version:'2.0.0',digest:'approved'}])
})
