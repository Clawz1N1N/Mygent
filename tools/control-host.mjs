// Optional local, interactive desktop controller. No public bind or client-selected executable.
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {readFile,readdir} from 'node:fs/promises'
import {createServer} from 'node:http'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {validateActions} from '../apps/web/control-core.js'

const root=fileURLToPath(new URL('../apps/web/',import.meta.url))
const script=fileURLToPath(new URL('./control-worker.py',import.meta.url))
const mime={js:'text/javascript',html:'text/html; charset=utf-8',css:'text/css',svg:'image/svg+xml',wasm:'application/wasm',json:'application/json',webmanifest:'application/manifest+json',txt:'text/plain'}
const ttlMs=300_000,frameTtlMs=30_000
const token=()=>randomBytes(24).toString('base64url')
class ControlError extends Error {
  constructor(status,message){super(message);this.status=status}
}
function check(condition,status=400,message='Check the request parameters.'){
  if(!condition)throw new ControlError(status,message)
}
function shape(object,fields){
  return object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).every(k=>fields.includes(k))
}

// One child per approved session. JSON line followed by optional raw JPEG bytes.
// Only one request can be in flight, including while the native dialog is open.
export function desktopWorker(launch=spawn){
  const python=process.env.MYGENT_PYTHON||(process.platform==='win32'?'python':'python3')
  const child=launch(python,['-E','-P','-B','-u',script],{windowsHide:true,stdio:['pipe','pipe','inherit']})
  let pending,closed=false
  function close(message='The helper is unavailable. Check Python 3.11+ and tools/control-requirements.txt.'){
    if(closed)return
    closed=true
    if(pending){
      clearTimeout(pending.timer)
      pending.reject(new ControlError(503,message))
      pending=null
    }
    if(!child.killed&&child.exitCode===null)child.kill()
  }
  child.once('error',()=>close())
  child.once('exit',()=>close())
  child.stdin.on('error',()=>close())
  child.stdout.on('error',()=>close())
  child.stdout.on('data',chunk=>{
    const p=pending
    if(!p)return close()
    try{
      if(!p.header){
        const end=chunk.indexOf(10)
        p.line=Buffer.concat([p.line,end<0?chunk:chunk.subarray(0,end)])
        if(p.line.length>256*1024)return close()
        if(end<0)return
        p.header=JSON.parse(p.line)
        const size=p.header.size??0
        if(!Number.isInteger(size)||size<0||size>8*1024*1024)return close()
        p.bytes=Buffer.alloc(size)
        chunk=chunk.subarray(end+1)
      }
      if(chunk.length>p.bytes.length-p.offset)return close()
      p.offset+=chunk.copy(p.bytes,p.offset)
      if(p.offset===p.bytes.length){
        clearTimeout(p.timer)
        pending=null
        if(p.header.error)p.reject(new ControlError(409,p.header.error))
        else p.resolve({...p.header,bytes:p.bytes})
      }
    }catch{close()}
  })
  function call(request){
    check(!pending&&!closed,409,'Session ended.')
    return new Promise((resolve,reject)=>{
      const timeout=request.op==='start'?60000:10000
      pending={resolve,reject,line:Buffer.alloc(0),offset:0,
        timer:setTimeout(()=>close('The request timed out. Session ended.'),timeout)}
      child.stdin.write(JSON.stringify(request)+'\n')
    })
  }
  return {call,close}
}

// The Wayland compositor owns the chooser. Do not fall back to XWayland
// input, which cannot guarantee focus on the chosen portal surface.
export function needsPortal(platform=process.platform,env=process.env){
  return platform==='linux'&&(env.XDG_SESSION_TYPE==='wayland'||(!env.XDG_SESSION_TYPE&&!!env.WAYLAND_DISPLAY))
}

export async function serve({port=17350,worker=desktopWorker,now=Date.now,portal=needsPortal()}={}){
  const files=new Set((await readdir(root,{withFileTypes:true})).filter(f=>f.isFile()).map(f=>f.name))
  let active
  function stop(s){
    if(!s||s!==active)return
    active=undefined
    clearTimeout(s.timer)
    s.worker.close()
  }
  const host=createServer(async(req,res)=>{
    const address='127.0.0.1:'+req.socket.localPort
    function send(status,body={},type='application/json',extra={}){
      if(res.destroyed)return
      res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin',
        'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',...extra})
      res.end(Buffer.isBuffer(body)?body:JSON.stringify(body))
    }
    try{
      check(req.headers.host===address,403)
      if(req.method==='GET'){
        const name=req.url==='/'?'index.html':req.url.slice(1)
        const ext=name.split('.').pop()
        if(!files.has(name)||!Object.hasOwn(mime,ext))return send(404)
        if(name==='sw.js')return send(200,Buffer.from('// Local control always requires a live host.'),mime.js)
        let body=await readFile(join(root,name))
        if(name==='index.html')body=Buffer.from(body.toString().replace('<html ',portal?'<html data-control-portal ':'<html data-control-host '))
        return send(200,body,mime[ext])
      }
      check(req.method==='POST'&&req.headers.origin==='http://'+address&&
        [undefined,'same-origin'].includes(req.headers['sec-fetch-site'])&&
        req.headers['x-mygent-client']==='desktop-v1'&&req.headers['content-type']==='application/json',403)
      const op=/^\/control\/(status|start|stop|frame|act)$/.exec(req.url)?.[1]
      check(op,404)
      const length=Number(req.headers['content-length'])
      check(Number.isInteger(length)&&length>=2&&length<=32768,413)
      const chunks=[]
      for await(const chunk of req)chunks.push(chunk)
      const data=JSON.parse(Buffer.concat(chunks).toString())
      check(shape(data,{status:[],start:['consent','previewOnly'],stop:['session'],act:['session','frame','actions'],frame:['session','target','previous']}[op]))
      if(active&&active.expiresAt<=now())stop(active)
      if(op==='status')return send(200,{available:!portal,portal,platform:process.platform,ttlMs,frameTtlMs})
      check(!portal,409,'Choose a window in the system share dialog. Desktop input is unavailable on Wayland.')
      if(op==='start'){
        check(data.consent===true,403,'Explicit consent required.')
        check(!active,409,'Another session is active.')
        check(data.previewOnly===undefined||data.previewOnly===true)
        active={worker:worker(),session:token(),expiresAt:Infinity,busy:false,previewOnly:data.previewOnly===true}
      }else{
        check(active&&data.session===active.session,403,'Invalid or expired session.')
      }
      const s=active
      if(op==='stop'){stop(s);return send(200,{ok:true})}
      check(!s.busy,409,'Wait for the previous action to finish.')
      s.busy=true
      res.once('close',()=>{if(!res.writableFinished)stop(s)})
      try{
        if(op==='start'){
          const {targets}=await s.worker.call(s.previewOnly?{op,previewOnly:true}:{op})
          check(s===active,409,'Session ended.')
          check(targets.length,409,'No windows are available.')
          s.targets=new Set(targets.map(t=>t.id))
          s.expiresAt=now()+ttlMs
          s.timer=setTimeout(()=>stop(s),ttlMs).unref()
          return send(200,{session:s.session,expiresAt:s.expiresAt,targets,...(s.previewOnly?{previewOnly:true}:{})})
        }
        if(op==='frame'){
          check(s.targets.has(data.target)&&(!s.target||s.target===data.target),403,'The window does not belong to this session.')
          s.target=data.target
          const previous=s.presented
          const reuse=!!previous&&data.previous===previous.id&&!s.previewOnly
          const settle=reuse&&s.afterAction===true
          s.frame=s.presented=null
          s.afterAction=false
          const issued=now()
          const {width,height,bytes,unchanged}=await s.worker.call({op,target:s.target,...(reuse?{reuse,settle}:{})})
          check(s===active&&now()<s.expiresAt,409,'Session ended.')
          if(unchanged)check(reuse&&width===previous.width&&height===previous.height&&!bytes.length,409,'Refresh the frame.')
          if(s.previewOnly){
            stop(s)
            return send(200,bytes,'image/jpeg')
          }
          s.frame=s.presented={id:token(),issued,width,height}
          return send(unchanged?204:200,bytes,'image/jpeg',{'X-Frame-Id':s.frame.id,'X-Frame-Width':width,'X-Frame-Height':height})
        }
        check(!s.previewOnly,403,'Read-only window check.')
        const f=s.frame
        check(f&&data.frame===f.id&&now()-f.issued<frameTtlMs,409,'Refresh the frame before acting.')
        let actions
        try{actions=validateActions(data.actions,{...f,hover:true})}catch{throw new ControlError(400,'Invalid action.')}
        check(actions.length>0)
        s.frame=null
        await s.worker.call({op,actions})
        check(s===active,409,'Session ended.')
        s.afterAction=true
        return send(200,{ok:true,count:actions.length})
      }catch(e){
        if(op==='start'||e.status===503||!e.status)stop(s)
        throw e
      }finally{s.busy=false}
    }catch(e){
      send(e.status||400,{error:e instanceof ControlError?e.message:'Request denied.'})
    }
  })
  const halt=()=>stop(active)
  process.once('exit',halt)
  host.once('close',()=>{
    process.off('exit',halt)
    halt()
  })
  host.headersTimeout=10000
  host.requestTimeout=15000
  host.maxConnections=32
  await new Promise((ok,fail)=>host.once('error',fail).listen(port,'127.0.0.1',ok))
  return host
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const app=await serve()
  console.log('Mygent · Desktop control · http://127.0.0.1:'+app.address().port+'/ · Ctrl+C to stop')
}
