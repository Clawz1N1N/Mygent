import {randomBytes} from 'node:crypto'
import {createServer} from 'node:http'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'

function check(ok,message){
  if(!ok)throw new Error(message)
}

async function parse(stream,limit){
  let size=0
  const chunks=[]
  for await(const bytes of stream){
    size+=bytes.length
    check(size<=limit,'Message too large')
    chunks.push(bytes)
  }
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
  catch{throw new Error('Invalid JSON')}
}

// Only the operator at the Mac chooses the bundle. No raw route or URL from clients.
export function runner(bundleId,send=fetch){
  check(typeof bundleId==='string'&&bundleId.length<=200&&/^[\w-]+(?:\.[\w-]+)+$/.test(bundleId)&&!/^com\.apple\./i.test(bundleId),
    'Specify the bundle ID of your own test app, e.g. local.mygent.app')
  let id=null
  async function call(path,body,method=body?'POST':'GET',signal){
    signal?.throwIfAborted()
    const timeout=AbortSignal.timeout(path==='/status'||method==='DELETE'?3000:30000)
    const response=await send('http://127.0.0.1:8100'+path,{
      method,redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout,
      ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
    }).catch(()=>{throw new Error('Check the Xcode runner and USB forwarding to 127.0.0.1:8100.')})
    const data=await parse(response.body,path.endsWith('/screenshot')?16*1024*1024:256*1024)
    check(response.ok&&!data?.value?.error,'WebDriverAgent failed · '+(data?.value?.error||response.status))
    check(data&&Object.hasOwn(data,'value'),'Unexpected WebDriverAgent response')
    return data
  }
  const validId=value=>typeof value==='string'&&/^[A-Za-z0-9-]{1,96}$/.test(value)
  async function state(signal){
    const began=performance.now()
    const {sessionId,value}=await call('/status',undefined,'GET',signal)
    check(value?.ready===true&&value.os?.version&&(sessionId===null||validId(sessionId)),'WebDriverAgent is not ready')
    if(id!==sessionId)id=null
    check(!sessionId||id,'Another test owns this runner. Use a dedicated runner.')
    return {bundleId,active:!!id,system:value.os.name+' '+value.os.version,latencyMs:Math.round(performance.now()-began)}
  }
  async function foreground(signal){
    const info=await call('/session/'+id+'/wda/activeAppInfo',undefined,'GET',signal)
    check(info.sessionId===id&&info.value?.bundleId===bundleId,'Bring '+bundleId+' to the foreground first.')
  }
  return async({op,element,text,direction,checks,expected=''},signal)=>{
    check(['status','start','end','capture','find','tap','type','swipe','check','batch'].includes(op),'Unknown test operation')
    const batch=op==='batch'
    const required=new Map([['select','selected'],['deselect','unselected'],['turnOn','on'],['turnOff','off']])
    const nativeGestures=new Map([['doubleTap','doubleTap'],['twoFingerTap','twoFingerTap'],['longPress','touchAndHold']])
    const gestures=new Set([...required.keys(),...nativeGestures.keys(),'tap','swipeUp','swipeDown','swipeLeft','swipeRight'])
    const observes=op=>['unique','visible','enabled','disabled','selected','absent'].includes(op)||batch&&['hidden','gone','ready','unselected','on','off'].includes(op)
    if(batch){
      check(Array.isArray(checks)&&checks.length>=2&&Buffer.byteLength(JSON.stringify({op,checks}))<=16*1024&&checks.every((item,i)=>
        typeof item?.element==='string'&&/^[a-zA-Z0-9_.-]{1,128}$/.test(item.element)&&Object.keys(item).length===2&&
        (observes(item.expect)||gestures.has(item.expect)&&observes(checks[i+1]?.expect)&&
          (!required.has(item.expect)||checks[i+1].element===item.element&&
           checks[i+1].expect===required.get(item.expect)))),
        'Invalid batch. Follow every gesture with a check.')
      const timeout=AbortSignal.timeout(16000)
      signal=signal?AbortSignal.any([signal,timeout]):timeout
    }
    check(expected===''||(['tap','type','swipe'].includes(op)&&typeof expected==='string'&&expected.trim()&&
      Buffer.byteLength(expected)<=128&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(expected)),'Invalid expected control')
    if(op==='swipe')check(['up','down','left','right'].includes(direction),'Choose a swipe direction.')
    if(op==='type')check(typeof text==='string'&&text.length&&Buffer.byteLength(text)<=128&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text),
      'Enter up to 128 bytes of single-line public test text.')
    const status=await state(signal)
    if(op==='status')return status
    if(op==='start'){
      check(!id,'Test already started')
      const result=await call('/session',{capabilities:{alwaysMatch:{
        bundleId,forceAppLaunch:false,shouldTerminateApp:false
      },firstMatch:[{}]}})
      check(validId(result.value?.sessionId)&&result.sessionId===result.value.sessionId,'Missing session ID')
      id=result.value.sessionId
      return {...status,active:true}
    }
    check(id,'Start a test first.')
    const base='/session/'+id
    if(op==='check'||batch){
      if(!batch)check(Array.isArray(checks)&&checks.length>=1&&checks.length<=4&&checks.every(item=>
        observes(item?.expect)&&typeof item.element==='string'&&
        item.element.trim()&&Buffer.byteLength(item.element)<=128&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(item.element)),'Invalid assertions')
      const passed=[],times=[]
      let stable,ready,stateTarget
      async function inspect(item,checked=false){
        signal?.throwIfAborted()
        if(!checked)await foreground(signal)
        const list=await call(base+'/elements',{using:'accessibility id',value:item.element},'POST',signal)
        check(list.sessionId===id&&Array.isArray(list.value),'Runner changed or element lookup failed.')
        if(batch)check(list.value.length<=1,'Ambiguous accessibility ID. Batch stopped.')
        let ok=false
        if(item.expect==='ready'&&!list.value.length)stable=null
        if(item.expect==='absent'||item.expect==='gone'&&!list.value.length)ok=list.value.length===0
        else if(list.value.length!==1)ok=false
        else if(item.expect==='unique')ok=true
        else{
          const ref=list.value[0]?.['element-6066-11e4-a52e-4f735466cecf']??list.value[0]?.ELEMENT
          check(validId(ref),'Invalid element reference')
          check(stateTarget===undefined||ref===stateTarget,'Control changed during state verification. Inspect before retrying.')
          const path=base+'/element/'+ref+'/'
          async function read(attribute){
            const result=await call(path+attribute,undefined,'GET',signal)
            check(result.sessionId===id&&typeof result.value==='boolean','Invalid element state')
            return result.value
          }
          async function switchIsOn(){
            const kind=await call(path+'name',undefined,'GET',signal)
            check(kind.sessionId===id&&kind.value==='XCUIElementTypeSwitch','Expected a native iOS switch.')
            await foreground(signal)
            const result=await call(path+'attribute/value',undefined,'GET',signal)
            check(result.sessionId===id&&['0','1'].includes(result.value),'Invalid iOS switch state.')
            return result.value==='1'
          }
          async function bounds(){
            const frame=await call(path+'rect',undefined,'GET',signal)
            const {x,y,width,height}=frame.value??{}
            check(frame.sessionId===id&&[x,y,width,height].every(Number.isFinite)&&width>0&&height>0,'Invalid control bounds')
            return JSON.stringify([ref,x,y,width,height])
          }
          if(item.expect==='ready'){
            if(await read('displayed')&&await read('enabled')){
              const key=await bounds(),now=performance.now()
              if(stable?.key!==key)stable={key,since:now}
              ok=now-stable.since>=96
            }else stable=null
          }else if(item.expect==='on'||item.expect==='off'){
            ok=await switchIsOn()===(item.expect==='on')
          }else if(gestures.has(item.expect)){
            ok=await read('displayed')&&await read('enabled')
            if(ok){
              if(ready?.element===item.element)check(await bounds()===ready.key,'Control changed after ready. Gesture cancelled.')
              await foreground(signal)
              signal?.throwIfAborted()
              const desired=required.get(item.expect)
              if(desired){
                stateTarget=ref
                const matched=['on','off'].includes(desired)
                  ?await switchIsOn()===(desired==='on')
                  :await read('selected')===(desired==='selected')
                await foreground(signal)
                signal?.throwIfAborted()
                if(matched)return true
              }
              let response
              if(desired||item.expect==='tap')response=await call(path+'click',{},'POST',signal)
              else if(nativeGestures.has(item.expect)){
                const args=item.expect==='longPress'?{duration:0.8}:{}
                response=await call(base+'/wda/element/'+ref+'/'+nativeGestures.get(item.expect),args,'POST',signal)
              }else response=await call(base+'/wda/element/'+ref+'/swipe',{direction:item.expect.slice(5).toLowerCase()},'POST',signal)
              check(response.sessionId===id,'Session changed after gesture. Inspect the app.')
            }
          }else{
            const attr=['visible','hidden','gone'].includes(item.expect)?'displayed':
              ['selected','unselected'].includes(item.expect)?'selected':'enabled'
            const flag=await read(attr)
            ok=['disabled','unselected','hidden','gone'].includes(item.expect)?!flag:flag
          }
        }
        await foreground(signal)
        return ok
      }
      for(const item of checks){
        const start=performance.now(),timeout=item.expect==='ready'?6000:2500
        stable=null
        // Adjacent observations share one foreground guard. Taps and
        // delayed retries always acquire a fresh check.
        let ok=await inspect(item,passed.length>0&&observes(item.expect))
        // Retry observations only. Never replay a mutation after an uncertain result.
        for(let ms=16;batch&&!ok&&observes(item.expect)&&performance.now()-start<timeout;ms=Math.min(ms*2,320)){
          await delay(ms,undefined,{signal})
          if(performance.now()-start>=timeout)break
          ok=await inspect(item)
        }
        if(item.expect==='ready'&&performance.now()-start>=timeout)ok=false
        if(observes(item.expect))stateTarget=undefined
        ready=ok&&item.expect==='ready'?{element:item.element,key:stable.key}:null
        passed.push(ok)
        if(batch){
          times.push(Math.round(performance.now()-start))
          if(!ok)break
        }
      }
      return {...status,passed,...(batch?{times}:{})}
    }
    if(op==='end'){
      await call(base,null,'DELETE')
      const closed=await state()
      check(!closed.active,'WebDriverAgent still reports an active session. Check the runner before retrying.')
      return closed
    }
    if(op==='capture'){
      await call(base+'/appium/settings',{settings:{screenshotQuality:0}})
      await foreground()
      const {value,sessionId}=await call(base+'/screenshot')
      await foreground()
      check(sessionId===id,'Screenshot session changed.')
      check(typeof value==='string'&&value.startsWith('iVBORw0KGgo')&&!/[^a-zA-Z0-9+/=]/.test(value),'Expected PNG screenshot')
      return {...status,png:value}
    }
    check(typeof element==='string'&&element.trim()&&Buffer.byteLength(element)<=128&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(element),'Enter an accessibility ID')
    await foreground()
    const {value,sessionId}=await call(base+'/elements',{using:'accessibility id',value:element})
    check(sessionId===id&&Array.isArray(value)&&value.length===1,'Expected exactly one matching element')
    const uuid=value[0]?.['element-6066-11e4-a52e-4f735466cecf']??value[0]?.ELEMENT
    check(validId(uuid),'Invalid element reference')
    let inputResult
    if(op==='type'){
      const field=await call(base+'/element/'+uuid+'/name')
      check(field.sessionId===id&&['XCUIElementTypeTextField','XCUIElementTypeTextView','XCUIElementTypeSearchField'].includes(field.value),
        'Choose a standard non-secure text field.')
      await foreground()
      inputResult=await call(base+'/element/'+uuid+'/value',{text})
    }else if(op==='swipe'){
      await foreground()
      inputResult=await call(base+'/wda/element/'+uuid+'/swipe',{direction})
    }else if(op==='tap'){
      await foreground()
      inputResult=await call(base+'/element/'+uuid+'/click',{})
    }
    if(inputResult)check(inputResult.sessionId===id,'Session changed after input. Inspect the app before retrying.')
    if(expected){
      // Never retry an action. Only observe its result in this dedicated session.
      const deadline=performance.now()+5000
      let interval=40
      try{
        do{
          await foreground(signal)
          const list=await call(base+'/elements',{using:'accessibility id',value:expected},'POST',signal)
          check(list.sessionId===id&&Array.isArray(list.value),'Invalid result')
          let passed=list.value.length===1
          if(passed){
            const ref=list.value[0]?.['element-6066-11e4-a52e-4f735466cecf']??list.value[0]?.ELEMENT
            check(validId(ref),'Invalid reference')
            for(const attr of ['displayed','enabled']){
              const result=await call(base+'/element/'+ref+'/'+attr,undefined,'GET',signal)
              check(result.sessionId===id&&typeof result.value==='boolean','Invalid state')
              if(!result.value){passed=false;break}
            }
          }
          await foreground(signal)
          if(passed)return {...status,verified:true}
          await delay(interval,undefined,{signal})
          interval=Math.min(320,interval*2)
        }while(performance.now()<deadline)
        return {...status,verified:false}
      }catch{throw Error('Action sent. Result is uncertain. Inspect the app before retrying.')}
    }
    return status
  }
}

export async function serve({bundleId,origin,port=17351,send}){
  check(typeof origin==='string'&&/^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(origin)&&new URL(origin).origin===origin,
    'Supply the exact local Mygent origin, e.g. http://127.0.0.1:17350')
  const token=randomBytes(24).toString('hex')
  const run=runner(bundleId,send)
  let busy=false
  const server=createServer(async(req,res)=>{
    function reply(code,result){
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'})
      res.end(JSON.stringify(result))
    }
    if(req.headers.host!=='127.0.0.1:'+server.address().port||req.headers.origin!==origin||req.url!=='/test')return reply(403,{error:'Origin denied'})
    res.setHeader('Access-Control-Allow-Origin',origin)
    if(req.method==='OPTIONS'){
      res.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization, Content-Type'})
      return res.end()
    }
    if(req.method!=='POST'||req.headers.authorization!=='Bearer '+token||req.headers['content-type']!=='application/json')
      return reply(403,{error:'Check your pairing code.'})
    if(busy)return reply(409,{error:'A test action is still running.'})
    busy=true
    const controller=new AbortController()
    res.once('close',()=>controller.abort())
    try{
      const input=await parse(req,16*1024)
      reply(200,await run(input,['check','batch'].includes(input.op)||input.expected?controller.signal:undefined))
    }
    catch(e){reply(400,{error:e.message})}
    finally{busy=false}
  })
  server.requestTimeout=10000
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve))
  return {server,token}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [bundleId,origin]=process.argv.slice(2)
  const {token}=await serve({bundleId,origin})
  console.log('Mygent iOS lab · '+bundleId+' · '+origin+'\nPairing code: '+token+'\nEnd the test in Mygent before stopping this process with Ctrl+C.')
}
