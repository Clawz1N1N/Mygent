import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {spawnSync} from 'node:child_process'
import {encrypt,decrypt} from '../apps/web/backup.js'
import {channelKeys} from '../apps/web/mesh.js'
import {hybrid} from '../apps/web/pq.js'
const binary='target/release/mygent'+(process.platform==='win32'?'.exe':'')
test('Portable replay and native CLI yield an identical digest',{skip:!fs.existsSync(binary)},async()=>{
  const input=JSON.stringify({op:'replay',events:Array.from({length:1000},(_,i)=>({i,content:'Привіт 🙌 '+i}))})
  const native=spawnSync(binary,['kernel'],{input,encoding:'utf8'})
  assert.equal(native.status,0)
  const wasm=(await WebAssembly.instantiate(fs.readFileSync('apps/web/kernel.wasm'))).instance.exports
  const data=new TextEncoder().encode(input)
  const ptr=wasm.prepare(data.length)
  new Uint8Array(wasm.memory.buffer,ptr,data.length).set(data)
  const length=wasm.execute()
  const web=new TextDecoder().decode(new Uint8Array(wasm.memory.buffer,wasm.output(),length))
  assert.deepEqual(JSON.parse(web),JSON.parse(native.stdout))
  assert.equal(JSON.parse(web).ok.count,1000)
})
test('Encrypted copy strips profile credentials, rejects wrong password and modification',async()=>{
  const password='demo-password-not-a-real-key'
  const archive=await encrypt({version:1,key:'profile-token',chats:[{title:'Тест',updated:12,messages:[{role:'user',content:'Мій текст'}]}]},password)
  assert.ok(!archive.includes('Мій текст'))
  const restored=await decrypt(archive,password)
  assert.ok(!restored.key)
  assert.equal(restored.chats[0].title,'Тест')
  await assert.rejects(decrypt(archive,'another-long-password'))
  const bad=JSON.parse(archive)
  bad.iv=(bad.iv[0]==='A'?'B':'A')+bad.iv.slice(1)
  await assert.rejects(decrypt(JSON.stringify(bad),password))
})
test('Hybrid transcript changes the check code and keys when a fingerprint changes',async()=>{
  const pair=hybrid.keygen()
  const {cipherText,sharedSecret}=hybrid.encapsulate(pair.publicKey)
  const a={sdp:'first'},b={sdp:'second'}
  const receiver=await channelKeys(hybrid.decapsulate(cipherText,pair.secretKey),a,b)
  const altered=await channelKeys(sharedSecret.slice(),{sdp:'other'},b)
  const sender=await channelKeys(sharedSecret,a,b)
  assert.equal(sender.code,receiver.code)
  assert.notEqual(sender.code,altered.code)
  const algo={name:'AES-GCM',iv:new Uint8Array(12)}
  const bytes=await crypto.subtle.encrypt(algo,sender.forward,new Uint8Array([7]))
  assert.deepEqual([...new Uint8Array(await crypto.subtle.decrypt(algo,receiver.forward,bytes))],[7])
  await assert.rejects(crypto.subtle.decrypt(algo,receiver.backward,bytes))
  await assert.rejects(crypto.subtle.decrypt(algo,altered.forward,bytes))
})
