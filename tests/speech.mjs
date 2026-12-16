import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {verify,manifest,modelBytes,revision,installModel,searchSpeech,speechDetails} from '../apps/web/speech-model.js'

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

test('voice catalog pins public compatible results, checks weights and Git object IDs',async t=>{
  const repo='test/whisper-base',rev='b'.repeat(40)
  const sha1=createHash('sha1').update('blob 4\0data').digest('hex')
  assert.equal(await (await verify(new Response('data'),4,sha1)).text(),'data')
  const remote={id:repo,sha:rev,siblings:manifest.map(([rfilename,size,hash])=>({
    rfilename,size,...(rfilename.endsWith('.onnx')?{lfs:{sha256:hash}}:{blobId:sha1})
  })),config:{model_type:'whisper'}}
  t.mock.method(globalThis,'fetch',async url=>{
    const u=new URL(url)
    assert.equal(u.origin,'https://huggingface.co')
    if(u.pathname==='/api/models'){
      assert.equal(u.searchParams.get('sort'),'likes')
      assert.equal(u.searchParams.get('search'),'whisper-base')
      return Response.json([remote,{...remote,gated:true},{...remote,siblings:[]}])
    }
    assert.equal(u.pathname,'/api/models/'+repo+'/revision/'+rev)
    return Response.json(remote)
  })
  const {items}=await searchSpeech({query:'whisper-base',sort:'likes'})
  assert.equal(items.length,1)
  assert.equal((await speechDetails(items[0])).bytes,modelBytes)
  remote.siblings.at(-1).size=2**31
  await assert.rejects(speechDetails(items[0]),/Unsupported size/)
  await assert.rejects(searchSpeech({next:'https://untrusted.invalid'}),/pagination/)
})
