import test from 'node:test'
import assert from 'node:assert/strict'
import { downloadNativeModel, supportsNativeModels, runAndroidCheck } from '../apps/web/mobile.js'
import { fileURL } from '../apps/web/engine.js'

const file = {path:'models/Q4_K+S.gguf', sha256:'a'.repeat(64), bytes:4_000_000_000}
const url = fileURL({id:'owner/Repo-1.0', sha:'a'.repeat(40)}, file)

function host(t, address, extras) {
  const local = Object.assign(new EventTarget(), {location:new URL(address)}, extras)
  local.top = local
  globalThis.window = local
  t.after(() => { delete globalThis.window })
  return local
}

test('Android assertions report operator-chosen states only and cancel by matching ID', async t=>{
  globalThis.document={hidden:false}
  t.after(()=>{delete globalThis.document})
  const requests=[]
  const app=host(t,'https://appassets.androidplatform.net/index.html',{
    MygentAndroid:{device(raw){
      const payload=JSON.parse(raw)
      requests.push(payload)
      return payload.op==='checkAvailable'?'{"available":true}':'{}'
    }}
  })
  for(const state of ['disabled','checked','unchecked','selected']){
    const pending=runAndroidCheck({goal:'Look for expected state'})
    const id=requests.at(-1).id
    assert.deepEqual(requests.at(-1),{op:'checkAndroid',id,goal:'Look for expected state'})
    for(const detail of [{id:'foreign',outcome:'fail'},{id,outcome:'pass:'+state}]){
      app.dispatchEvent(new CustomEvent('mygent:android-result',{detail}))
    }
    assert.match(await pending,new RegExp('^PASS .* '+state+' state'))
  }
  const controller=new AbortController()
  const pending=runAndroidCheck({goal:'cancel',signal:controller.signal})
  const id=requests.at(-1).id
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.deepEqual(requests.at(-1),{id,op:'cancelCheck'})
})

test('Android accepts a pinned model larger than 2 GiB and strips extra fields', async t => {
  let sent
  const app = host(t, 'https://appassets.androidplatform.net/index.html', {
    MygentAndroid:{device(body) { sent = JSON.parse(body); return '{"message":"ok"}' }}
  })
  assert.equal(supportsNativeModels(), true)
  assert.equal(await downloadNativeModel(url, file), 'ok')
  assert.deepEqual(sent, {op:'download',url,sha256:file.sha256,bytes:file.bytes})
  app.top = {}
  assert.equal(supportsNativeModels(), false)
  app.top = app
  app.location = new URL('https://appassets.androidplatform.net.evil.test/index.html')
  assert.equal(supportsNativeModels(), false)
})

test('iOS message replies and native errors reach the model catalogue', async t => {
  const app = host(t, 'mygent://localhost/index.html', {
    webkit:{messageHandlers:{mygentDevice:{postMessage:async body => {
      assert.equal(body.url, url)
      assert.equal(body.op, 'download')
      return {error:'busy'}
    }}}}
  })
  assert.equal(supportsNativeModels(), true)
  await assert.rejects(downloadNativeModel(url, file), /busy/)
  app.location = new URL('mygent://localhost/catalog.html')
  assert.equal(supportsNativeModels(), false)
})

test('neither malformed links nor unverified models reach the host', async t => {
  let calls = 0
  host(t, 'https://appassets.androidplatform.net/index.html', {
    MygentAndroid:{device() { calls++; return '{}' }}
  })
  for (const bad of [url.replace('https:', 'http:'), url.replace('.co/', '.co.evil/'),
    url.replace('models/', '../'), url.replace('models/', '%2E%2E/'), url.replace('a'.repeat(40),'main'),
    url + '?redirect=https://example.com', url + '.html', url.replace('models/', '%2F/'), null]) {
    await assert.rejects(downloadNativeModel(bad, file), /GGUF/)
  }
  for (const invalid of [{}, {bytes:0}, {bytes:1.5}, {sha256:''}, {sha256:'f'.repeat(63)}]) {
    await assert.rejects(downloadNativeModel(url, Object.keys(invalid).length ? {...file,...invalid} : {}), /GGUF/)
  }
  assert.equal(calls, 0)
})
