import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright-core'
import {serve} from '../tools/subscriptions.mjs'
import {createCopilot} from '../tools/copilot/index.mjs'
import {claudePlugin} from '../tools/claude.mjs'
import {checkAPI,modelMetadata} from '../apps/web/api-discovery.js'

test('Claude plugin accepts only fixed actions and keeps account details in the CLI',async t=>{
  const calls=[]
  const claude=({action})=>claudePlugin({action,execute:async kind=>{
    calls.push(kind)
    return JSON.stringify({loggedIn:true,subscriptionType:'pro',email:'private@example.org',token:'private'})
  }})
  const host=await serve({port:0,claude})
  t.after(()=>host.close())
  const origin='http://127.0.0.1:'+host.address().port
  const post=(path,body={})=>fetch(origin+'/bridge/claude-'+path,{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},body:JSON.stringify(body)})
  assert.equal((await post('open',{args:['bad']})).status,400)
  assert.equal((await post('chat')).status,404)
  assert.deepEqual(await (await post('status')).json(),{result:{loggedIn:true,plan:'pro'}})
  assert.deepEqual(await (await post('open')).json(),{result:{opened:true}})
  assert.deepEqual(calls,['status','open'])
})

test('Live HF limits use the smallest reported active provider window and respect reasoning levels',()=>{
  const m=modelMetadata({architecture:{input_modalities:['image','text']},reasoning:{supported_efforts:['high','none']},
    providers:[{status:'dead',context_length:99},{status:'live',context_length:4000,max_completion_tokens:1024},{status:'live',context_length:3000,max_completion_tokens:2048}]})
  assert.equal(m.maxInput,3000)
  assert.equal(m.maxOutput,1024)
  assert.deepEqual(m.reasoningLevels,['off','high'])
  assert.deepEqual(m.modalities,['text','image'])
})

test('OpenRouter reports only verified key limits and HF checks authenticated identity instead of a public model list',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    calls.push(url)
    assert.equal(opts.redirect,'error')
    assert.equal(opts.headers.Authorization,'Bearer ephemeral')
    return Response.json({preferred_username:'sample',data:{label:'private label',limit:40,limit_remaining:10,limit_reset:'weekly'}})
  })
  const r=await checkAPI({provider:'openrouter',key:'ephemeral'})
  assert.equal(r.windows[0].compact,'weekly 75%')
  assert.doesNotMatch(JSON.stringify(r),/private label/)
  assert.match((await checkAPI({provider:'huggingface',oauth:true,key:'ephemeral'})).message,/sample/)
  assert.deepEqual(calls,['https://openrouter.ai/api/v1/key','https://huggingface.co/oauth/userinfo'])
})

test('Subscription host lists authorized Copilot models with no session or generation',async t=>{
  const copilot=createCopilot(async()=>({
    start:async()=>{},stop:async()=>{},
    getAuthStatus:async()=>({authType:'user',isAuthenticated:true}),
    listModels:async()=>[{id:'example-1',name:'private'},{id:'test',policy:{state:'disabled'}},{id:'%'}]
  }))
  const host=await serve({port:0,copilot})
  t.after(()=>host.close())
  const origin='http://127.0.0.1:'+host.address().port
  const post=path=>fetch(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},body:'{}'})
  assert.deepEqual(await (await post('/bridge/copilot-models')).json(),{result:{models:['example-1']}})
  assert.equal((await post('/bridge/copilot-models/other')).status,404)
})

test('HF sign-in binds a one-time PKCE callback, keeps secrets out of storage and lists both API and CLI models',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const host=await serve({port:0,profiles:new Map([['work',null]]),invoke:async({listModels})=>{
      assert.equal(listModels,true)
      return {models:['test-codex']}
    }})
    t.after(()=>host.close())
    const base='http://127.0.0.1:'+host.address().port
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage({serviceWorkers:'block'})
    page.setDefaultTimeout(15000)
    let callback,challenge,requests=0
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url())
      if(url.origin===base){
        if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:
          "import {initAccounts} from './accounts.js';window.route=initAccounts(null,s=>window.saved=structuredClone(s));"})
        if(url.pathname==='/workspace.js')return route.fulfill({contentType:'text/javascript',body:''})
        return route.continue()
      }
      if(url.origin==='https://huggingface.co'&&url.pathname==='/oauth/authorize'){
        const params=url.searchParams
        assert.equal(params.get('code_challenge_method'),'S256')
        assert.equal(params.get('client_id'),'https://clawz1n1n.github.io/Mygent/huggingface-oauth.json')
        assert.equal(params.get('redirect_uri'),base+'/')
        challenge=params.get('code_challenge')
        callback=base+'/?state='+params.get('state')+'&code=single-use'
        return route.fulfill({contentType:'text/html',body:'<a href="'+callback+'">Approve</a>'})
      }
      if(url.origin==='https://huggingface.co'&&url.pathname==='/oauth/token'){
        requests++
        const data=new URLSearchParams(req.postData())
        assert.equal(data.get('code'),'single-use')
        assert.equal(createHash('sha256').update(data.get('code_verifier')).digest('base64url'),challenge)
        return route.fulfill({json:{access_token:'hf_synthetic',token_type:'Bearer'}})
      }
      if(url.href==='https://router.huggingface.co/v1/models'){
        assert.equal(req.headers().authorization,'Bearer hf_synthetic')
        return route.fulfill({json:{data:[{id:'org/model'}]}})
      }
      return route.abort()
    })
    await page.goto(base)
    await page.click('#models')
    await page.click('[data-tab=oauth]')
    await page.click('#hfLogin')
    await page.getByText('Approve').click()
    await page.click('#fetchModels')
    assert.equal(await page.inputValue('#secret'),'')
    await page.getByText('Select all',{exact:true}).click()
    await page.click('#addCheckedModels')
    assert.equal(await page.evaluate(()=>window.route()[0].key),'hf_synthetic')
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([window.saved,localStorage,sessionStorage])),/hf_synthetic|single-use/)
    assert.equal(await page.isVisible('#add'),false)
    await page.click('#discoverProfiles')
    await page.selectOption('[aria-label="ChatGPT CLI profile"]','work')
    await page.click('#codexConfigure')
    await page.click('#fetchModels')
    await page.getByText('Select all',{exact:true}).click()
    await page.click('#addCheckedModels')
    assert.deepEqual(await page.evaluate(()=>[window.route()[0].model,window.route()[0].cliProfile]),['test-codex','work'])
    await page.goto(callback)
    await page.locator('#oauthOptions').getByText(/sign-in failed/).waitFor()
    assert.equal(requests,1)
    assert.equal(page.url(),base+'/')
  })
