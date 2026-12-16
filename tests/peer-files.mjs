import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {crc32} from 'node:zlib'
import {validateFiles,fileChannel,buildZip} from '../apps/web/peer-files.js'

const sha=buffer=>createHash('sha256').update(buffer).digest('hex')
const source=(path,data)=>{
  const blob=new Blob([data])
  return {path,blob,size:blob.size}
}
function peers(t,change=packet=>packet){
  const tx=[],rx=[],sent=[]
  const sender=fileChannel((side,text,state)=>tx.push({side,text,state}))
  const receiver=fileChannel((side,text,state)=>rx.push({side,text,state}))
  const there={id:'other',label:'Other',async send(p){
    assert.ok(JSON.stringify({...p,type:'sync',v:1}).length<=32768)
    sent.push(p)
    await receiver.receive(here,change(structuredClone(p)))
  }}
  const here={id:'mine',label:'Mine',async send(p){await sender.receive(there,structuredClone(p))}}
  t.after(()=>{sender.cancel('out');receiver.cancel('in')})
  return {sender,receiver,tx,rx,sent,here,there}
}

test('File manifest only permits portable relative paths, unique destinations and bounded batches',()=>{
  const empty=path=>({path,size:0})
  for(const name of ['../a','foo/..','/absolute','x\\y','C:foo','x//y','a/b.','x/PRN.txt','x/\u202eexe',
    'a/<','x/./p','x/.env.local','x/.ssh/config','x/token.pem','local.gguf','whisper.onnx','a.safetensors'])
    assert.throws(()=>validateFiles([empty(name)],false),name)
  for(const pair of [['a','A'],['app','App/start'],['app/start','app']])
    assert.throws(()=>validateFiles(pair.map(empty),false))
  assert.throws(()=>validateFiles([{path:'oversize',size:256*1024**2+1}],false))
  assert.throws(()=>validateFiles(['a','b','c'].map(path=>({path,size:200*1024**2})),false))
  assert.throws(()=>validateFiles([empty('missing-checksum')]))
  assert.equal(validateFiles([empty('app/дані.aab'),empty('app/tool.exe')],false),0)
})

test('No file content is sent before review, wrong-device decisions are ignored and cancelling ends the offer',async t=>{
  const {sender,receiver,tx,rx,sent,there}=peers(t)
  await sender.offer(there,[source('app/source.js','do not upload this without consent')])
  assert.equal(rx.at(-1).state.phase,'review')
  await sender.receive({...there,id:'impostor'},{id:sent[0].id,op:'accept'})
  assert.deepEqual(sent.map(p=>p.op),['offer'])
  receiver.cancel('in')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(tx.at(-1).state,null)
  assert.match(tx.at(-1).text,/cancelled/)
  assert.deepEqual(sent.map(p=>p.op),['offer'])
})

test('Project tree and binary over the legacy 5 MiB limit survive windowed transport, SHA-256 and ZIP STORE',async t=>{
  const {sender,receiver,tx,rx,sent,there}=peers(t)
  const binary=Buffer.alloc(5*1024**2+711,0xd3)
  binary[0]=0
  const files=[source('app/src/é.txt','🐞'),source('app/out/build.apk',binary),source('other/empty','')]
  await sender.offer(there,files)
  await receiver.accept()
  await t.waitFor(()=>assert.ok(tx.at(-1)?.state===null),{timeout:60000})
  assert.match(tx.at(-1).text,/verified 3 files/)
  assert.ok(sent.filter(p=>p.op==='data').length>320)
  const {state}=rx.at(-1)
  assert.equal(state.phase,'saved')
  receiver.checkLinks([])
  assert.equal(rx.at(-1).state,state)
  assert.equal(state.files[1].hash,sha(binary))
  const zip=Buffer.from(await buildZip(state.files).arrayBuffer())
  let offset=0
  for(const item of files){
    const expected=Buffer.from(await item.blob.arrayBuffer())
    assert.equal(zip.readUInt32LE(offset),0x04034b50)
    assert.equal(zip.readUInt32LE(offset+14),crc32(expected))
    assert.equal(zip.readUInt32LE(offset+18),expected.length)
    const n=zip.readUInt16LE(offset+26)
    offset+=30
    assert.equal(zip.toString('utf8',offset,offset+n),item.path)
    offset+=n
    assert.deepEqual(zip.subarray(offset,offset+expected.length),expected)
    offset+=expected.length
  }
  assert.equal(zip.readUInt32LE(offset),0x02014b50)
  assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50)
  assert.equal(zip.readUInt16LE(zip.length-12),files.length)
  assert.equal(zip.readUInt32LE(zip.length-6),offset)
})

test('Corrupt and out-of-order blocks never appear as verified downloads',async t=>{
  for(const patch of [{data:'AQID'},{offset:42}]){
    const {sender,receiver,rx,there}=peers(t,p=>p.op==='data'?{...p,...patch}:p)
    await sender.offer(there,[source('main','abc')])
    await receiver.accept()
    await t.waitFor(()=>assert.ok(rx.at(-1)?.state===null),{timeout:10000})
    assert.match(rx.at(-1).text,/digest mismatch|Invalid transfer/)
  }
})

test('Disconnect cancels a pending offer and releases the slot',async t=>{
  const {sender,receiver,rx,tx,there}=peers(t)
  const batch=[source('empty','')]
  await sender.offer(there,batch)
  sender.checkLinks([])
  receiver.checkLinks([])
  assert.equal(rx.at(-1).state,null)
  assert.equal(tx.at(-1).state,null)
  await sender.offer(there,batch)
  await receiver.accept()
  await t.waitFor(()=>assert.equal(rx.at(-1)?.state?.phase,'saved'))
  assert.equal(rx.at(-1).state.files[0].size,0)
})
