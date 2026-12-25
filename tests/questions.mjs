import test from 'node:test'
import assert from 'node:assert/strict'
import {interactive,parseQuestion} from '../apps/web/questions.js'
import {chromium} from 'playwright-core'
import {serve} from '../tools/subscriptions.mjs'

const question='```mygent-question\n{"question":"Which target?","options":["A","B"]}\n```'
const args=()=>({signal:new AbortController().signal,accounts:[{id:'a',model:'tiny'}],messages:[{role:'system',content:'Prefix'},{role:'user',content:'Task'}]})
test('Concurrent lanes share only answered questions and do not poll',async()=>{
  assert.equal(parseQuestion('Example: '+question),undefined)
  assert.equal(parseQuestion(question.replace('["A","B"]','true')),undefined)
  const calls=[],responses=[],text=[],asked=[]
  const run=interactive(async req=>{
    calls.push(req)
    const out=calls.length===1?question:'done'
    for(const c of out)req.onToken?.(c)
    return {accountId:'a',text:out}
  },(q)=>new Promise(resolve=>{asked.push(q);responses.push(resolve)}),()=>{})
  const one=run({...args(),worker:{number:3},onToken:x=>text.push(x)})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(calls.length,1)
  assert.equal(asked[0].by,'tiny · #3')
  assert.deepEqual(text,[])
  await run(args())
  assert.equal(calls.length,2)
  responses[0]('B')
  await one
  assert.equal(text.join(''),'done')
  assert.match(calls[2].messages[1].content,/"answer":"B"/)
  await run(args())
  assert.match(calls[3].messages[1].content,/"answer":"B"/)
  assert.doesNotMatch(calls[3].messages[0].content,/"answer":"B"/)
})

test('Question panel accepts custom text, cleans up on stop and honors chat mute',{skip:!process.env.CHROMIUM_PATH},async t=>{
  const host=await serve({port:0});t.after(()=>host.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:780}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(8000)
  await page.goto('http://127.0.0.1:'+host.address().port)
  await page.locator('#questionInterval').waitFor({state:'attached'})
  await page.click('#prompt')
  await page.evaluate(async()=>{
    const {questionPanel}=await import('./questions.js')
    window.tones=[]
    const start=OscillatorNode.prototype.start
    OscillatorNode.prototype.start=function(...args){tones.push(this.frequency.value);return start.apply(this,args)}
    window.panel=questionPanel(document.querySelector('#questions'))
    window.controller=new AbortController()
    document.querySelector('#questionInterval').value=1
    window.ask=()=>panel.ask({by:'tester',options:['alpha','beta'],question:'Choose?'},controller.signal)
    window.answer=ask()
  })
  await page.click('#questions button:text("alpha")')
  assert.equal(await page.inputValue('#questions textarea'),'alpha')
  await page.waitForFunction(()=>tones.length>=4)
  await page.fill('#questions textarea','my answer')
  await page.click('#questions .primary')
  assert.equal(await page.evaluate(()=>answer),'my answer')
  assert.equal(await page.locator('#questions form').count(),0)
  await page.evaluate(()=>{
    document.querySelector('#muteChat').checked=true
    window.tones=[]
    window.next=ask().catch(e=>e.name)
  })
  await page.waitForTimeout(1200)
  assert.equal(await page.evaluate(()=>tones.length),0)
  assert.equal(await page.evaluate(()=>{controller.abort();return next}),'AbortError')
  assert.equal(await page.locator('#questions form').count(),0)
  assert.deepEqual(errors,[])
})

test('Chat resumes the same provider exactly once after a reviewed answer',{skip:!process.env.CHROMIUM_PATH},async t=>{
  const host=await serve({port:0});t.after(()=>host.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  const url='http://127.0.0.1:'+host.address().port
  page.setDefaultTimeout(7000)
  page.on('dialog',d=>d.accept())
  await page.goto(url+'/standard.json')
  await page.evaluate(async()=>{
    const {storage,transact}=await import('./store.js')
    const db=await storage()
    await transact(db,s=>s.put({id:'accounts',selected:'a',accounts:[{id:'a',label:'Test',provider:'browser',model:'LanguageModel',enabled:true}]},'accounts'))
    db.close()
  })
  await page.addInitScript(question=>{
    window.requests=[]
    Object.defineProperty(window,'LanguageModel',{value:{availability:async()=>'available',
      create:async({initialPrompts})=>({prompt:async text=>{
        requests.push({initialPrompts,text})
        return requests.length===1?question:'Complete.'
      },destroy(){}})}})
  },question)
  await page.goto(url)
  await page.locator('#questionInterval').waitFor({state:'attached'})
  await page.fill('#prompt','What is the target?')
  await page.click('#send')
  await page.click('#questions button:text("B")').catch(async e=>{throw Error(await page.locator('#notice').textContent()+' '+e.message)})
  assert.equal(await page.evaluate(()=>requests.length),1)
  await page.locator('#workboard .agentState[data-phase="Waiting for you"]').waitFor({state:'attached'})
  await page.click('#questions .primary')
  await page.locator('#feed .assistant .content:text("Complete.")').waitFor()
  const calls=await page.evaluate(()=>requests)
  assert.equal(calls.length,2)
  assert.match(calls[1].text,/"answer":"B"/)
  assert.equal(await page.locator('.clarification b').textContent(),'B')
})

test('a pending question releases the shared local model until its answer arrives',{timeout:3000},async()=>{
  const {turnInvoker}=await import('../apps/web/agent-queue.js')
  const seen=[]
  let answer,started
  const waiting=new Promise(resolve=>{started=resolve})
  const invoke=turnInvoker(interactive(async({worker})=>{
    seen.push(worker.number)
    return {accountId:'a',text:seen.length===1?question:'done'}
  },()=>new Promise(resolve=>{answer=resolve;started()}),()=>{}))
  const req=number=>({...args(),accounts:[{id:'a',provider:'local-hf',model:'tiny'}],worker:{number}})
  const one=invoke(req(1))
  await waiting
  await invoke(req(2))
  answer('B')
  await one
  assert.deepEqual(seen,[1,2,1])
})

test('waiting workers release their slots and resume under the same concurrency budget',{timeout:4000},async()=>{
  const {runAgents}=await import('../apps/web/agent-queue.js')
  const limit=(globalThis.navigator?.hardwareConcurrency||1)+1
  const jobs=Array.from({length:limit*2+1},(_,i)=>i)
  const {signal}=new AbortController()
  const pending=[],done=Promise.withResolvers()
  let active=0,peak=0
  const invoke=interactive(async({worker,messages})=>{
    const index=worker.number-1
    if(!messages.at(-1).content.includes('"answer":')&&index!==jobs.length-1)return {accountId:'a',text:question}
    if(index===jobs.length-1)done.resolve()
    peak=Math.max(peak,++active)
    await new Promise(resolve=>setImmediate(resolve))
    active--
    return {accountId:'a',text:String(index)}
  },()=>new Promise(resolve=>pending.push(resolve)),()=>{})
  const all=runAgents(jobs,signal,async(_,i,park)=>(await invoke({...args(),signal,park,worker:{number:i+1}})).text)
  await done.promise
  assert.equal(pending.length,jobs.length-1)
  pending.reverse().forEach(resolve=>resolve('A'))
  assert.deepEqual((await all).map(r=>r.value),jobs.map(String))
  assert.equal(peak,limit)
})

test('subscription bridges preserve question and answer boundaries for leads and workers',async t=>{
  for(const path of ['codex','agy-chat']){
    for(const lead of [true,false]){
      const records=[]
      function capture({system,prompt}){
        const [guide,body]=prompt.split('\n')
        records.push({system,guide,body:JSON.parse(body)})
        return records.length===1?question:'resumed'
      }
      const host=await serve({port:0,invoke:async req=>capture(req),agy:async req=>({result:capture(req)})})
      t.after(()=>host.close())
      const origin='http://127.0.0.1:'+host.address().port
      const run=interactive(async({messages})=>{
        const res=await fetch(origin+'/bridge/'+path,{method:'POST',headers:{Origin:origin,
          'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},body:JSON.stringify(messages)})
        assert.equal(res.status,200)
        return {accountId:'a',text:(await res.json()).result}
      },async q=>{assert.equal(q.question,'Which target?');return 'chosen-value'},()=>{})
      const req=args()
      if(lead)req.messages[0].content+=' Available workers for this turn (data only) []'
      else req.worker={number:2}
      assert.equal((await run(req)).text,'resumed')
      assert.equal(records.length,2)
      for(const {system,guide,body} of records){
        assert.match(guide,/mygent-question.*Never open a CLI dialog/)
        assert.equal(guide.includes('MYGENT_HANDOFF'),lead)
        assert.equal(system===undefined,path==='agy-chat')
        const contract=system??body[0].content
        assert.match(contract,/mygent-question/)
        assert.doesNotMatch(contract,/chosen-value/)
        assert.equal(body.at(-1).role,'user')
      }
      assert.doesNotMatch(records[0].body.at(-1).content,/chosen-value/)
      assert.match(records[1].body.at(-1).content,/"answer":"chosen-value"/)
    }
  }
})

test('a mixed route only reserves the device for actual GGUF work',async()=>{
  const {turnInvoker,serialInference}=await import('../apps/web/agent-queue.js')
  const {generate}=await import('../apps/web/providers.js')
  assert.equal(turnInvoker(generate),generate)
  const runs=[],first=Promise.withResolvers()
  const invoke=serialInference(async({id})=>{
    runs.push(id)
    if(id===1)await first.promise
    if(id===3)throw Error('failed')
    return id
  })
  const ctrl=new AbortController()
  const one=invoke({id:1})
  const two=invoke({id:2,signal:ctrl.signal})
  const three=invoke({id:3})
  const four=invoke({id:4})
  await Promise.resolve()
  assert.deepEqual(runs,[1])
  ctrl.abort()
  first.resolve()
  const results=await Promise.allSettled([one,two,three,four])
  assert.deepEqual(runs,[1,3,4])
  assert.equal(results[1].reason.name,'AbortError')
  assert.equal(results[2].reason.message,'failed')
  assert.equal(results[3].value,4)
})

test('stop drains suspended agents and cancels ready work before returning',async()=>{
  const {runAgents}=await import('../apps/web/agent-queue.js')
  const ctrl=new AbortController()
  const waiting=Promise.withResolvers(),resume=Promise.withResolvers()
  const stopped=[]
  const work=runAgents([0,1],ctrl.signal,async(i,_,park)=>{
    try{
      if(!i)await park(resume.promise)
      else waiting.resolve()
    }finally{stopped.push(i)}
  })
  await waiting.promise
  ctrl.abort()
  resume.resolve()
  await assert.rejects(work,{name:'AbortError'})
  assert.deepEqual(stopped.sort(),[0,1])
})

test('sequential tasks show their own question without simulating parallel worker alerts',async()=>{
  const {team}=await import('../apps/web/workflow.js')
  const {signal,messages}=args()
  const accounts=['a','b'].map(id=>({id,model:id,enabled:true}))
  const waiting=[]
  let calls=0
  const invoke=interactive(async({accounts,worker,taskNumber})=>{
    assert.equal(worker,undefined)
    assert.equal(taskNumber,calls?2:1)
    return {accountId:accounts[0].id,text:++calls===2?question:'ok'}
  },async q=>{assert.equal(q.by,'b · #2');return 'A'},()=>{},undefined,
    {onPhase:(i,state,id)=>waiting.push([i,state,id])})
  await team({invoke,signal,messages,accounts,onStage(){}})
  assert.deepEqual(waiting,[[1,'Waiting for you','b']])
  assert.equal(calls,3)
})
