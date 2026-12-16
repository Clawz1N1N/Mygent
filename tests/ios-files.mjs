import test from 'node:test'
import assert from 'node:assert/strict'
import {hasIOSDisk,selectIOSDisk} from '../apps/web/ios-files.js'
import {Disk,terminal} from '../apps/web/file-tools.js'

test('Files picker mounts an opaque native folder with reviewed UTF-8 writes and cancellation',async t=>{
  const previous=globalThis.window
  t.after(()=>{if(previous===undefined)delete globalThis.window;else globalThis.window=previous})
  const calls=[]
  const files=new Map()
  let closed=false
  const device={postMessage:async body=>{
    calls.push(body)
    assert.equal(body.op,'documents')
    if(body.action==='select')return closed?{cancelled:true}:{token:'one-session',name:'Demo'}
    assert.equal(body.token,'one-session')
    if(body.action==='close'){closed=true;return {ok:true}}
    if(closed)return {error:'Choose again'}
    switch(body.action){
      case 'write':
        if(body.expected!==(files.get(body.path)??null))return {error:'Changed'}
        files.set(body.path,body.text)
        return {bytes:Buffer.byteLength(body.text)}
      case 'read':return files.has(body.path)?{text:files.get(body.path)}:{missing:true}
      case 'list':return {entries:[...files.keys()].map(p=>p.slice(1))}
      default:throw Error('unexpected operation')
    }
  }}
  const host={location:new URL('https://localhost/index.html'),webkit:{messageHandlers:{mygentDevice:device}}}
  globalThis.window=host
  host.top=host
  assert.equal(hasIOSDisk(),false)
  host.location=new URL('mygent://localhost/index.html')
  assert.equal(hasIOSDisk(),true)
  const disk=await selectIOSDisk(Disk)
  assert.equal(disk.root.name,'Demo')
  assert.equal(await disk.prior('note.txt'),null)
  await terminal(disk,'echo hello > note.txt',()=>true)
  assert.deepEqual(await disk.list(),['note.txt'])
  const old=await disk.read('note.txt')
  assert.equal(old,'hello\n')
  await disk.write('note.txt','Updated',old)
  await assert.rejects(disk.write('note.txt','Stale',old),/Changed/)
  const n=calls.length
  await assert.rejects(disk.read('../escaped'),/Outside/)
  await assert.rejects(disk.remove('/'),/working directory/)
  await assert.rejects(disk.write('binary','a\0b'),/UTF-8/)
  assert.equal(calls.length,n)
  await disk.close()
  await assert.rejects(disk.read('note.txt'),/Choose again/)
  await assert.rejects(selectIOSDisk(Disk),{name:'AbortError'})
})
