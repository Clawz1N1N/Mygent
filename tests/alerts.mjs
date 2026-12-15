import test from 'node:test'
import assert from 'node:assert/strict'
import {telegramAlert} from '../apps/web/alerts.js'
test('Only an opaque failure alert may leave the client, and never retry an uncertain send',async()=>{
 let count=0
 await assert.rejects(telegramAlert({token:'123:'+'x'.repeat(30),recipient:'12'},async(_url,request)=>{
   count++
   assert.equal(request.redirect,'error')
   assert.deepEqual([...request.body.keys()],['chat_id','text'])
   return {ok:false}
 }))
 assert.equal(count,1)
})
