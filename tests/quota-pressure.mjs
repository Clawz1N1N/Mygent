import test from 'node:test'
import assert from 'node:assert/strict'
import {generate,setQuotaReader} from '../apps/web/providers.js'
import {pressure} from '../apps/web/quota-pressure.js'
import {coordinate} from '../apps/web/handoffs.js'
import {parallel} from '../apps/web/parallel.js'

const messages=[{role:'system',content:'Host'},{role:'user',content:'Original request'}]
const account=id=>({id,provider:'openai',key:'test-'+id,model:'test-'+id,enabled:true,fallback:id==='backup'})
const lead=account('lead'),backup=account('backup'),other=account('other')
const response=text=>Response.json({choices:[{message:{content:text}}]})
test('Quota policy ignores stale readings, expired windows and unrelated model quotas',()=>{
  const now=1_800_000_000_000
  const session={at:now,status:{primary:{usedPercent:98,resetsAt:now/1000},additional:[{name:'other',primary:{usedPercent:100}}]}}
  assert.equal(pressure(lead,{now,session}),undefined)
  assert.equal(pressure(lead,{now,balance:{at:now-300000,total:50,remaining:0}}),undefined)
  assert.equal(pressure(lead,{now,balance:{at:now,remaining:1}}),undefined)
  assert.equal(pressure(lead,{now,balance:{at:now,total:50,remaining:1}}).used,98)
  assert.equal(pressure(lead,{now,balance:{at:now,remaining:0}}).used,100)
  assert.equal(pressure(lead,{now,rules:[{scope:'all',until:now+1000,requests:20,calls:19}]}).used,95)
})
test('95 percent gives a numeric warning, 98 promotes only an approved alternate',async t=>{
  const signal=new AbortController().signal,requests=[]
  let usedPercent=95
  setQuotaReader(signal,a=>a===lead?{at:Date.now(),status:{primary:{usedPercent},email:'private'}}:null)
  t.mock.method(globalThis,'fetch',async(_,o)=>{requests.push(JSON.parse(o.body));return response('ok')})
  const send=()=>generate({accounts:[lead,other,backup],messages,signal})
  assert.equal((await send()).accountId,lead.id)
  assert.match(requests[0].messages[0].content,/5%.*Conserve quota/)
  assert.doesNotMatch(requests[0].messages[0].content,/private/)
  usedPercent=98
  assert.equal((await send()).accountId,backup.id)
  assert.equal(requests.length,2)
  assert.deepEqual(requests[1].messages,messages)
})
test('402 and structured insufficient credit rejections move the original work once',async t=>{
  for(const status of [402,400,403,429,200]){
    const calls=[]
    const stub=t.mock.method(globalThis,'fetch',async(_,o)=>{
      calls.push(JSON.parse(o.body).messages)
      return calls.length===1?Response.json({error:{code:'insufficient_balance'}},{status}):response('ok')
    })
    assert.equal((await generate({accounts:[lead,backup],messages})).accountId,backup.id)
    assert.deepEqual(calls,[messages,messages])
    stub.mock.restore()
  }
})
test('A replacement lead keeps its reports and a reviewed worker can transfer its assignment',async()=>{
  const signal=new AbortController().signal
  const calls=[],log=[]
  const result=await coordinate({signal,accounts:[lead,backup],peers:[{account:other}],workerFallback:true,messages,
    authorize:(_,__,___,backups)=>{assert.deepEqual(backups,[backup]);return true},
    onExchange:e=>log.push(e),onAssignment(){},onWorker(){},onToken(){},
    invoke:async({accounts,messages})=>{
      calls.push(accounts.map(a=>a.id))
      if(calls.length===2)assert.doesNotMatch(JSON.stringify(messages),/Original request/)
      if(calls.length===3)assert.match(messages.at(-1).content,/worker response/)
      return {accountId:backup.id,text:['MYGENT_HANDOFF {"to":1,"task":"Review","resume":true}','worker response','finished'][calls.length-1]}
    }})
  assert.equal(result.accountId,backup.id)
  assert.deepEqual(calls,[['lead','backup'],['other','backup'],['backup']])
  assert.equal(log.find(m=>m.content==='worker response').from.id,backup.id)
})
test('Parallel tasks retain their own successful successor for follow-ups',async()=>{
  const seen=[]
  await parallel({accounts:[lead,other],routes:[[lead,backup],[other]],messages,signal:new AbortController().signal,
    invoke:async({accounts})=>{
      seen.push(accounts[0].id)
      return accounts[0]===lead?{accountId:backup.id,text:'{"ask":2,"message":"Check"}'}:{accountId:accounts[0].id,text:'ok'}
    }})
  assert.equal(seen.at(-1),'backup')
})

test('reviewed web routes retain the original owner, share handoffs and isolate account details',async()=>{
  const {interactive}=await import('../apps/web/questions.js')
  const events=[],seen=[]
  const invoke=interactive(async({accounts,messages})=>{
    seen.push(accounts.map(a=>a.id))
    if(seen.length===1)return {accountId:backup.id,text:'MYGENT_HANDOFF {"to":1,"task":"Check text","resume":true}'}
    assert.match(messages[0].content,/routing changes/)
    assert.doesNotMatch(messages[0].content,/secret-profile/)
    return {accountId:accounts[0].id,text:'complete'}
  },()=>assert.fail(),()=>assert.fail(),(slot,from,to,restored)=>events.push([slot,from.id,to.id,restored]))
  await coordinate({signal:new AbortController().signal,accounts:[{...lead,label:'secret-profile'},backup],
    peers:[{account:other}],workerFallback:true,messages,authorize:()=>true,
    onExchange(){},onAssignment(){},onWorker(){},onToken(){},invoke})
  assert.deepEqual(seen,[['lead','backup'],['other','backup'],['lead','backup']])
  assert.deepEqual(events,[[0,'lead','backup',false],[0,'backup','lead',true]])
})
