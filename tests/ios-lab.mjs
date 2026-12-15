import test from 'node:test'
import assert from 'node:assert/strict'
import {runner,serve} from '../apps/ios/lab.mjs'

const bundleId='local.mygent.app',origin='http://127.0.0.1:17350'

function fixture(){
  const calls=[]
  const state={id:null,bundleId,matches:[{'element-6066-11e4-a52e-4f735466cecf':'A-12'}]}
  async function send(url,options){
    assert.equal(new URL(url).origin,'http://127.0.0.1:8100')
    assert.equal(options.redirect,'error')
    const path=new URL(url).pathname
    const body=options.body&&JSON.parse(options.body)
    const command=options.method+' '+path
    calls.push(command)
    let value=null
    switch(command){
      case 'GET /status':
        value={os:{name:'iOS',version:'18.2'},ready:true}
        break
      case 'POST /session':
        assert.deepEqual(body.capabilities.alwaysMatch,{bundleId,forceAppLaunch:false,shouldTerminateApp:false})
        state.id='B-13'
        value={sessionId:state.id}
        break
      case 'DELETE /session/B-13':state.id=null;break
      case 'GET /session/B-13/wda/activeAppInfo':value={bundleId:state.bundleId};break
      case 'POST /session/B-13/elements':
        assert.deepEqual(body,{using:'accessibility id',value:'continueButton'})
        value=state.matches
        if(state.switchOnFind)state.bundleId='com.other.app'
        break
      case 'POST /session/B-13/element/A-12/click':break
      case 'POST /session/B-13/appium/settings':assert.equal(body.settings.screenshotQuality,0);break
      case 'GET /session/B-13/screenshot':
        value='iVBORw0KGgo='
        if(state.switchOnCapture)state.bundleId='com.other.app'
        break
      default:assert.fail(command)
    }
    return Response.json({sessionId:state.id,value})
  }
  return {state,calls,send,run:runner(bundleId,send)}
}

test('WDA starts one scoped session, finds one match, taps once, previews PNG and ends',async()=>{
  const {run,calls}=fixture()
  assert.equal((await run({op:'status'})).active,false)
  assert.equal((await run({op:'start',bundleId:'other.app'})).active,true)
  await run({op:'find',element:'continueButton'})
  await run({op:'tap',element:'continueButton'})
  assert.equal(calls.filter(call=>call.endsWith('/click')).length,1)
  assert.equal((await run({op:'capture'})).png,'iVBORw0KGgo=')
  assert.equal((await run({op:'end'})).active,false)
  await assert.rejects(run({op:'capture'}),/Start a test/)
})

test('refuses foreign sessions, ambiguous or invalid elements and foreground changes',async()=>{
  const {state,calls,run}=fixture()
  state.id='another'
  await assert.rejects(run({op:'start'}),/Another test/)
  assert.deepEqual(calls,['GET /status'])
  state.id=null
  await run({op:'start'})
  const tap=()=>run({op:'tap',element:'continueButton'})
  state.matches=[]
  await assert.rejects(tap(),/exactly one/)
  state.matches=[{ELEMENT:'../../other'}]
  await assert.rejects(tap(),/Invalid element/)
  state.matches=[{ELEMENT:'A-12'}]
  state.switchOnFind=true
  await assert.rejects(tap(),/foreground/)
  assert.ok(!calls.some(call=>call.endsWith('/click')))
  state.bundleId=bundleId
  state.switchOnCapture=true
  await assert.rejects(run({op:'capture'}),/foreground/)
  state.id='replacement'
  await assert.rejects(run({op:'end'}),/Another test/)
  assert.ok(!calls.some(call=>call.startsWith('DELETE')))
})

test('loopback helper enforces token, origin and strict commands before WDA',async t=>{
  const {send,calls}=fixture()
  await assert.rejects(serve({bundleId,origin:'https://remote.test',port:0}),/local Mygent/)
  assert.throws(()=>runner('com.apple.Preferences'),/your own/)
  const {server,token}=await serve({bundleId,origin,send,port:0})
  t.after(()=>server.close())
  assert.equal(server.address().address,'127.0.0.1')
  const endpoint='http://127.0.0.1:'+server.address().port+'/test'
  const post=(headers={},op='status')=>fetch(endpoint,{method:'POST',body:JSON.stringify({op}),
    headers:{authorization:'Bearer '+token,origin,'content-type':'application/json',...headers}})
  assert.equal((await post({origin:'http://localhost:9000'})).status,403)
  assert.equal((await post({authorization:''})).status,403)
  assert.equal((await post({},'/url')).status,400)
  assert.deepEqual(calls,[])
  const result=await post()
  assert.equal(result.headers.get('access-control-allow-origin'),origin)
  assert.deepEqual(await result.json(),{bundleId,active:false,system:'iOS 18.2'})
})
