import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {verify,manifest,modelBytes,revision,installModel} from '../apps/web/speech-model.js'

test('Voice model manifest pins all seven resources and a single immutable revision',()=>{
  assert.match(revision,/^[a-f0-9]{40}$/)
  assert.equal(new Set(manifest.map(([file])=>file)).size,7)
  assert.ok(modelBytes<45_000_000&&modelBytes>43_000_000)
  for(const [file,size,digest] of manifest){
    assert.match(file,/^(?:onnx\/)?[a-z_]+\.(?:json|onnx)$/)
    assert.match(digest,/^[a-f0-9]{64}$/)
    assert.ok(Number.isSafeInteger(size)&&size>0)
  }
})

test('Corrupt, oversized, truncated and expired responses cannot become local voice models',async()=>{
  const hash=createHash('sha256').update('data').digest('hex')
  const valid=await verify(new Response('data'),4,hash)
  assert.equal(await valid.text(),'data')
  await assert.rejects(verify(new Response('date'),4,hash),/checksum/)
  await assert.rejects(verify(new Response('data!'),4,hash),/size/)
  await assert.rejects(verify(new Response('dat'),4,hash),/Incomplete/)
  await assert.rejects(verify(new Response(null,{status:403}),4,hash),/HTTP 403/)
  await assert.rejects(installModel(AbortSignal.abort()),{name:'AbortError'})
})
