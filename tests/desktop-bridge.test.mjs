import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {resolve} from 'node:path'
import {existsSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
const ext=process.platform==='win32'?'.exe':''
const file=resolve('target/release/mygent'+ext)
test('Two paused Wasm downloads do not block the app or other tabs',{skip:!process.env.MYGENT_TEST_URL},async t=>{
  const url=new URL(process.env.MYGENT_TEST_URL)
  if(url.hostname!=='127.0.0.1')return t.skip('local desktop only')
  for(const asset of ['engine.wasm','engine-compat.wasm']){
    const socket=net.createConnection({host:url.hostname,port:Number(url.port)})
    t.after(()=>socket.destroy())
    await once(socket,'connect')
    socket.write('GET /'+asset+' HTTP/1.1\r\nHost: '+url.host+'\r\nConnection: close\r\n\r\n')
    socket.setTimeout(10000,()=>socket.destroy(Error('Wasm did not start')))
    await once(socket,'readable')
    socket.setTimeout(0)
  }
  const result=await fetch(new URL('app.js',url),{signal:AbortSignal.timeout(5000)})
  assert.equal(result.status,200)
  assert.match(await result.text(),/initUsage/)
})
test('Desktop bridge uses only an explicit origin and supports an isolated Codex fixture',{skip:!existsSync(file)},async()=>{
  const stub=resolve('target/codex-fixture'+ext)
  execFileSync('rustc',['--edition','2024','tests/codex-fixture.rs','-o',stub])
  const child=spawn(file,['serve-codex','0'],{env:{...process.env,MYGENT_CODEX_BIN:stub}})
  try {
    const url=(await once(child.stdout,'data'))[0].toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
    const post=(origin,path,body=path==='codex'?[{role:'user',content:'hello'}]:{})=>fetch(url+'/bridge/'+path,{method:'POST',
      headers:{Origin:origin,'X-Mygent-Client':'desktop-v1','Content-Type':'application/json'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(15000)})
    assert.equal((await post('https://invalid.test','codex')).status,403)
    assert.equal((await post(url,'claude-open',{command:'arbitrary'})).status,400)
    assert.equal((await post(url,'login',{command:'arbitrary'})).status,400)
    assert.equal((await (await post(url,'status')).json()).result?.login,'chatgpt')
    assert.deepEqual(await (await post(url,'codex-models')).json(),{result:{models:['model-fixture']}})
    assert.deepEqual(await (await post(url,'login')).json(),{result:{login:'chatgpt'}})
    assert.deepEqual(await (await post(url,'codex')).json(),{result:'fixture ok'})
  }finally{child.kill()}
})
