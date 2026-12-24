import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const code=(await readFile('apps/rune/src/library_net.rs','utf8')).match(/inline_js = r#"([\s\S]*?)"#/)[1]
const {libraryRequest}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))

test('Rune never follows renamed plugin repositories or redirects MCP requests',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    calls.push(opts)
    if(url.includes('/repos/')) return {type:'opaqueredirect',status:0}
    return new Response('ok')
  })
  await assert.rejects(libraryRequest('https://api.github.com/repos/old/repo/commits/main','','','',1024), e=>e==='repository-redirect')
  assert.equal(calls.length,1)
  assert.equal(calls[0].redirect,'manual')
  assert.equal(calls[0].credentials,'omit')
  assert.deepEqual(JSON.parse(await libraryRequest('https://example.org/mcp','{"id":1}','','',1024)),['','ok'])
  assert.equal(calls[1].redirect,'error')
  assert.equal(calls[1].credentials,'omit')
})

test('Rune forwards quota timing without replaying requests or exposing error bodies',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async ()=>new Response('private response',{
    status:429,headers:{'Retry-After':'21','X-RateLimit-Remaining':'0','X-RateLimit-Reset':'2345678901'}
  }))
  await assert.rejects(libraryRequest('https://example.org/mcp','{"id":1}','','',1024),e=>{
    const fields=JSON.parse(e)
    assert.deepEqual(fields.slice(0,4),[429,'21','2345678901','0'])
    return fields.length===5 && Number.isSafeInteger(fields[4])
  })
  assert.equal(fetch.mock.callCount(),1)
})
