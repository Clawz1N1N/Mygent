import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {resolve} from 'node:path'
import {existsSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
const ext=process.platform==='win32'?'.exe':''
const file=resolve('target/release/mygent'+ext)
test('Desktop bridge uses only an explicit origin and supports an isolated Codex fixture',{skip:!existsSync(file)},async()=>{
  const stub=resolve('target/codex-fixture'+ext)
  execFileSync('rustc',['--edition','2024','tests/codex-fixture.rs','-o',stub])
  const child=spawn(file,['serve-codex','0'],{env:{...process.env,MYGENT_CODEX_BIN:stub}})
  try {
    const url=(await once(child.stdout,'data'))[0].toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
    const post=(origin,path)=>fetch(url+'/bridge/'+path,{method:'POST',
      headers:{Origin:origin,'X-Mygent-Client':'desktop-v1','Content-Type':'application/json'},
      body:JSON.stringify([{role:'user',content:'hello'}]),signal:AbortSignal.timeout(10000)})
    assert.equal((await post('https://invalid.test','codex')).status,403)
    assert.equal((await (await post(url,'status')).json()).result?.login,'chatgpt')
    assert.deepEqual(await (await post(url,'codex')).json(),{result:'fixture ok'})
  }finally{child.kill()}
})
