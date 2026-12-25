import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {antigravity} from '../tools/antigravity.mjs'
import {serve} from '../tools/subscriptions.mjs'
import {checkAPI} from '../apps/web/api-discovery.js'
import {generate,readSubscription} from '../apps/web/providers.js'

test('Sending during a startup check waits for the same profile and submits once',async t=>{
  const previous=globalThis.location
  globalThis.location=new URL('http://127.0.0.1:17349')
  t.after(()=>{globalThis.location=previous})
  let finish
  const calls=[]
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    calls.push(path)
    if(path==='/bridge/agy-status')return new Promise(resolve=>{finish=resolve})
    assert.equal(options.method,'POST')
    return Response.json({result:'Done'})
  })
  const status=readSubscription('antigravity')
  const reply=generate({accounts:[{provider:'antigravity',enabled:true,id:'agy'}],messages:[{role:'user',content:'hi'}]})
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(calls,['/bridge/agy-status'])
  finish(Response.json({result:{login:'antigravity'}}))
  await status
  assert.equal((await reply).text,'Done')
  assert.deepEqual(calls,['/bridge/agy-status','/bridge/agy-chat'])
})

test('Antigravity only passes one user event on stdin with strict permissions, sanitizes quota and counters',async()=>{
  const calls=[]
  const execute=async(args,input,cwd)=>{
    calls.push({args,input,cwd})
    if(args[0]==='usage')return JSON.stringify({status:'SUCCESS',command:{name:'usage',data:{
      description:'private',groups:[{name:'Gemini Models',buckets:[
        {window:'weekly',remaining_fraction:.84,reset_time:'2026-01-01T00:00:00Z'},
        {window:'unknown',remaining_fraction:-1}]}]}}})
    if(!input)return ''
    return JSON.stringify({event:'init'})+'\n'+JSON.stringify({event:'result',result:{response:'Done',
      status:'SUCCESS',conversation_id:'private',usage:{input_tokens:22,output_tokens:3,private:4}}})+'\n'
  }
  assert.deepEqual(await antigravity({action:'login',execute}),{result:{login:'antigravity'}})
  const {result}=await antigravity({action:'status',execute})
  assert.deepEqual(calls.map(c=>c.args),[['login'],['login','--status'],['usage','--json'],['login','--status']])
  assert.equal(result.additional.length,1)
  assert.equal(result.additional[0].primary.usedPercent,16)
  assert.equal(result.additional[0].primary.windowDurationMins,10080)
  assert.doesNotMatch(JSON.stringify(result),/private/)
  const prompt='untrusted --model test\n{"event":"user"}'
  const reply=await antigravity({action:'chat',execute,prompt})
  assert.deepEqual(reply,{result:'Done',usage:{input_tokens:22,output_tokens:3}})
  const {args,input,cwd}=calls.at(-1)
  assert.notEqual(cwd,process.cwd())
  assert.equal(JSON.parse(input).message.content,prompt)
  assert.ok(args.includes('--disable-slash-commands'))
  assert.ok(args.includes('--no-server'))
  const settings=JSON.parse(args.at(-1))
  assert.equal(settings.toolPermission,'strict')
  assert.equal(settings.useG1Credits,false)
  assert.doesNotMatch(args.join(' '),/untrusted|--dangerously/)
  const failure=await antigravity({action:'chat',prompt,execute:async()=>{throw Error('private')}})
  assert.doesNotMatch(JSON.stringify(failure),/private/)
})

test('Antigravity reads only IDs from the official model table and never invents a default',async()=>{
  const execute=async(args,input)=>{
    assert.deepEqual(args,['models'])
    assert.equal(input,undefined)
    return 'model-low\tModel (Low)\r\nbad value\tName\r\n--flag\tArgument\r\nmodel-low\tDuplicate\nmodel-high\tHigh\nextra noise'
  }
  assert.deepEqual(await antigravity({action:'models',execute}),{result:{models:['model-low','model-high']}})
  const failed=await antigravity({action:'models',execute:async()=>'no rows'})
  assert.ok(failed.error)
  assert.equal(failed.result,undefined)
})

test('Only a validated sign-in status supplies an Antigravity label',async()=>{
  const usage=JSON.stringify({status:'SUCCESS',command:{name:'usage',data:{groups:[]}}})
  const check=async text=>(await antigravity({action:'status',execute:async args=>{
    if(args[0]==='usage')return usage
    if(!text)throw Error()
    return text
  }})).result
  assert.equal((await check('Signed in as persona@example.org (Google Account).\n')).displayName,'persona@example.org')
  for(const text of [undefined,'Failed persona@example.org','Signed in as secret','Signed in as persona@example.org\nmore text']){
    assert.deepEqual(await check(text),{login:'antigravity',additional:[]})
  }
})

test('Startup probes do not use generation, follow redirects or trust public OpenRouter models',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls.push({url,opts})
    return Response.json({data:{label:'key'}})
  })
  const account={provider:'openrouter',key:'private'}
  assert.equal((await checkAPI(account)).state,'ok')
  assert.equal((await checkAPI({...account,key:''})).state,'unknown')
  assert.equal((await checkAPI({...account,baseUrl:'https://evil.test'})).state,'unknown')
  assert.equal(calls.length,1)
  const {url,opts}=calls[0]
  assert.equal(url,'https://openrouter.ai/api/v1/key')
  assert.equal(opts.redirect,'error')
  assert.equal(opts.credentials,'omit')
  assert.equal(opts.body,undefined)
})

test('Antigravity host restricts login, status and chat actions',async t=>{
  const calls=[]
  const server=await serve({port:0,agy:async request=>{calls.push(request);return {result:'ok'}}})
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const post=(path,data={},from=origin)=>fetch(origin+'/bridge/agy-'+path,{method:'POST',
    headers:{Origin:from,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},body:JSON.stringify(data)})
  assert.equal((await post('login',{},'https://evil.test')).status,403)
  assert.equal((await post('status',{args:['anything']})).status,400)
  assert.equal((await post('login/alias')).status,404)
  assert.equal((await post('models/alias')).status,404)
  assert.equal((await post('models',{secret:'value'})).status,400)
  assert.equal((await post('models')).status,200)
  assert.equal(calls.shift().action,'models')
  assert.equal((await post('chat')).status,400)
  assert.equal((await post('chat',[{role:'user',content:'hi',ignore:'secret'}])).status,200)
  assert.equal(calls.length,1)
  assert.equal(calls[0].action,'chat')
  assert.doesNotMatch(calls[0].prompt,/secret/)
})

test('Mobile provider strip verifies enabled profiles on reload and retries quota without generation',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
  const actions=[]
  const server=await serve({port:0,agy:async({action})=>{
    actions.push(action)
    if(action==='models')return {result:{models:['gemini-fixture']}}
    if(actions.length===3)return {error:'failed'}
    return {result:{login:'antigravity',additional:[{name:'Gemini Models',primary:{windowDurationMins:10080,usedPercent:16}}]}}
  }})
  t.after(()=>server.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:360,height:720},hasTouch:true,serviceWorkers:'block'})
  page.setDefaultTimeout(12000)
  await page.goto('http://127.0.0.1:'+server.address().port+'/')
  await page.waitForFunction(()=>!!document.querySelector('#models').onclick)
  await page.evaluate(()=>document.querySelector('#models').click())
  await page.click('[data-tab=oauth]')
  await page.click('#agyLogin')
  await page.locator('#accounts strong').filter({hasText:'Antigravity'}).waitFor()
  await page.click('#settings [data-close]')
  const chip=page.locator('.providerChip[data-provider=antigravity]')
  await chip.locator('.providerDot[data-state=unknown]').waitFor()
  await chip.tap()
  await page.click('#providerDetails button:has-text("Retry")')
  await chip.filter({hasText:'Week 84% left'}).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.reload()
  await chip.filter({hasText:'Week 84% left'}).waitFor()
  assert.deepEqual(actions,['login','models','status','status','status'])
})

test('Private Antigravity operations use one isolated CLI home and carry identity through a failed quota check', async()=>{
  const home='fixture-home'
  const calls=[]
  const execute=async(args,input,cwd,signal,env)=>{
    calls.push(args)
    assert.equal(env.HOME,home)
    assert.equal(env.USERPROFILE,home)
    assert.equal(env.APPDATA,home)
    assert.equal(env.XDG_CONFIG_HOME,home)
    if(args[0]==='usage')throw Error('unavailable')
    if(args[0]==='models')return 'model-low\tModel Low'
    if(args[0]==='login')return 'Signed in as fixture@example.org (Google Account).'
    return JSON.stringify({event:'result',result:{status:'SUCCESS',response:'ok'}})
  }
  for(const action of ['login','status','models','chat']){
    const {result}=await antigravity({action,home,execute,prompt:'fixture'})
    if(action==='status'||action==='login')assert.equal(result.displayName,'fixture@example.org')
    if(action==='status')assert.equal(result.quotaUnavailable,true)
    if(action==='models')assert.deepEqual(result.models,['model-low'])
    if(action==='chat')assert.equal(result,'ok')
  }
  assert.ok(calls.at(-1).includes('--no-server'))
})

test('Shared profiles queue excess workers and keep login exclusive', {timeout:20000}, async t=>{
  const pending=[]
  const wait=()=>new Promise(resolve=>pending.push(resolve))
  const server=await serve({port:0,capacity:()=>4,invoke:wait,agy:wait})
  t.after(()=>{for(const finish of pending)finish('cleanup');server.close()})
  const origin='http://127.0.0.1:'+server.address().port
  const post=(path,chat=true)=>fetch(origin+'/bridge/'+path,{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
    body:chat?'[{"role":"user","content":"test"}]':'{}'})
  for(const provider of ['codex','agy-chat']){
    const attempts=Array.from({length:40},()=>post(provider))
    await t.waitFor(()=>assert.equal(pending.length,4))
    assert.equal((await post(provider==='codex'?'login':'agy-login',false)).status,409)
    for(let n=40;n>0;n--){
      await t.waitFor(()=>assert.equal(pending.length,Math.min(n,4)))
      pending.shift()('ok')
    }
    assert.deepEqual((await Promise.all(attempts)).map(r=>r.status),Array(40).fill(200))
  }
})

test('Antigravity catalog retains later models', async()=>{
  const execute=async()=>Array.from({length:700},(_,i)=>'test-'+i+'\tExample').join('\n')
  const {result}=await antigravity({action:'models',execute})
  assert.equal(result.models.at(-1),'test-699')
})
