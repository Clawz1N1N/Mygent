import {randomBytes} from 'node:crypto'
import {createServer} from 'node:http'
import {pathToFileURL} from 'node:url'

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
  async function call(path,body,method=body?'POST':'GET'){
    const response=await send('http://127.0.0.1:8100'+path,{
      method,redirect:'error',signal:AbortSignal.timeout(30000),
      ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
    }).catch(()=>{throw new Error('Check the Xcode runner and USB forwarding to 127.0.0.1:8100.')})
    const data=await parse(response.body,path.endsWith('/screenshot')?16*1024*1024:256*1024)
    check(response.ok&&!data?.value?.error,'WebDriverAgent failed · '+(data?.value?.error||response.status))
    check(data&&Object.hasOwn(data,'value'),'Unexpected WebDriverAgent response')
    return data
  }
  const validId=value=>typeof value==='string'&&/^[A-Za-z0-9-]{1,96}$/.test(value)
  async function state(){
    const {sessionId,value}=await call('/status')
    check(value?.ready===true&&value.os?.version&&(sessionId===null||validId(sessionId)),'WebDriverAgent is not ready')
    if(id!==sessionId)id=null
    check(!sessionId||id,'Another test owns this runner. Use a dedicated runner.')
    return {bundleId,active:!!id,system:value.os.name+' '+value.os.version}
  }
  async function foreground(){
    const info=await call('/session/'+id+'/wda/activeAppInfo')
    check(info.sessionId===id&&info.value?.bundleId===bundleId,'Bring '+bundleId+' to the foreground first.')
  }
  return async({op,element})=>{
    check(['status','start','end','capture','find','tap'].includes(op),'Unknown test operation')
    const status=await state()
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
    if(op==='end'){
      await call(base,null,'DELETE')
      id=null
      return {...status,active:false}
    }
    if(op==='capture'){
      await call(base+'/appium/settings',{settings:{screenshotQuality:0}})
      await foreground()
      const {value}=await call(base+'/screenshot')
      await foreground()
      check(typeof value==='string'&&value.startsWith('iVBORw0KGgo')&&!/[^a-zA-Z0-9+/=]/.test(value),'Expected PNG screenshot')
      return {...status,png:value}
    }
    check(typeof element==='string'&&element.trim()&&element.length<=128&&!/[\x00-\x1f]/.test(element),'Enter an accessibility ID')
    await foreground()
    const {value}=await call(base+'/elements',{using:'accessibility id',value:element})
    check(Array.isArray(value)&&value.length===1,'Expected exactly one matching element')
    const uuid=value[0]?.['element-6066-11e4-a52e-4f735466cecf']??value[0]?.ELEMENT
    check(validId(uuid),'Invalid element reference')
    if(op==='tap'){
      await foreground()
      await call(base+'/element/'+uuid+'/click',{})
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
    try{reply(200,await run(await parse(req,2048)))}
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
