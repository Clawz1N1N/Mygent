import test from 'node:test'
import assert from 'node:assert/strict'
import {plan,team,agent} from '../apps/web/workflow.js'
const profiles=[1,2,3].map(id=>({id,label:'agent-'+id,enabled:true}))
const input={accounts:profiles,messages:[{role:'system',content:'Б'},{role:'user',content:'перевір'}],onStatus(){},onStage(){}}
test('Team follows only explicit profiles and passes results to the next model',async()=>{
 const {accounts,goal}=plan('/team 3,2,1 перевір',profiles)
 assert.equal(goal,'перевір')
 const seen=[]
 const output=await team({...input,accounts,invoke:async({accounts,messages})=>{
  assert.equal(accounts.length,1)
  if(seen.length)assert.ok(messages.at(-1).content.includes('evidence-'+seen.at(-1)))
  seen.push(accounts[0].id)
  return {text:'evidence-'+accounts[0].id}
 }})
 assert.deepEqual(seen,[3,2,1])
 assert.equal(output.accountId,1)
 assert.throws(()=>plan('/team 4,1 send',profiles))
})
test('Agent can read an attached file but cannot execute unknown tools',async()=>{
 const data={...input,files:[{name:'a',text:'evidence text'}]}
 let n=0
 const res=await agent({...data,invoke:async({messages})=>{
   if(n++) {
     assert.match(messages.at(-1).content,/evidence text/)
     return {text:'{"answer":"ok"}',accountId:1}
   }
   return {text:'{"tool":"read","query":"a"}',accountId:1}
 }})
 assert.match(res.text,/ok/)
 await assert.rejects(agent({...data,invoke:async()=>({text:'{"tool":"remember","query":"test"}'})}))
})

test('Users and models can request more than three tasks and reuse a profile',async()=>{
  const {parallel}=await import('../apps/web/parallel.js')
  const {explicitPlan}=await import('../apps/web/dispatcher-core.js')
  const count=12
  const p={...profiles[0],provider:'local-hf'}
  const {accounts}=plan('/team '+Array(count).fill(1).join(',')+' review',[p])
  assert.equal(accounts.length,count)
  const named=explicitPlan('ask '+Array(count).fill('agent-1 review').join(', '),[p])
  assert.equal(named.accounts.length,count)
  const messages=[{role:'system',content:'Base'},{role:'user',content:'Work'}]
  const sequential=await team({accounts,messages,onStage:()=>{},invoke:async()=>({accountId:1,text:'ok'})})
  assert.equal(sequential.text.match(/\nok/g).length,count)
  let running=0,peak=0
  const result=await parallel({accounts,messages,invoke:async()=>{
    peak=Math.max(peak,++running)
    await new Promise(resolve=>setTimeout(resolve,1))
    running--
    return {text:'ok'}
  }})
  assert.equal(peak,1)
  assert.equal(result.text.match(/\nok/g).length,count)
})
