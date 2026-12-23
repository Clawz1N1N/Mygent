// MYGENT_SPEECH_FIXTURE holds the seven pinned files and a short English hello.wav.
import {chromium} from 'playwright-core'
import {readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {createServer} from 'node:http'
import {createReadStream} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {manifest,repo,revision} from '../apps/web/speech-model.js'

const fixture=process.env.MYGENT_SPEECH_FIXTURE
test('Offline Whisper fills the draft, cancels microphone capture and removes local files',
  {skip:!fixture,timeout:120000},async t=>{
  const assets=['/speech.js','/speech-worker.js','/speech-model.js','/speech-runtime.js','/speech-capture.js',
    '/speech-runtime.wasm','/speech-onnx.js','/ui.js']
  const html=await readFile('apps/web/index.html','utf8')
  const server=createServer(async(req,res)=>{
    if(req.url==='/'){
      res.setHeader('Content-Type','text/html; charset=utf-8')
      return res.end('<!doctype html>'+html.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)[0]+
        '<canvas></canvas><button id="models">Settings</button><form id="composer"><textarea maxlength="64000" id="prompt"></textarea><button id="mic" type="button"></button></form>'+
        '<dialog id="settings"><button data-page="voice"></button><section id="voiceSettings"></section></dialog>')
    }
    if(req.url==='/sw.js'){
      res.setHeader('Content-Type','text/javascript')
      return res.end('oninstall=e=>e.waitUntil(caches.open("speech").then(c=>c.addAll('+JSON.stringify(['/',...assets])+')));onfetch=e=>e.respondWith(caches.match(e.request))')
    }
    const file=manifest.find(([name])=>req.url==='/fixture/'+name)
    if(file){
      res.setHeader('Access-Control-Allow-Origin','*')
      return createReadStream(join(fixture,file[0])).on('error',()=>res.destroy()).pipe(res)
    }
    if(!assets.includes(req.url))return res.writeHead(404).end()
    res.setHeader('Content-Type',req.url.endsWith('.wasm')?'application/wasm':'text/javascript')
    res.end(await readFile('apps/web'+req.url))
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture='+resolve(fixture,'hello.wav')]})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  page.setDefaultTimeout(30000)
  const external=[],seen=[]
  const base='https://huggingface.co/'+repo+'/resolve/'+revision+'/'
  await page.route('**/*',route=>{
    const request=route.request()
    if(request.url().startsWith('http://127.0.0.1:'))return route.continue()
    if(request.url().startsWith(base)&&request.method()==='GET'){
      const file=request.url().slice(base.length)
      seen.push(file)
      return route.fulfill({status:302,headers:{'access-control-allow-origin':'*',location:page.url()+'fixture/'+file}})
    }
    external.push(request.url())
    return route.abort()
  })
  const mount=()=>page.evaluate(async()=>{
    document.getElementById('models').onclick=()=>document.getElementById('settings').showModal()
    window.sent=false
    document.getElementById('composer').onsubmit=e=>{e.preventDefault();window.sent=true}
    const {initSpeech}=await import('./speech.js')
    initSpeech()
  })
  await page.goto('http://127.0.0.1:'+server.address().port)
  await mount()
  assert.equal(await page.evaluate(async()=>{
    const {prepareSpeech}=await import('./speech.js')
    const zero=new Float32Array(2048),quiet=zero.slice()
    quiet[100]=0.001
    if(prepareSpeech([zero,quiet])[100]<=0.1)return false
    try{prepareSpeech([zero]);return false}catch{return true}
  }),true)
  await page.click('#mic')
  await page.getByText('Not installed',{exact:true}).waitFor()
  assert.equal(seen.length,0)
  await page.getByText('Download model',{exact:true}).click()
  await page.getByText(/available offline/).waitFor()
  assert.deepEqual(seen,manifest.map(([name])=>name))
  await page.evaluate(async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready})
  await page.context().setOffline(true)
  await page.reload()
  await mount()
  await page.click('#models')
  await page.getByText(/available offline/).waitFor()
  await page.getByLabel('Spoken language').selectOption('en')
  await page.locator('#voiceSettings input[type=file]').setInputFiles(join(fixture,'hello.wav'))
  await page.waitForFunction(()=>document.querySelector('#prompt').value||document.querySelector('.speechStatus button').textContent==='Dismiss')
  const text=await page.inputValue('#prompt')
  assert.match(text,/hello/i,await page.innerText('.speechStatus'))
  assert.equal(await page.evaluate(()=>window.sent),false)
  await page.fill('#prompt','')
  await page.click('#mic')
  await page.waitForFunction(()=>document.querySelector('.speechStatus meter').value>0)
  // Cover a full loop even if the fake microphone starts mid-sentence.
  await page.waitForTimeout(6400)
  await page.click('#mic')
  await page.waitForFunction(()=>document.querySelector('#prompt').value||document.querySelector('.speechStatus button').textContent==='Dismiss')
  assert.match(await page.inputValue('#prompt'),/hello/i,await page.innerText('.speechStatus'))
  const rune=await page.evaluate(async()=>{
    const {runeVoice,endRuneVoice}=await import('./speech.js')
    const model=await runeVoice('status')
    const recording=runeVoice('record')
    setTimeout(()=>endRuneVoice(),6500)
    return {model,text:await recording}
  })
  assert.equal(rune.model,repo)
  assert.match(rune.text,/hello/i)
  await page.fill('#prompt',text)
  await page.click('#mic')
  await page.locator('#mic[data-recording="true"]').waitFor()
  await page.locator('.speechStatus button').click()
  await page.locator('#mic[data-recording="false"]').waitFor()
  assert.equal(await page.inputValue('#prompt'),text)
  await page.click('#models')
  page.once('dialog',d=>d.accept())
  await page.getByText('Remove voice model',{exact:true}).click()
  await page.getByText('Voice model removed.').waitFor()
  assert.equal(await page.evaluate(async()=>(await import('./speech-model.js')).installed()),false)
  assert.equal(await page.evaluate(async()=>(await import('./speech.js')).runeVoice('status')),'')
  assert.equal(seen.length,manifest.length)
  assert.deepEqual(external,[])
  t.diagnostic(text)
})
