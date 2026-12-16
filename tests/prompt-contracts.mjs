import test from 'node:test'
import assert from 'node:assert/strict'
import {instructions} from '../apps/web/control-core.js'
import {plannerPromptFor,parsePlan} from '../apps/web/device-plan.js'
import {studioPrompt} from '../apps/web/plugin-studio.js'
import {parallel} from '../apps/web/parallel.js'
import {agent} from '../apps/web/workflow.js'

const accounts=[1,2,3].map(id=>({id,enabled:true,label:'private-label-'+id}))
const messages=[{role:'system',content:'Base'},{role:'user',content:'Task'}]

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
