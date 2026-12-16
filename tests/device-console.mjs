import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {parsePlan} from '../apps/web/device-plan.js'
import {summarizeQuota} from '../tools/copilot/index.mjs'

test('a device plan uses the current capability snapshot and preserves order',()=>{
  const devices=[
    {id:1,name:'Linux',tools:['device','desktopCheck']},
    {id:2,name:'Phone',tools:['iosCheck']}
  ]
  const steps=[{device:1,tool:'desktopCheck',query:'Check the window'},{device:2,tool:'iosCheck',query:'Check the navigation'}]
  const plan=steps=>parsePlan(JSON.stringify({steps}),devices)
  assert.deepEqual(plan(steps),steps)
  assert.equal(plan([...steps,{device:3,tool:'device'}]),null)
  assert.equal(plan([{...steps[0],device:2}]),null)
  assert.equal(plan([{...steps[0],tool:'constructor'}]),null)
  assert.equal(plan(Array(9).fill(steps[1])),null)
  assert.equal(parsePlan('{"blocked":true,"steps":[]}',devices),null)
  assert.deepEqual(parsePlan('{"device":0}',devices),[])
})

test('subscription status does not invent an unlimited quota percentage',()=>{
  const auth={isAuthenticated:true,authType:'user',login:'octo'}
  const result=summarizeQuota(auth,{quotaSnapshots:{
    extra:{remainingPercentage:72.5},other:{isUnlimitedEntitlement:true,remainingPercentage:100}
  }})
  assert.equal(result.additional.length,1)
  assert.equal(result.additional[0].primary.usedPercent,27.5)
  assert.equal(result.username,'octo')
})

const url=process.env.MYGENT_TEST_URL
async function open(t){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.goto(url)
  await page.waitForFunction(()=>!!document.querySelector('#composer').onsubmit)
  return page
}

test('a controller stops the current worker without stopping the main turn',{skip:!url},async t=>{
  const p=await open(t)
  await p.evaluate(async()=>{
    const live=await import('./live.js')
    const links=[],packets=[[],[],[]]
    const controller=new AbortController()
    for(let i=0;i<3;i++){
      const link=live.attachLink({name:'Local pairing '+i,send:async packet=>packets[i].push(packet)})
      links.push(link)
      await link.receive({v:1,type:'hello',name:['Linux','iPhone','Tablet'][i],tools:i===2?[]:['device']})
    }
    live.beginTurn({...live.liveAudience(),planning:true},{id:'test'},'Check both platforms',controller)
    const messages=[{role:'system',content:''},{role:'user',content:'Check both platforms'}]
    const done=live.chooseStep({messages,signal:controller.signal,invoke:async()=>({
      text:JSON.stringify({steps:[{device:1,tool:'device'},{device:2,tool:'device'}]})
    })})
    window.fixture={links,packets,controller,live,done,messages}
  })
  await p.getByText('Start steps',{exact:true}).click()
  await p.waitForFunction(()=>window.fixture.packets[0].some(p=>p.type==='step'))
  assert.equal(await p.locator('#turnConsole [data-turn-action=worker]').innerText(),'Stop on Linux')
  const outcome=await p.evaluate(async()=>{
    const {links,packets,controller,done,messages,live}=window.fixture
    const progress=packets[2].findLast(p=>p.type==='progress')
    const stop={type:'stop-request',v:1,id:progress.id,chat:progress.chat,scope:'worker',step:progress.step}
    await links[2].receive({...stop,step:'f'.repeat(32)})
    await links[1].receive(stop)
    const ignored=!packets[0].some(p=>p.type==='cancel-step')
    await links[2].receive(stop)
    const cancelled=packets[0].some(p=>p.type==='cancel-step'&&p.id===stop.step)
    await links[0].receive({v:1,type:'step-stopped',id:stop.step})
    await links[0].receive({v:1,type:'result',id:stop.step,output:'stale result'})
    await done
    const running=!controller.signal.aborted
    await links[2].receive({...stop,scope:'main'})
    const ended=controller.signal.aborted
    live.finishTurn(false,'')
    for(const l of links)l.close()
    return {ignored,cancelled,running,ended,messages,second:packets[1].some(p=>p.type==='step')}
  })
  assert.deepEqual({...outcome,messages:null},{ignored:true,cancelled:true,running:true,ended:true,second:false,messages:null})
  assert.match(outcome.messages[0].content,/Reassess/)
  assert.doesNotMatch(JSON.stringify(outcome.messages),/stale result/)
  assert.equal(await p.locator('#turnConsole button').count(),0)
})

test('closing the observer notice keeps both stop controls available',{skip:!url},async t=>{
  const p=await open(t)
  await p.evaluate(async()=>{
    const {attachLink}=await import('./live.js')
    const packets=[]
    const link=attachLink({name:'Verified',send:async p=>packets.push(p)})
    const update={type:'progress',v:1,control:true,phase:'step',id:'1'.repeat(32),step:'2'.repeat(32),
      chat:'3'.repeat(32),status:'Checking',worker:'Workstation',text:''}
    await link.receive({v:1,type:'hello',name:'Phone',tools:[],prompts:true})
    await link.receive(update)
    window.fixture={link,update,packets}
  })
  await p.locator('#taskDock button').click()
  await p.locator('#turnConsole [data-turn-action=worker]').click()
  await p.locator('#turnConsole [data-turn-action=main]').click()
  assert.deepEqual(await p.evaluate(()=>window.fixture.packets.filter(p=>p.type==='stop-request').map(p=>p.scope)),['worker','main'])
  await p.evaluate(async()=>{
    const {link,update}=window.fixture
    await link.receive({...update,done:true})
    link.close()
  })
  assert.equal(await p.locator('#turnConsole button').count(),0)
})

test('drafts preserve text and mode but never enter a profile snapshot',{skip:!url},async t=>{
  const p=await open(t)
  const text='Private unsent note 743'
  await p.selectOption('#mode','plugin')
  await p.fill('#prompt',text)
  await p.reload()
  await p.waitForFunction(()=>!!document.querySelector('#composer').onsubmit)
  assert.equal(await p.inputValue('#prompt'),text)
  assert.equal(await p.inputValue('#mode'),'plugin')
  const snapshot=await p.evaluate(async()=>JSON.stringify(await (await import('./profile-sync.js')).snapshotProfile()))
  assert.ok(!snapshot.includes(text))
  await p.fill('#prompt','')
  await p.reload()
  await p.waitForFunction(()=>!!document.querySelector('#composer').onsubmit)
  assert.equal(await p.inputValue('#prompt'),'')
})
