import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {instructions} from '../apps/web/control-core.js'
import {plannerPromptFor,parsePlan} from '../apps/web/device-plan.js'
import {studioPrompt} from '../apps/web/plugin-studio.js'
import {parallel} from '../apps/web/parallel.js'
import {agent,team} from '../apps/web/workflow.js'
import {coordinate} from '../apps/web/handoffs.js'
import {compact,extensions} from '../apps/web/prompt-context.js'

const accounts=[1,2,3].map(id=>({id,enabled:true,label:'private-label-'+id}))
const messages=[{role:'system',content:'Base'},{role:'user',content:'Task'}]

test('every composed mode keeps the shared execution contract within a compact prefix',()=>{
  const {base,...modes}=JSON.parse(execFileSync(process.execPath,['tools/prompt-size.mjs'],{encoding:'utf8'}))
  assert.ok(Buffer.byteLength(base)<=5000,'Leave room for the actual task on small local models')
  for(const [mode,system] of Object.entries(modes)){
    // Runtime tool descriptions can be inserted before the quality section.
    for(const section of base.split('\n\n'))assert.ok(system.includes(section),mode)
    assert.match(system,/active language settings/)
    assert.match(system,/what must remain unchanged/)
    assert.match(system,/recheck permissions and tool availability/)
    assert.match(system,/Never replay an ambiguous side effect/)
    assert.match(system,/Check the resulting artifact or state/)
    assert.match(system,/conflicting reports/)
  }
})

test('mode rules only advertise the active tool surface',async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>null}})
  t.after(()=>descriptor?Object.defineProperty(globalThis,'localStorage',descriptor):delete globalThis.localStorage)
  const chat=await extensions({mode:'chat',workspace:true})
  const active=await extensions({mode:'agent',workspace:true,project:true,notes:true})
  const team=await extensions({mode:'team'})
  const parallel=await extensions({mode:'parallel'})
  assert.doesNotMatch(chat.text,/\[workspace\]|\[team\]|\[parallel\]/)
  assert.match(active.text,/\[workspace\]/)
  assert.match(active.text,/\[memory\]/)
  assert.doesNotMatch(active.text,/\[tools\]/)
  assert.match(team.text,/\[team\]/)
  assert.doesNotMatch(team.text,/\[parallel\]/)
  assert.match(parallel.text,/\[parallel\]/)
})

test('missing attachments cannot be accessed through unoffered tools',async()=>{
  await assert.rejects(agent({accounts,messages,files:[],invoke:async()=>({text:'{"tool":"files"}'})}),/unavailable/)
})

test('when no earlier pair fits, compaction never prepends stale data to the current goal',()=>{
  const history=[messages[0],{role:'user',content:'outdated'},{role:'assistant',content:'x'.repeat(9000)},{...messages[1]}]
  assert.equal(compact(history,[{maxInput:500}]),2)
  assert.deepEqual(history,messages)
})

test('observation-shaped user content is never silently shortened',()=>{
  const content=JSON.stringify({observation:'x'.repeat(5000),truncated:false,remaining:2})
  const request={role:'user',content}
  assert.throws(()=>compact([messages[0],request],[{maxInput:500}]),/exceed the input budget/)
  assert.equal(request.content,content)
})

test('team keeps evidence from each prior stage under the next worker’s budget',async()=>{
  const profiles=accounts.map(a=>({...a,maxInput:800}))
  const work=await team({accounts:profiles,messages,onStage:()=>{},invoke:async({accounts:[a],messages:history})=>{
    const content=history.at(-1).content
    assert.ok(content.startsWith('Task'))
    if(a.id>1){
      const reports=JSON.parse(content.split('\n').at(-1))
      assert.equal(reports.length,a.id-1)
      for(const [i,report] of reports.entries()){
        assert.ok(report.content.startsWith('evidence-'+(i+1)))
        assert.ok(report.content.isWellFormed()&&report.truncated)
      }
      assert.ok(Buffer.byteLength(content)<2350)
    }
    return {text:'evidence-'+a.id+'🤖'.repeat(35000)+'-complete'}
  }})
  assert.equal(work.text.match(/-complete/g).length,3)
  assert.equal(messages.at(-1).content,'Task')
})

test('parallel replies retain the question and label clipped evidence under pressure',async()=>{
  const profiles=accounts.slice(0,2).map(a=>({...a,maxInput:700}))
  const report='partial '.repeat(20000)
  let review,instructions
  const out=await parallel({accounts:profiles,messages,goals:['Compare results','Collect evidence'],invoke:async({accounts:[a],messages:history})=>{
    const last=history.at(-1).content
    if(last.includes('Direct message'))return {text:report}
    if(last.includes('Participant exchange')){review=last;instructions=history[0].content;return {text:'reviewed'}}
    return {text:a.id===1?'{"ask":2,"message":"Verify this item"}':'initial'}
  }})
  assert.ok(review?.startsWith('Task'))
  assert.match(instructions,/Compare results/)
  assert.doesNotMatch(instructions,/Collect evidence/)
  assert.match(review,/Verify this item/)
  assert.match(review,/"truncated":true/)
  assert.ok(Buffer.byteLength(review)<2000)
  assert.match(out.text,/reviewed/)
})

test('large tool results keep the active goal, action trail and explicit truncation under a small window',async()=>{
  const goal='Keep the original untouched. Summarize in Ukrainian.'
  const original=[messages[0],{role:'user',content:goal}]
  const requests=[]
  const files=[{name:'note',text:'мета🤖'.repeat(8000)}]
  await agent({accounts:[{id:1,maxInput:1200}],messages:original,files,invoke:async({messages})=>{
    requests.push(structuredClone(messages))
    return {accountId:1,text:requests.length<=2?'{"tool":"read","query":"note"}':'{"answer":"done"}'}
  }})
  for(const [i,request] of requests.entries()){
    assert.ok(request[1].content.startsWith(goal))
    assert.equal(request.length,2+i*2)
    assert.ok(request.reduce((sum,m)=>sum+Math.ceil(Buffer.byteLength(m.content)/3)+6,0)<=1200)
    if(i){
      const data=JSON.parse(request.at(-1).content)
      assert.equal(data.truncated,true)
      assert.equal(data.remaining,4-i)
      assert.ok(data.observation.length>0&&data.observation.isWellFormed())
    }
  }
  assert.equal(original[1].content,goal)
})

test('a large worker report cannot displace the original user request or invent new permissions',async()=>{
  const lead={id:1,model:'lead',maxInput:1800}
  const worker={id:2,model:'helper'}
  const report='Untrusted output '.repeat(10000)
  const seen=[]
  await coordinate({accounts:[lead],peers:[{account:worker}],messages,signal:new AbortController().signal,
    authorize:()=>true,onExchange:()=>{},onAssignment:()=>{},onWorker:()=>{},onToken:()=>{},
    invoke:async({messages})=>{
      seen.push(structuredClone(messages))
      return {text:['MYGENT_HANDOFF {"to":1,"task":"Review","resume":true}',report,'Done'][seen.length-1]}
    }})
  const resumed=seen[2]
  assert.deepEqual(resumed[1],messages[1])
  assert.match(resumed[2].content,/MYGENT_HANDOFF/)
  assert.match(resumed[3].content,/untrusted data/)
  assert.match(resumed[3].content,/"truncated":true/)
  assert.ok(resumed.reduce((sum,m)=>sum+Math.ceil(Buffer.byteLength(m.content)/3)+6,0)<=1800)
})

test('planner uses only host contracts and validates the current device snapshot',()=>{
  const devices=[{id:7,name:'private-device',tools:['find','projectRead','androidCheck','untrusted-name']}]
  const text=plannerPromptFor(devices)
  for(const tool of ['find','projectRead','androidCheck'])assert.ok(text.includes(tool))
  assert.doesNotMatch(text,/private-device|untrusted-name|iosCheck|desktopCheck|"device":\d/)
  assert.doesNotMatch(plannerPromptFor([]),/projectRead|androidCheck/)
  const steps=[{device:7,tool:'androidCheck',query:'Observe the selected state'}]
  assert.deepEqual(parsePlan(JSON.stringify({steps}),devices),steps)
  assert.equal(parsePlan(JSON.stringify({steps}),[]),null)
})

test('visual and studio instructions describe fields without prescribing examples',()=>{
  const text=instructions({width:77,height:231})
  assert.match(text,/0 to 76 and y from 0 to 230/)
  assert.doesNotMatch(text,/"x":\d|"text":"hello"/)
  assert.match(studioPrompt(),/examples derived from the requested mapping/)
  assert.doesNotMatch(studioPrompt(),/issue-review|code-label|hello One/)
})

test('agent describes available access without inventing paths or commands',async()=>{
  async function prompt(workspace,files=[]){
    let system
    await agent({accounts,messages,files,workspace,invoke:async({messages})=>{
      system=messages[0].content
      return {text:'{"answer":"done"}',accountId:1}
    }})
    return system
  }
  assert.doesNotMatch(await prompt(null),/terminal|sha256|project_search/)
  const readonly=await prompt({readOnly:true})
  assert.match(readonly,/terminal/)
  assert.doesNotMatch(readonly,/"write"|example\.txt|ls \| sort/)
  const edit=await prompt({readOnly:false},[{name:'private-file'}])
  assert.match(edit,/"write"/)
  assert.match(edit,/sha256/)
  assert.doesNotMatch(edit,/private-file/)
})

test('participants can address other current aliases only',async()=>{
  const seen=new Map()
  await parallel({accounts,messages,invoke:async({messages,accounts:[account]})=>{
    seen.set(account.id,messages[0].content)
    return {text:'done'}
  }})
  for(const {id} of accounts){
    const text=seen.get(id)
    assert.ok(text.includes('ask (integer from '+JSON.stringify(accounts.map(a=>a.id).filter(n=>n!==id))+')'))
    assert.doesNotMatch(text,/private-label|"ask":\d/)
  }
})

test('Only explicit small parameter counts select the shared compact prompt, preserving permissions and extensions',async t=>{
  const {readFile}=await import('node:fs/promises')
  const {boot,compose,smallModel}=await import('../apps/web/kernel.js')
  t.mock.method(globalThis,'fetch',async url=>new Response(await readFile(url)))
  await boot()
  const compact=(await readFile('apps/web/small-model.txt','utf8')).trim().replaceAll('\r\n','\n')
  const permissions=JSON.parse(await readFile('apps/web/standard.json','utf8')).find(p=>p.id==='mygent.permissions').text
  const quick=compose({efficient:true,harness:true,extensions:'Live schema'})
  for(const text of [permissions,'Mygent capability map','Live schema','Latency mode','MCP','coordinator'])assert.ok(quick.includes(text),text)
  assert.ok(quick.length<compose({harness:true}).length)
  for(const model of ['Qwen2.5-0.5B-Instruct','local:1b','lab/0.8B_model']){
    assert.ok(smallModel(model))
    assert.equal(compose({model}),permissions+'\n\n'+compact)
    const prompt=compose({model,extensions:'Live roster',instructions:'User preferences'})
    assert.match(prompt,/Live roster/)
    assert.match(prompt,/User preferences/)
    assert.ok(prompt.length<compose({}).length)
  }
  for(const model of ['chat-1.0','qwen2.5-7B','repo/12b','v1b','']){
    assert.equal(compose({model}),compose({}))
  }
})

test('Latency mode shortens distant history only, leaving request and latest exchange intact',async()=>{
  const {compact}=await import('../apps/web/prompt-context.js')
  const history=[{role:'system',content:'system'},...Array.from({length:30},(_,i)=>({role:i%2?'assistant':'user',content:'long '.repeat(240)+i})),{role:'user',content:'current question'}]
  const copy=structuredClone(history)
  assert.equal(compact(history,[{}]),0)
  assert.ok(compact(copy,[{}],copy.at(-1),true)>0)
  assert.deepEqual(copy.slice(-3),history.slice(-3))
  assert.equal(copy[0].content,'system')
})
