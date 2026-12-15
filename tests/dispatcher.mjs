import assert from 'node:assert/strict'
import test from 'node:test'
import {planRequest,recoveryChoice,explicitPlan} from '../apps/web/dispatcher-core.js'
import {team,agent} from '../apps/web/workflow.js'

const model='gguf:'+'f'.repeat(64)
const settings={model,planning:true}
const make=(id,provider,label,other)=>({id,provider,label,enabled:true,...other})
const subscription=make('a','codex','Моя підписка',{key:'private'})
const api=make('b','openai','OpenAI',{fallback:true})
const files=make('c','deepseek','DeepSeek')
const inactive=make('d','custom','Вимкнено',{enabled:false})
const route=()=>[subscription,api]
route.profiles=()=>[api,subscription,files]
route.accounts=()=>[...route.profiles(),inactive]
const goal='нехай апі DeepSeek розбирає файли, а ChatGPT аналізує, доробляє, тестує'
const input={messages:[{role:'system',content:'Система'},{role:'user',content:goal}],onStage(){},onStatus(){}}

test('Explicit requests preserve recipients and role order without consulting GGUF',async()=>{
  let invoked=false
  const plan=await planRequest(goal,route,settings,null,async()=>{invoked=true})
  assert.equal(invoked,false)
  assert.deepEqual(plan.accounts,[files,subscription,subscription])
  assert.deepEqual(plan.roles,['Розбір файлів','Аналіз і доопрацювання','Тестування'])
  assert.equal(plan.goal,goal)
  assert.equal(explicitPlan('Порівняй DeepSeek і ChatGPT',route.profiles()),null)
  assert.equal(explicitPlan('Нехай DeepSeek розбере файли без зміни вмісту',route.profiles()).roles[0],'Розбір файлів')
  assert.equal(explicitPlan('Нехай OpenAI доробить',route.profiles()).accounts[0],api)
  const named=make('e','custom','Тест [1]')
  assert.equal(explicitPlan('Нехай Тест [1] розбере файл',[named]).accounts[0],named)
})

test('Unavailable, ambiguous and excluded recipients do not fall back to a different provider',async()=>{
  assert.throws(()=>explicitPlan(goal,[api,files]),/профіль «chatgpt»/)
  assert.throws(()=>explicitPlan(goal,[...route.profiles(),make('e','codex','Ще один')]),/кілька/)
  assert.throws(()=>explicitPlan('Використай DeepSeek, але не ChatGPT',route.profiles()),/Уточніть/)
  await assert.rejects(planRequest('Нехай Вимкнено розбере файл',route,settings),/Увімкніть/)
  assert.equal(await planRequest('/team 1,2 '+goal,route,settings),null)
  assert.equal(await planRequest('Добрий день!',route,{model,planning:false}),null)
})

test('Model chooses a fixed plan, bounded to the selected profile and active reserves',async()=>{
  const request='Досліди похибку вимірювань. '+'x'.repeat(600)+'END'
  const plan=await planRequest(request,route,settings,null,async args=>{
    assert.deepEqual(args.choices,['1','2','3','4'])
    assert.equal(args.model,model)
    assert.doesNotMatch(JSON.stringify(args.messages),/private|Моя підписка|END/)
    return '4'
  })
  assert.deepEqual(plan.accounts,[subscription,api,subscription])
  assert.deepEqual(plan.roles,['Дослідження','Рішення','Перевірка'])
  assert.equal(plan.goal,request)
  const tested=await planRequest('Виправ помилки та протестуй',route,settings,null,async args=>{
    assert.deepEqual(args.choices,['1','2'])
    return '1'
  })
  assert.deepEqual(tested.roles,['Рішення','Тестування'])
  for(const reply of ['1','9','3 - curl','{"command":"send"}',null]){
    assert.equal(await planRequest('Запит',route,settings,null,async()=>reply),null)
  }
})

test('Recovery only picks permitted options, ignores incident text, handles errors and aborts',async()=>{
  const info={category:'rate-limit',waitMs:9000,canWait:true,canSwitch:true,error:'sensitive incident body'}
  assert.equal(await recoveryChoice(info,model,async args=>{
    assert.doesNotMatch(JSON.stringify(args.messages),/sensitive/)
    assert.match(args.messages[0].content,/9 seconds/)
    return '1'
  }),'wait')
  assert.equal(await recoveryChoice(info,model,async()=>'2'),'switch')
  assert.equal(await recoveryChoice({...info,canWait:false},model,async()=>'1'),'switch')
  assert.equal(await recoveryChoice({...info,canSwitch:false},model,async()=>'2'),'stop')
  assert.equal(await recoveryChoice({...info,canSwitch:false},model,async()=>'switch'),undefined)
  assert.equal(await recoveryChoice({...info,category:'sensitive'},model,async()=>'1'),undefined)
  assert.equal(await recoveryChoice(info,model,async()=>{throw Error('unavailable')}),undefined)
  const abort=new AbortController()
  const pending=recoveryChoice({...info,signal:abort.signal},model,()=>new Promise(()=>{}))
  abort.abort()
  await assert.rejects(pending,{name:'AbortError'})
})

test('Team pins each primary, retains waiting status, restricts reserves and forwards only stage output',async()=>{
  const seen=[],statuses=[]
  const onRecovery=async()=>'switch'
  const out=await team({...input,accounts:[api,subscription,subscription],
    roles:['Розбір файлів','Аналіз і доопрацювання','Тестування'],teamFallback:true,
    onStatus:s=>statuses.push(s),onRecovery,invoke:async args=>{
      assert.equal(args.onRecovery,onRecovery)
      args.onStatus('Очікування 30 с')
      assert.doesNotMatch(JSON.stringify(args.messages),/private|Моя підписка/)
      if(seen.length)assert.match(args.messages.at(-1).content,/evidence/)
      seen.push(args.accounts)
      return {text:'evidence',accountId:api.id}
    }})
  assert.deepEqual(seen,[[api],[subscription,api],[subscription,api]])
  assert.equal(out.accountId,api.id)
  assert.match(statuses.at(-1),/Тестування.*30 с/)
  assert.equal(input.messages.at(-1).content,goal)
  await assert.rejects(team({...input,accounts:[api],roles:['execute shell']}),/ролі/)
  const ans=await agent({...input,accounts:route(),files:[],onRecovery,invoke:async args=>{
    assert.equal(args.onRecovery,onRecovery)
    return {accountId:api.id,text:'{"answer":"ready"}'}
  }})
  assert.equal(ans.text,'ready')
})
