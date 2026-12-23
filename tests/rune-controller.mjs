import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import {chromium} from 'playwright-core'

const root = 'https://clawz1n1n.github.io/Mygent/'
const source = file => readFile(new URL('../tools/browser-extension/' + file, import.meta.url), 'utf8')
const [worker, bridge] = await Promise.all(['worker.js','connect.js'].map(source))

test('Rune controller delivers real window messages only while on the trusted path',async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route(root+'**',r=>r.fulfill({contentType:'text/html',body:'<canvas></canvas>'}))
  await page.goto(root+'rune.html?lang=uk')
  await page.evaluate(()=>{
    window.browser={runtime:{
      onMessage:{addListener(){}},
      sendMessage:async request=>({ok:true,result:request.action})
    }}
  })
  await page.addScriptTag({content:bridge})
  const ping=()=>page.evaluate(()=>new Promise(resolve=>{
    const timer=setTimeout(()=>resolve(null),300)
    function receive({data}) {
      if(data.source!=='mygent-browser-result'||data.id!=='probe')return
      clearTimeout(timer)
      removeEventListener('message',receive)
      resolve(data.result)
    }
    addEventListener('message',receive)
    postMessage({source:'mygent-browser',id:'probe',action:'ping'},location.origin)
  }))
  assert.equal(await ping(),'ping')
  await page.evaluate(()=>history.replaceState(null,'','other.html'))
  assert.equal(await ping(),null)
})

// Exercise both production scripts with an in-memory browser transport.
function controller(address, embedded=false) {
  const location = new URL(address)
  const runtime = {id:'mygent', getURL:name=>'chrome-extension://mygent/'+name}
  const sessions = {}
  let receive, target, grants=0, scripts=0
  const sender = {id:runtime.id, frameId:0, documentId:'doc', tab:{id:4, windowId:1}}
  const ignore = {addListener(){}}
  const env = {URL, crypto, mygentPage(){}, browser:{
    runtime:{...runtime, onMessage:{addListener(fn){ receive=fn }}},
    tabs:{
      onUpdated:ignore, onRemoved:ignore,
      create:async props=>target={id:5,...props}, get:async()=>target,
      sendMessage:async()=>{}, update:async()=>target, query:async()=>[target]
    },
    windows:{update:async()=>{}},
    action:{setBadgeText:async()=>grants++, setTitle:async()=>{}},
    storage:{session:{
      get:async()=>structuredClone(sessions),
      set:async data=>Object.assign(sessions,structuredClone(data))
    }},
    scripting:{executeScript:async({args})=>{
      scripts++
      return [{result:{title:'Fixture', controls:[{id:args[1]+'-1'}]}}]
    }}
  }}
  runInNewContext(worker,env)
  const listeners = []
  let result
  const window = {postMessage(reply){result=reply}}
  if(!embedded) window.top=window
  const dispatch = (message,from={...sender,url:location.href})=>new Promise(resolve=>{
    if(!receive(message,from,resolve))resolve(undefined)
  })
  runInNewContext(bridge,{
    crypto,location,window,
    browser:{runtime:{...runtime,onMessage:ignore,sendMessage:dispatch}},
    addEventListener(_,fn){listeners.push(fn)}
  })
  return {
    dispatch, sender, location, get target(){return target}, counts:()=>[grants,scripts],
    popup:message=>dispatch({...message,tab:5},{id:runtime.id,url:runtime.getURL('popup.html')}),
    async call(action,params={}){
      result=undefined
      const data={source:'mygent-browser',id:'probe',action,...params}
      for(const listener of listeners)await listener({source:window,origin:location.origin,data})
      return result
    }
  }
}

test('Rune controller accepts only trusted top-level entries at both boundaries',async()=>{
  for (const path of ['','index.html','rune.html?lang=uk#chat']) {
    const app=controller(root+path)
    assert.equal((await app.call('ping')).result.version,1)
    app.location.pathname='/Mygent/not-rune.html'
    assert.equal(await app.call('ping'),undefined)
  }
  assert.equal(await controller(root+'rune.html',true).call('ping'),undefined)
  for(const url of [root+'rune.html/',root+'other/rune.html',root+'rune.html.bak','https://example.org/Mygent/rune.html']){
    const app=controller(url)
    assert.equal(await app.call('ping'),undefined)
    assert.equal(await app.dispatch({action:'ping'}),undefined)
  }
})

test('Rune dedicated tab requires fresh grant, snapshot and controller document',async()=>{
  const app=controller(root+'rune.html')
  const url='https://example.org/'
  assert.equal((await app.call('open',{url})).result.granted,false)
  assert.equal((await app.call('toggle')).ok,false)
  assert.equal((await app.call('snapshot')).ok,false)
  assert.deepEqual(app.counts(),[0,0])
  const expected=await app.popup({op:'check'})
  assert.equal((await app.popup({op:'toggle',expected})).granted,true)
  const target=(await app.call('snapshot')).result.controls[0].id
  await app.call('pause')
  assert.equal((await app.call('snapshot')).ok,false)
  await app.call('resume')
  assert.equal((await app.call('click',{target})).ok,false)
  const fresh=(await app.call('snapshot')).result.controls[0].id
  assert.equal((await app.call('click',{target:fresh})).ok,true)
  assert.equal((await app.call('click',{target:fresh})).ok,false)
  app.target.url='https://other.invalid/'
  assert.equal((await app.call('snapshot')).ok,false)
  assert.ok((await app.popup({op:'toggle',expected})).error)
  assert.deepEqual(app.counts(),[2,3]) // grant badge followed by stale-popup warning
  app.sender.documentId='new-doc'
  assert.equal((await app.call('status')).result.open,false)
})
