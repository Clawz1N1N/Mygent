// Run with node tools/browser-extension-test.mjs after installing full Chromium.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {mkdtemp, readFile, writeFile, cp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {once} from 'node:events'

const dir = await mkdtemp(join(tmpdir(), 'mygent-extension-'))
const server = createServer((req, res) => {
  res.writeHead(200, {'Content-Type':'text/html'})
  res.end('<title>Local fixture</title><p>Published excerpt</p><p hidden>Hidden excerpt</p>' +
    '<input type="search" placeholder="Search"><button onclick="this.textContent=\'Done\'">Run</button>' +
    '<a href="/next">Next</a><a href="https://example.org/">Elsewhere</a>' +
    '<a href="/file" download>File</a><textarea placeholder="Notes">Draft excerpt</textarea>' +
    '<input type="password" hidden><div style="height:2400px"></div>')
})
let context
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const fixture = 'http://127.0.0.1:' + server.address().port + '/'
  const ext = join(dir, 'extension')
  await cp(new URL('./browser-extension/', import.meta.url), ext, {recursive:true})
  const file = join(ext, 'manifest.json')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  assert.deepEqual(manifest.permissions, ['activeTab','scripting','storage'])
  assert.equal(manifest.host_permissions, undefined)
  assert.deepEqual(manifest.content_scripts[0].matches,['https://clawz1n1n.github.io/Mygent/*'])
  assert.equal(manifest.action.default_popup,'popup.html')
  assert.deepEqual(manifest.background.scripts,['page.js','worker.js'])
  // A disposable, isolated test profile needs captureVisibleTab permission because Playwright cannot click the real extension icon. The shipped manifest keeps activeTab only. We
  // still exercise the production toolbar handler and the worker's grant check.
  manifest.host_permissions = ['<all_urls>']
  await writeFile(file, JSON.stringify(manifest))
  context = await chromium.launchPersistentContext(join(dir, 'profile'), {
    headless:true, channel:'chromium', executablePath:process.env.MYGENT_FULL_CHROMIUM,
    args:['--disable-extensions-except=' + ext, '--load-extension=' + ext]
  })
  context.setDefaultTimeout(8000)
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker')
  const page = context.pages()[0]
  const url = 'https://clawz1n1n.github.io/Mygent/'
  await page.route(url, route => route.fulfill({contentType:'text/html', body:`<title>Test</title><strong id="title">Chat A</strong>
    <button id="browser" onclick="this.textContent='Visible'">Browser</button>
    <form id="composer" onsubmit="event.preventDefault();document.querySelector('#prompt').readOnly=!document.querySelector('#prompt').readOnly">
      <textarea id="prompt"></textarea><button id="send">Send</button></form>`}))
  await page.goto(url)
  const call = (action, params={}) => page.evaluate(({action, params}) => new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const timeout = setTimeout(() => reject(Error(action + ' did not respond')), 4000)
    function listener(e) {
      if (e.source !== window || e.data?.id !== id || e.data?.source !== 'mygent-browser-result') return
      removeEventListener('message', listener)
      clearTimeout(timeout)
      resolve(e.data)
    }
    addEventListener('message', listener)
    window.postMessage({source:'mygent-browser', action, id, ...params}, location.origin)
  }), {action, params})
  const ok = async (action, params) => {
    const result = await call(action, params)
    assert.equal(result.ok, true, action + ' failed. ' + result.error)
    return result.result
  }
  assert.equal((await ok('ping')).version, 1)
  const toolbar = async () => {
    const popup = await context.newPage()
    await popup.goto(new URL('popup.html', worker.url()).href)
    await popup.locator('#agent').waitFor()
    return popup
  }
  const invoke = async (id, text) => {
    const popup = await toolbar()
    if (text) await popup.fill('#message', text)
    const closed = popup.waitForEvent('close')
    await popup.click('#'+id).catch(e => { if(!popup.isClosed()) throw e })
    await closed
  }
  await invoke('draft','Remember this')
  assert.equal(await page.inputValue('#prompt'),'Remember this')
  const draft = await toolbar()
  assert.ok(await draft.locator('#send').isHidden())
  await draft.close()
  await page.fill('#prompt','')
  await invoke('send','Test task')
  assert.ok(await page.locator('#prompt').evaluate(el => el.readOnly))
  await invoke('stop')
  assert.ok(await page.locator('#prompt').evaluate(el => !el.readOnly))
  await invoke('browser')
  assert.equal(await page.textContent('#browser'),'Visible')
  assert.equal((await call('toggle')).ok,false)
  assert.equal((await call('open',{url:'http://127.0.0.1:17347/'})).ok,false)
  assert.equal((await call('open', {url:'file:///'})).ok, false)
  const created = context.waitForEvent('page')
  assert.equal((await ok('open', {url:fixture})).visible, false)
  const target = await created
  await target.waitForURL(fixture)
  assert.match((await call('snapshot')).error, /toolbar/)
  const grant = () => worker.evaluate(async fixture => {
    const tab = (await chrome.tabs.query({})).find(t => t.url === fixture)
    return grantTarget(tab)
  }, fixture)
  assert.equal((await ok('show')).visible, true)
  await grant()
  const visual=(op,data)=>page.evaluate(({op,data})=>new Promise((resolve,reject)=>{
    const mygentTab=crypto.randomUUID()
    const timer=setTimeout(()=>reject(Error('visual timeout')),7000)
    function handler(e){
      if(e.source!==window||e.data?.mygentReply!==mygentTab)return
      clearTimeout(timer);removeEventListener('message',handler);resolve(e.data)
    }
    addEventListener('message',handler)
    window.postMessage({mygentTab,op,data},location.origin)
  }),{op,data})
  assert.ok((await visual('start',{consent:true})).error)
  await grant()
  await worker.evaluate(async fixture=>{
    const tab=(await chrome.tabs.query({})).find(t=>t.url===fixture)
    await grantTarget(tab,null,true)
  },fixture)
  await ok('hide')
  const start=await visual('start',{consent:true})
  assert.ok(start.result,start.error)
  const {session,targets}=start.result
  const capture=await visual('frame',{session,target:targets[0].id})
  assert.ok(capture.result,capture.error)
  assert.match(capture.result.url,/^data:image\/jpeg;base64,/)
  const point=await target.locator('input[type=search]').evaluate(el=>{
    const r=el.getBoundingClientRect()
    return {type:'click',x:Math.round((r.left+10)*devicePixelRatio),y:Math.round((r.top+5)*devicePixelRatio)}
  })
  const batch={session,frame:capture.result.id,actions:[point,{type:'text',text:'Screen test'}]}
  const acted=await visual('act',batch)
  assert.ok(acted.result,acted.error)
  assert.equal(await target.locator('input[type=search]').inputValue(),'Screen test')
  assert.ok((await visual('act',batch)).error)
  assert.equal((await ok('status')).visible,false)
  await target.locator('input[type=password]').evaluate(el=>el.hidden=false)
  assert.match((await visual('frame',{session,target:targets[0].id})).error,/manual/)
  await target.locator('input[type=password]').evaluate(el=>el.hidden=true)
  assert.equal((await ok('status')).visible,false)
  await visual('stop',{session})
  assert.ok((await visual('frame',{session,target:targets[0].id})).error)

  assert.equal((await ok('hide')).visible, false)
  const first = await ok('snapshot')
  assert.match(first.text, /Published excerpt/)
  assert.doesNotMatch(first.text, /Hidden|Draft/)
  const find = (s, label) => s.controls.find(c => c.label === label)
  assert.equal(find(first, 'Next').link, true)
  assert.equal(find(first, 'File'), undefined)
  assert.equal(find(first, 'Elsewhere').link, undefined)
  await ok('type', {target:find(first, 'Search').id, text:'App review'})
  assert.equal(await target.locator('input[type=search]').inputValue(), 'App review')
  assert.equal((await call('click', {target:find(first, 'Run').id})).ok, false)
  const second = await ok('snapshot')
  assert.doesNotMatch(JSON.stringify(second), /App review/)
  await ok('click', {target:find(second, 'Run').id})
  await target.getByText('Done').waitFor()
  const anchor = find(await ok('snapshot'), 'Next')
  await target.locator('a').first().evaluate(a => a.href = '/changed')
  assert.equal((await call('click', {target:anchor.id})).ok, false)
  assert.match((await call('scroll',{direction:'down'})).error,/fresh snapshot/)
  await ok('snapshot')
  await ok('scroll', {direction:'down'})
  assert.ok(await target.evaluate(() => scrollY > 0))
  await target.locator('input[type=password]').evaluate(el => el.hidden = false)
  assert.match((await call('snapshot')).error, /manual/)
  assert.equal((await ok('pause')).paused, true)
  assert.equal((await call('back')).ok, false)
  assert.equal((await call('snapshot')).ok, false)
  await target.locator('input[type=password]').evaluate(el => el.hidden = true)
  await ok('resume')
  await ok('navigate', {url:fixture + 'other'})
  await target.waitForURL(fixture + 'other')
  await ok('back')
  await target.waitForURL(fixture)
  await grant()
  assert.equal((await ok('status')).granted, false)
  assert.equal((await ok('stop')).open, false)
  assert.equal((await ok('status')).open, false)
  // Exercise the actual Rune transport and the extension in the same browser.
  await page.route(url+'rune.html', route=>route.fulfill({contentType:'text/html',body:'<canvas></canvas>'}))
  await page.route(/^https:\/\/clawz1n1n\.github\.io\/Mygent\/[a-z0-9-]+\.js$/, async route=>{
    const file=new URL(route.request().url()).pathname.split('/').pop()
    await route.fulfill({contentType:'text/javascript',body:await readFile(new URL('../apps/web/'+file,import.meta.url))})
  })
  await page.goto(url+'rune.html')
  // Exercise the real content script + Rune binding. Rust state transitions
  // are tested separately in the headless Rune runtime, without building WASM.
  const source=await readFile('apps/rune/src/toolbar.rs','utf8')
  const binding=source.match(/inline_js\s*=\s*r#"([\s\S]*?)"#/)[1]
  await page.evaluate(async code=>{
    const {watchToolbar,toolbarCurrent,toolbarResult}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
    window.calls=[]
    let ticket,busy=false
    watchToolbar((id,raw)=>{
      if(!toolbarCurrent(id))throw Error('expired')
      const req=JSON.parse(raw)
      if(req.op==='state'){
        ticket=id
        toolbarResult(id,JSON.stringify({ticket,ready:true,busy,model:'Fixture',title:'Chat'}))
      }else if(ticket===req.ticket){
        calls.push([req.op,req.text])
        busy=req.op==='send'
        toolbarResult(id,'{"ok":true}')
      }
    })
  },binding)
  await invoke('draft','First')
  await invoke('send','Second')
  await invoke('stop')
  await invoke('browser')
  assert.deepEqual(await page.evaluate(()=>calls.map(([op,text])=>[op,text||''])),
    [['draft','First'],['send','Second'],['stop',''],['browser','']])
  const rune=cmd=>page.evaluate(async ([cmd,origin])=>(await import('./browser.js')).runeTab(cmd,origin),[cmd,new URL(fixture).origin])
  const pending=context.waitForEvent('page')
  await rune({action:'open',url:fixture})
  const dedicated=await pending
  await dedicated.waitForURL(fixture)
  await assert.rejects(rune({action:'snapshot'}),/access changed/)
  await grant()
  const runButton=find(await rune({action:'snapshot'}),'Run')
  await rune({action:'click',target:runButton.id})
  await dedicated.getByText('Done').waitFor()
  await assert.rejects(rune({action:'click',target:runButton.id}),/fresh snapshot/)
  await grant()
  await assert.rejects(rune({action:'snapshot'}),/access changed/)
  await rune({action:'stop'})
  console.log('Chromium MV3 dedicated browser, screen frames, reviewed actions, replay rejection, privacy and revocation passed.')
} finally {
  await context?.close()
  server.close()
  await rm(dir, {recursive:true, force:true, maxRetries:3})
}
