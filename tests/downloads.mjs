import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomBytes} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {mkdir,mkdtemp,copyFile,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {serve} from '../tools/subscriptions.mjs'

// Exercise the production installer with a tiny inert tarball. Only this
// temporary source tree knows the fixture digest. No installer ever runs.
async function fixture(t,respond){
  await mkdir('target',{recursive:true})
  const root=await mkdtemp(resolve('target','download-fixture-'))
  const shell=join(root,'apps','desktop','shell')
  const sdk=join(root,'tools','copilot')
  const packageDir=join(root,'package')
  const previous=process.env.MYGENT_CLAUDE_BIN
  t.after(async()=>{
    if(previous===undefined)delete process.env.MYGENT_CLAUDE_BIN
    else process.env.MYGENT_CLAUDE_BIN=previous
    await rm(root,{recursive:true,force:true,maxRetries:4})
  })
  for(const dir of [shell,sdk,packageDir])await mkdir(dir,{recursive:true})
  const bytes=randomBytes(32768)
  await writeFile(join(packageDir,process.platform==='win32'?'claude.exe':'claude'),bytes)
  await promisify(execFile)('tar',['-czf','tiny.tgz','package'],{cwd:root,windowsHide:true})
  const data=await readFile(join(root,'tiny.tgz'))
  const pkg={version:'fixture',url:'https://registry.npmjs.org/mygent-fixture',sha512:createHash('sha512').update(data).digest('base64')}
  const platform=process.platform+'-'+process.arch
  await writeFile(join(shell,'providers.json'),JSON.stringify({[platform]:{claude:pkg}}))
  await writeFile(join(sdk,'package-lock.json'),'{"packages":{}}')
  await copyFile('apps/desktop/shell/packages.mjs',join(shell,'packages.mjs'))
  const {manager}=await import(pathToFileURL(join(shell,'packages.mjs')))
  const calls=[]
  const server=createServer((req,res)=>{
    calls.push(req.headers)
    respond(req,res,data,calls.length)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const m=manager(root,{request:(url,options)=>{
    assert.equal(url.href,pkg.url)
    assert.equal(options.credentials,'omit')
    assert.equal(options.redirect,'manual')
    return fetch('http://127.0.0.1:'+server.address().port,options)
  }})
  t.after(()=>{
    m.download({id:'claude',action:'cancel'})
    server.close()
    server.closeAllConnections()
  })
  return {m,calls,data,bytes,root}
}

const sent=8192
function partial(res,data){
  res.writeHead(200,{'content-length':data.length,etag:'"v1"'})
  res.write(data.subarray(0,sent))
}
const command=(m,action)=>m.download({id:'claude',action})
async function waitForBytes(m){
  const limit=Date.now()+12000
  while(Date.now()<limit&&m.progress()[0]?.received!==sent)await sleep(20)
  assert.equal(m.progress()[0]?.received,sent)
}
for(const resume of ['range','restart','unsatisfiable range','bad range']){
  test('Plugin download pauses and handles '+resume+' responses',async t=>{
    const {m,calls,data,bytes}=await fixture(t,(_req,res,data,n)=>{
      if(n===1)return partial(res,data)
      if(resume==='restart')return res.end(data)
      if(resume==='unsatisfiable range'){
        if(n===2)res.writeHead(416)
        return res.end(n===2?undefined:data)
      }
      const start=resume==='range'?sent:sent-1
      res.writeHead(206,{'content-range':'bytes '+start+'-'+(data.length-1)+'/'+data.length,etag:'"v1"'})
      res.end(data.subarray(start))
    })
    const done=Promise.all([m.ensure('claude'),m.ensure('claude')])
    await waitForBytes(m)
    assert.equal(command(m,'pause'),true)
    assert.deepEqual(m.progress(),[{id:'claude',phase:'paused',index:1,count:1,total:data.length,received:sent}])
    assert.equal(command(m,'pause'),false)
    assert.equal(calls.length,1)
    assert.equal(command(m,'resume'),true)
    if(resume==='bad range')await assert.rejects(done,/Mismatched package range/)
    else{
      assert.deepEqual(await done,[true,true])
      assert.deepEqual(await readFile(process.env.MYGENT_CLAUDE_BIN),bytes)
      assert.equal(await m.ensure('claude'),true)
    }
    assert.deepEqual(m.progress(),[])
    assert.equal(calls.length,resume==='unsatisfiable range'?3:2)
    if(calls.length===3)assert.equal(calls[2].range,undefined)
    assert.equal(calls[1].range,'bytes='+sent+'-')
    assert.equal(calls[1]['if-range'],'"v1"')
  })
}

test('Only the allowed package registry is contacted, including on redirect',async t=>{
  const {m,calls}=await fixture(t,(_req,res)=>{
    res.writeHead(302,{Location:'https://example.invalid/fixture'})
    res.end()
  })
  await assert.rejects(m.ensure('claude'),/Unknown registry/)
  assert.equal(calls.length,1)
  assert.deepEqual(m.progress(),[])
})

test('A transient HTTP error retries once, oversized content never reaches disk',async t=>{
  const {m,calls,root}=await fixture(t,(_req,res,data,n)=>{
    if(n===1)res.writeHead(503)
    else res.writeHead(200,{'content-length':800000001})
    res.end(data)
  })
  await assert.rejects(m.ensure('claude'),/Invalid package size/)
  assert.equal(calls.length,2)
  assert.deepEqual(await readdir(join(root,'providers')),[])
})

test('Installer rejects corrupt packages before extraction and accepts a clean retry',async t=>{
  const {m,root}=await fixture(t,(_req,res,data,n)=>{
    const copy=Buffer.from(data)
    if(n===1)copy[0]^=0xff
    res.end(copy)
  })
  await assert.rejects(m.ensure('claude'),/Invalid package digest/)
  assert.deepEqual(await readdir(join(root,'providers')),[])
  assert.deepEqual(m.progress(),[])
  assert.equal(await m.ensure('claude'),true)
})

test('Cancelling a paused plugin removes staging data and allows retry',async t=>{
  const {m,root}=await fixture(t,(_req,res,data,n)=>n===1?partial(res,data):res.end(data))
  const result=m.ensure('claude')
  await waitForBytes(m)
  assert.equal(command(m,'pause'),true)
  await sleep(100)
  assert.equal(command(m,'cancel'),true)
  await assert.rejects(result,/Plugin download cancelled/)
  assert.deepEqual(await readdir(join(root,'providers')),[])
  assert.equal(command(m,'resume'),false)
  assert.equal(await m.ensure('claude'),true)
})

test('Real download progress stays usable over modal settings and on a narrow viewport',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const {m,data,calls}=await fixture(t,(_req,res,data)=>partial(res,data))
    const server=await serve({port:0})
    t.after(()=>server.close())
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:740}})
    page.setDefaultTimeout(15000)
    await page.exposeFunction('pluginStatus',()=>m.progress())
    await page.exposeFunction('commandDownload',args=>m.download(args))
    await page.route('**/app.js',r=>r.fulfill({contentType:'text/javascript',body:
      "import {mountDownloads} from './downloads.js';window.mygentDesktop={progress:pluginStatus,download:commandDownload};mountDownloads()"}))
    await page.goto('http://127.0.0.1:'+server.address().port+'/')
    await page.evaluate(()=>document.getElementById('settings').showModal())
    const result=assert.rejects(m.ensure('claude'),/Plugin download cancelled/)
    await waitForBytes(m)
    await page.evaluate(()=>window.dispatchEvent(new Event('mygent:download')))
    const panel=page.locator('#pluginDownloads')
    await panel.getByRole('button',{name:'Pause'}).click()
    await panel.getByText(/Paused/).waitFor()
    assert.deepEqual(await panel.locator('progress').evaluate(p=>[p.value,p.max]),[sent,data.length])
    const bounds=await panel.boundingBox()
    assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=390&&bounds.y+bounds.height<=740)
    await page.evaluate(()=>document.getElementById('settings').close())
    await panel.getByRole('button',{name:'Resume'}).click()
    await panel.getByText(/Downloading/).waitFor()
    assert.equal(calls.length,2)
    await panel.getByRole('button',{name:'Cancel'}).click()
    await result
    await panel.waitFor({state:'detached'})
  })

test('Desktop plugin removal preserves profiles and blocks new CLI calls until explicitly enabled',async t=>{
  const {m,root}=await fixture(t,(_req,res,data)=>res.end(data))
  const profile=join(root,'profiles')
  await mkdir(profile)
  await writeFile(join(profile,'state'),'preserved')
  await m.ensure('claude')
  assert.equal((await m.list()).claude.installed,true)
  await assert.rejects(m.configure({id:'../profiles',action:'remove'}))
  await m.configure({id:'claude',action:'disable'})
  const server=await serve({port:0,providerAllowed:m.allowed,claude:async()=>({test:true})})
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const status=()=>fetch(origin+'/bridge/claude-status',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},body:'{}'})
  assert.equal((await status()).status,403)
  assert.equal((await m.list()).claude.disabled,true)
  await m.configure({id:'claude',action:'enable'})
  assert.equal((await status()).status,200)
  await m.configure({id:'claude',action:'remove'})
  const state=(await m.list()).claude
  assert.equal(state.installed,false)
  assert.equal(state.disabled,true)
  assert.equal((await status()).status,403)
  await assert.rejects(m.ensure('claude'),/Enable/)
  assert.equal(await readFile(join(profile,'state'),'utf8'),'preserved')
})
