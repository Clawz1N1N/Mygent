import test from 'node:test'
import assert from 'node:assert/strict'
import {runner,serve} from '../apps/ios/lab.mjs'
import {guestFromLink,localGuest,readGuestShortcuts} from '../apps/web/ios-lab.js'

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
      case 'DELETE /session/B-13':if(!state.stuck)state.id=null;break
      case 'GET /session/B-13/wda/activeAppInfo':value={bundleId:state.bundleId};break
      case 'POST /session/B-13/elements':
        if(body.value==='nextView'){
          value=state.delayed?[]:[{ELEMENT:'B-42'}]
          state.delayed=false
          break
        }
        assert.deepEqual(body,{using:'accessibility id',value:'continueButton'})
        value=state.matches
        if(state.switchOnFind)state.bundleId='com.other.app'
        break
      case 'POST /session/B-13/element/A-12/click':
        state.afterTap?.()
        break
      case 'GET /session/B-13/element/A-12/rect':
        value=state.rect?.()??{x:3,y:4,width:12,height:16}
        break
      case 'GET /session/B-13/element/A-12/displayed':value=!state.hidden;break
      case 'GET /session/B-13/element/B-42/displayed':
        value=true
        if(state.switchOnVerify)state.bundleId='com.other.app'
        break
      case 'GET /session/B-13/element/B-42/enabled':value=true;break
      case 'GET /session/B-13/element/A-12/enabled':value=!!state.enabled;break
      case 'GET /session/B-13/element/A-12/selected':value=state.selected??true;break
      case 'GET /session/B-13/element/A-12/attribute/value':
        value=state.switchValue
        break
      case 'GET /session/B-13/element/A-12/name':
        value=state.fieldType??'XCUIElementTypeTextField'
        if(state.switchOnName)state.bundleId='com.other.app'
        break
      case 'POST /session/B-13/element/A-12/value':
        assert.deepEqual(body,{text:'Hello'})
        break
      case 'POST /session/B-13/wda/element/A-12/swipe':
        assert.deepEqual(body,{direction:'left'})
        break
      case 'POST /session/B-13/wda/element/A-12/doubleTap':
      case 'POST /session/B-13/wda/element/A-12/twoFingerTap':
      case 'POST /session/B-13/wda/element/A-12/touchAndHold':
        assert.deepEqual(body,path.endsWith('/touchAndHold')?{duration:0.8}:{})
        state.afterTap?.()
        break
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

test('Guest shortcut updates preserve other containers and reject stale or partial snapshots',()=>{
  let data=null
  const store={getItem:()=>data,setItem:(_,value)=>{data=value}}
  const initial=readGuestShortcuts(store)
  const entries=Array.from({length:80},(_,i)=>localGuest('Тест.app','Робота '+i))
  const current=initial.commit(entries)
  assert.deepEqual(current.saved,entries)
  assert.throws(()=>initial.commit([]),/changed/)
  assert.deepEqual(current.commit(entries.slice(1)).saved,entries.slice(1))
  data=JSON.stringify([null,...entries])
  const damaged=readGuestShortcuts(store)
  assert.deepEqual(damaged.saved,entries)
  assert.throws(()=>damaged.commit([]),/Unreadable/)
  assert.equal(JSON.parse(data).length,81)
})

test('only accepts typed LiveContainer launch links without URL forwarding',()=>{
  assert.deepEqual(localGuest('My Test.app','Guest 1'),{name:'My Test.app',container:'Guest 1'})
  const multi={name:'Застосунок 1.app',container:'仕事用'}
  assert.deepEqual(localGuest(multi.name,multi.container),multi)
  assert.deepEqual(localGuest('名'.repeat(41)+'.app').name,'名'.repeat(41)+'.app')
  for(const bad of ['名'.repeat(42)+'.app','Фото\u202e.app','A+B.app','A\n.app','../bad.app','Folder/Test.app','Demo.app&open-url=http://example.org','Demo.app?cmd=1'])
    assert.throws(()=>localGuest(bad))
  assert.throws(()=>localGuest('A.app','../folder'))
  const base='livecontainer://livecontainer-launch?bundle-name=My%20Test.app'
  assert.deepEqual(guestFromLink(base),{name:'My Test.app',container:''})
  assert.deepEqual(guestFromLink(base+'&container-folder-name=A_1'),{name:'My Test.app',container:'A_1'})
  for(const url of [base.replace('launch','install'),base+'&open-url=b',base+'&container-folder-name=..%2Fguest',
    base+'&bundle-name=B.app',base+'#',base+'#x',base.replace('%20','+'),base.replace('My','..%2FMy'),base.replace('livecontainer:','https:')]){
    assert.throws(()=>guestFromLink(url))
  }
})

test('WDA waits for the expected view without replaying taps or trusting another foreground app',async()=>{
  const {run,calls,state}=fixture()
  await run({op:'start'})
  const tap={op:'tap',element:'continueButton',expected:'nextView'}
  await assert.rejects(run({...tap,expected:'bad\nname'}),/Invalid expected/)
  state.delayed=true
  assert.equal((await run(tap)).verified,true)
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,1)
  assert.equal(calls.filter(c=>c.endsWith('/elements')).length,3)
  state.switchOnVerify=true
  await assert.rejects(run(tap),/uncertain/)
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,2)
})

test('WDA reviewed checks support enabled, disabled, selected and never mutate controls',async()=>{
  const {run,calls}=fixture()
  await run({op:'start'})
  const checks=['enabled','disabled','selected'].map(expect=>({element:'continueButton',expect}))
  const report=await run({op:'check',checks})
  assert.deepEqual(report.passed,[false,true,true])
  assert.ok(!calls.some(call=>call.endsWith('/click')))
  await assert.rejects(run({op:'check',checks,expected:'nextView'}),/Invalid expected/)
})

const tap={element:'continueButton',expect:'tap'}
const visible={element:'nextView',expect:'visible'}
const plan={op:'batch',checks:[tap,visible]}
test('native switches use WDA type and binary value, not selection. Repeated requests do not toggle twice',async()=>{
  const {run,calls,state}=fixture()
  await run({op:'start'})
  state.enabled=true
  state.fieldType='XCUIElementTypeSwitch'
  state.switchValue='0'
  state.afterTap=()=>{state.switchValue=state.switchValue==='1'?'0':'1'}
  const turnOn={...tap,expect:'turnOn'},on={...tap,expect:'on'}
  const turnOff={...tap,expect:'turnOff'},off={...tap,expect:'off'}
  for(const checks of [[turnOn,visible],[turnOn,off],[turnOff,{...off,element:'nextView'}]]){
    await assert.rejects(run({op:'batch',checks}),/Invalid batch/)
  }
  const checks=[turnOn,on,turnOn,on,turnOff,off,turnOff,off]
  assert.deepEqual((await run({op:'batch',checks})).passed,checks.map(()=>true))
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,2)
  assert.equal(calls.filter(c=>c.endsWith('/selected')).length,0)
  assert.equal(calls.filter(c=>c.endsWith('/attribute/value')).length,8)
})

test('switch checks reject text fields, unexpected values and loss of foreground before input',async()=>{
  const {run,calls,state}=fixture()
  await run({op:'start'})
  state.enabled=true
  const batch={op:'batch',checks:['turnOn','on'].map(expect=>({...tap,expect}))}
  await assert.rejects(run(batch),/Expected a native iOS switch/)
  assert.ok(!calls.some(c=>c.endsWith('/attribute/value')))
  state.fieldType='XCUIElementTypeSwitch'
  for(const invalid of [null,0,false,'yes','off']){
    state.switchValue=invalid
    await assert.rejects(run(batch),/Invalid iOS switch state/)
  }
  state.switchOnName=true
  state.switchValue='0'
  const reads=calls.filter(c=>c.endsWith('/attribute/value')).length
  await assert.rejects(run(batch),/foreground/)
  assert.equal(calls.filter(c=>c.endsWith('/attribute/value')).length,reads)
  assert.ok(!calls.some(c=>c.endsWith('/click')))
})

test('a replacement reusing the accessibility ID cannot confirm a switch or selection change',async()=>{
  for(const commands of [['turnOn','on'],['select','selected']]){
    const {run,calls,state}=fixture()
    await run({op:'start'})
    state.enabled=true
    state.selected=false
    state.fieldType='XCUIElementTypeSwitch'
    state.switchValue='0'
    state.afterTap=()=>{state.matches=[{ELEMENT:'B-42'}]}
    await assert.rejects(run({op:'batch',checks:commands.map(expect=>({...tap,expect}))}),/Control changed during state verification/)
    assert.equal(calls.filter(c=>c.endsWith('/click')).length,1)
  }
})

test('selection changes at most once and always verifies the same control',async()=>{
  const {run,calls,state}=fixture()
  await run({op:'start'})
  state.enabled=true
  state.selected=false
  state.afterTap=()=>{state.selected=!state.selected}
  const select={...tap,expect:'select'},selected={...tap,expect:'selected'}
  const deselect={...tap,expect:'deselect'},unselected={...tap,expect:'unselected'}
  for(const checks of [[select,visible],[deselect,selected],[select,{...selected,element:'nextView'}]]){
    await assert.rejects(run({op:'batch',checks}),/Invalid batch/)
  }
  const checks=[select,selected,select,selected,deselect,unselected,deselect,unselected]
  assert.deepEqual((await run({op:'batch',checks})).passed,checks.map(()=>true))
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,2)
  assert.equal(calls.filter(c=>c.endsWith('/selected')).length,8)
  assert.equal(state.selected,false)
  await run({op:'end'})
})


test('Ready checks stability and revalidates before a gesture, without replay',async()=>{
  const {run,calls,state}=fixture()
  await run({op:'start'})
  state.enabled=true
  state.selected=false
  const ready={...tap,expect:'ready'}
  state.afterTap=()=>{state.hidden=true}
  const result=await run({op:'batch',checks:[ready,tap,...['unselected','hidden','gone'].map(expect=>({...tap,expect}))]})
  assert.deepEqual(result.passed,[true,true,true,true,true])
  assert.ok(result.times[0]>=96)
  assert.ok(calls.filter(c=>c.endsWith('/rect')).length>=3)
  state.hidden=false
  state.rect=()=>({x:0,y:0,width:0,height:12})
  await assert.rejects(run({op:'batch',checks:[ready,tap,visible]}),/Invalid control bounds/)
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,1)
  await run({op:'end'})
})

test('A changed frame after ready cancels the tap before sending input',async t=>{
  const {run,calls,state}=fixture()
  await run({op:'start'})
  state.enabled=true
  let clock=0,reads=0
  t.mock.method(performance,'now',()=>clock)
  state.rect=()=>{
    clock+=120
    return {x:++reads===3?6:4,y:0,width:12,height:12}
  }
  await assert.rejects(run({op:'batch',checks:[{...tap,expect:'ready'},tap,visible]}),/Control changed/)
  assert.equal(reads,3)
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,0)
  await run({op:'end'})
})

test('A WDA batch uses one target session, repeats only observations and reports elapsed time',async()=>{
  const {run,calls,state}=fixture()
  await run({op:'start'})
  state.enabled=true
  state.delayed=true
  const before=calls.length
  const result=await run(plan)
  assert.equal(calls.slice(before).filter(c=>c.endsWith('/wda/activeAppInfo')).length,6)
  assert.deepEqual(result.passed,[true,true])
  assert.equal(result.times.length,2)
  assert.ok(result.times.every(t=>Number.isSafeInteger(t)&&t>=0))
  assert.equal(calls.filter(c=>c.endsWith('/elements')).length,3)
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,1)
  assert.equal(calls.filter(c=>c==='POST /session').length,1)
  assert.equal(calls.filter(c=>c.endsWith('/screenshot')).length,0)
  await run({op:'end'})
})

for(const [expect,route] of [['doubleTap','doubleTap'],['twoFingerTap','twoFingerTap'],['longPress','touchAndHold']]){
  test(expect+' sends one scoped gesture, even with delayed observations, and never retries lost input',async()=>{
    const {run,calls,state}=fixture()
    const gesture={...tap,expect}
    for(const checks of [[gesture,tap,visible],[visible,gesture],[{...gesture,duration:9},visible]]){
      await assert.rejects(run({op:'batch',checks}),/Invalid batch/)
    }
    assert.deepEqual(calls,[])
    await run({op:'start'})
    await assert.rejects(run({op:'check',checks:[gesture]}),/Invalid assertions/)
    const batch=()=>run({op:'batch',checks:[gesture,visible]})
    const sent=()=>calls.filter(c=>c==='POST /session/B-13/wda/element/A-12/'+route).length
    assert.deepEqual((await batch()).passed,[false])
    assert.equal(sent(),0)
    state.enabled=true
    state.delayed=true
    assert.deepEqual((await batch()).passed,[true,true])
    assert.equal(sent(),1)
    state.afterTap=()=>{state.bundleId='com.other.app'}
    await assert.rejects(batch(),/foreground/)
    assert.equal(sent(),2)
    assert.equal(calls.filter(c=>c.endsWith('/click')).length,0)
    state.bundleId=bundleId
    await run({op:'end'})
  })
}

test('Reviewed element swipe runs once and must be followed by a read-only check',async()=>{
  const {run,calls,state}=fixture()
  const swipe={...tap,expect:'swipeLeft'}
  for(const checks of [[swipe,tap,visible],[tap,swipe,visible],[visible,swipe],[{...swipe,expect:'swipeOther'},visible]]){
    await assert.rejects(run({op:'batch',checks}),/Invalid batch/)
  }
  await run({op:'start'})
  await assert.rejects(run({op:'check',checks:[swipe,visible]}),/Invalid assertions/)
  state.enabled=true
  state.delayed=true
  assert.deepEqual((await run({op:'batch',checks:[swipe,visible]})).passed,[true,true])
  assert.equal(calls.filter(c=>c.endsWith('/swipe')).length,1)
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,0)
  await run({op:'end'})
})

test('The browser lab offers native gestures, requires assertions and reviews the target before a batch',
  {skip:!process.env.CHROMIUM_PATH,timeout:25000},async t=>{
    const {chromium}=await import('playwright-core')
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage()
    page.setDefaultTimeout(4000)
    const {run,calls,state}=fixture()
    state.enabled=true
    const confirmations=[]
    page.on('dialog',async dialog=>{confirmations.push(dialog.message());await dialog.accept()})
    await page.route('**/*',async route=>{
      const request=route.request()
      if(request.url()===origin+'/')
        return route.fulfill({contentType:'text/html',body:'<main></main>'})
      if(request.url()===origin+'/ios-lab.js')
        return route.fulfill({contentType:'text/javascript',path:'apps/web/ios-lab.js'})
      if(request.url()!=='http://127.0.0.1:17351/test')return route.abort()
      const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'Authorization, Content-Type'}
      if(request.method()==='OPTIONS')return route.fulfill({headers,status:204})
      return route.fulfill({headers,json:await run(request.postDataJSON())})
    })
    await page.goto(origin)
    await page.evaluate(async()=>{(await import('/ios-lab.js')).mountIosLab(document.querySelector('main'))})
    const click=name=>page.getByRole('button',{name,exact:true}).click()
    await page.getByPlaceholder('One local helper only').fill('a'.repeat(48))
    await click('Check runner')
    await click('Start test')
    await click('Run fast batch')
    const dialog=page.locator('dialog[open]')
    await dialog.locator('input').first().fill(tap.element)
    await dialog.locator('input').last().fill(visible.element)
    const first=dialog.locator('select').first()
    for(const op of ['twoFingerTap','doubleTap','longPress'])await first.selectOption(op)
    await dialog.locator('select').last().selectOption('tap')
    await click('Run checks')
    assert.match(await dialog.locator('output').innerText(),/gesture/)
    assert.ok(!calls.some(c=>c.endsWith('/touchAndHold')))
    await dialog.locator('select').last().selectOption('visible')
    await click('Run checks')
    await page.locator('main output').filter({hasText:'longPress continueButton'}).waitFor()
    assert.match(confirmations.at(-1),/local\.mygent\.app.+longPress.+continueButton/s)
    assert.equal(calls.filter(c=>c.endsWith('/touchAndHold')).length,1)
    await click('End test')
    await page.locator('main output').filter({hasText:'Test ended'}).waitFor()
  })

test('Batch validates every step before starting, including checks after taps',async()=>{
  const {run,calls}=fixture()
  for(const checks of [[],[tap],[tap,tap,visible],[tap,visible,tap],Array(500).fill(visible),
    [tap,{...visible,expect:'type'}],[tap,{...visible,element:'secret\n'}],[tap,{...visible,text:'hidden'}]]){
    await assert.rejects(run({op:'batch',checks}),/Invalid batch/)
  }
  assert.deepEqual(calls,[])
})

test('A single reviewed WDA session runs longer observation plans without replaying actions',async()=>{
  const {run,calls}=fixture()
  await run({op:'start'})
  const checks=Array(32).fill(visible)
  const result=await run({op:'batch',checks})
  assert.deepEqual(result.passed,checks.map(()=>true))
  assert.equal(result.times.length,checks.length)
  assert.equal(calls.filter(c=>c==='POST /session').length,1)
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,0)
  await run({op:'end'})
})

test('A batch refuses hidden, ambiguous, switched or disabled controls',async()=>{
  const {run,calls,state}=fixture()
  await run({op:'start'})
  assert.deepEqual((await run(plan)).passed,[false])
  state.enabled=true
  state.hidden=true
  assert.deepEqual((await run(plan)).passed,[false])
  state.hidden=false
  state.matches.push({ELEMENT:'A-13'})
  await assert.rejects(run(plan),/Ambiguous/)
  state.matches.pop()
  state.switchOnFind=true
  await assert.rejects(run(plan),/foreground/)
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,0)
})

test('Stopping a batch or losing its target after the first tap prevents the next mutation',async()=>{
  for(const cancel of [true,false]){
    const {run,calls,state}=fixture()
    const stop=new AbortController()
    await run({op:'start'})
    state.enabled=true
    if(cancel)state.afterTap=()=>stop.abort()
    else state.switchOnVerify=true
    await assert.rejects(run({op:'batch',checks:[tap,visible,tap,visible]},stop.signal),/abort|foreground/i)
    assert.equal(calls.filter(c=>c.endsWith('/click')).length,1)
  }
})

test('WDA element input refuses secrets fields, wrong foreground and controls',async()=>{
  const {run,state,calls}=fixture()
  await run({op:'start'})
  const type={op:'type',element:'continueButton',text:'Hello'}
  await run(type)
  await run({op:'swipe',element:'continueButton',direction:'left'})
  await assert.rejects(run({op:'swipe',element:'continueButton',direction:'sideways'}),/direction/)
  await assert.rejects(run({...type,text:'Hello\n'}),/single-line/)
  state.fieldType='XCUIElementTypeSecureTextField'
  await assert.rejects(run(type),/non-secure/)
  state.fieldType='XCUIElementTypeTextView'
  state.switchOnName=true
  await assert.rejects(run(type),/foreground/)
  assert.equal(calls.filter(c=>c.endsWith('/value')).length,1)
  assert.equal(calls.filter(c=>c.endsWith('/swipe')).length,1)
})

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

test('closing requires confirmed idle state and keeps the interrupted lease for recovery',async()=>{
  const {run,state,calls}=fixture()
  await run({op:'start'})
  state.stuck=true
  await assert.rejects(run({op:'end'}),/still reports an active session/)
  assert.equal((await run({op:'status'})).active,true)
  assert.deepEqual(calls.slice(-3),['DELETE /session/B-13','GET /status','GET /status'])
  state.stuck=false
  assert.equal((await run({op:'end'})).active,false)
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
  const {latencyMs,...status}=await result.json()
  assert.ok(Number.isSafeInteger(latencyMs)&&latencyMs>=0)
  assert.deepEqual(status,{bundleId,active:false,system:'iOS 18.2'})
})

test('reject a changed WDA session after sending input without replaying the tap',async()=>{
  const {state,calls,run}=fixture()
  await run({op:'start'})
  state.afterTap=()=>{state.id='foreign'}
  await assert.rejects(run({op:'tap',element:'continueButton'}),/Session changed after input/)
  await assert.rejects(run({op:'end'}),/Another test/)
  assert.equal(calls.filter(c=>c.endsWith('/click')).length,1)
  assert.ok(!calls.some(c=>c.startsWith('DELETE')))
})
