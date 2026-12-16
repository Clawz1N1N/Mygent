// Optional native companion. Only pre-paired, certificate-pinned peers can query
// the published snapshot and pull explicitly enabled live sessions.
import http from 'node:http'
import https from 'node:https'
import {createHash, X509Certificate, randomUUID} from 'node:crypto'
import {mkdir, readFile, writeFile, rename, stat} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {snapshot} from '../apps/web/store.js'
const shell=fileURLToPath(new URL('../apps/web/',import.meta.url))
const max=6*1024**2
const profile=()=>process.env.MYGENT_PEER_HOME||join(homedir(),'.mygent','mesh')
const digest=buf=>createHash('sha256').update(buf).digest('hex')
const types={html:'text/html; charset=utf-8',js:'text/javascript',json:'application/json',wasm:'application/wasm',css:'text/css',svg:'image/svg+xml',webmanifest:'application/manifest+json',txt:'text/plain',png:'image/png'}
const fingerprint=pem=>new X509Certificate(pem).fingerprint256
const tlsPolicy={minVersion:'TLSv1.3',maxVersion:'TLSv1.3',ecdhCurve:'X25519MLKEM768',rejectUnauthorized:true}
const validPort=p=>Number.isInteger(p)&&p>=1&&p<65536
async function save(path,text){
  const tmp=path+'.'+randomUUID()
  await writeFile(tmp,text,{mode:0o600,flag:'wx'})
  await rename(tmp,path)
}
async function json(file){
  return JSON.parse(await readFile(file,'utf8'))
}
async function body(stream,limit=max){
  const blocks=[]
  let size=0
  for await(const block of stream){
    if((size+=block.length)>limit)throw Error('Response too large')
    blocks.push(block)
  }
  return Buffer.concat(blocks)
}
function clean(raw){
  if(raw?.version!==1)throw Error('Невірний формат')
  return JSON.stringify(snapshot(raw.chats))
}
function send(res,code,data){
  if(!res.destroyed)res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}).end(JSON.stringify(data))
}
function listen(server,port,host){
  server.maxConnections=12
  server.requestTimeout=15000
  server.headersTimeout=12000
  return new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(port,host,()=>resolve(server.address().port))
  })
}
export async function initProfile(dir=profile()){
  await mkdir(dir,{recursive:true,mode:0o700})
  for(const file of ['identity.pem','device.key','config.json']){
    if(await stat(join(dir,file)).then(()=>true,err=>{if(err.code!=='ENOENT')throw err;return false}))throw Error('Профіль уже існує')
  }
  const id=randomUUID()
  const openssl=process.env.MYGENT_OPENSSL||'openssl'
  execFileSync(openssl,['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-days','365',
    '-subj','/CN=mygent-'+id,'-addext','subjectAltName=DNS:mygent-'+id,
    '-addext','extendedKeyUsage=clientAuth,serverAuth','-keyout','device.key','-out','identity.pem'],{cwd:dir,stdio:'pipe'})
  const pem=await readFile(join(dir,'identity.pem'))
  await save(join(dir,'config.json'),JSON.stringify({bind:'127.0.0.1',port:19447,webPort:17347,peers:[]},null,2))
  return {dir,fingerprint:fingerprint(pem)}
}
async function loadPeers(dir,list){
  if(!Array.isArray(list)||list.length>32)throw Error('До 32 контактів')
  const peers=new Map()
  for(const p of list){
    if(typeof p.id!=='string'||!(/^[a-z0-9_-]{1,48}$/i.test(p.id))||['__proto__','identity'].includes(p.id)||!validPort(p.port)||!/^[-.:\da-z]+$/i.test(p.host)||peers.has(p.id))
      throw Error('Перевірте id, host і port у config.json')
    const ca=await readFile(join(dir,p.id+'.pem'))
    const fp=fingerprint(ca)
    if(p.fingerprint!==fp)throw Error('Не збігається відбиток '+p.id)
    peers.set(p.id,{...p,ca,fp})
  }
  return peers
}
async function remote(p,identity,path,limit=max){
  const res=await new Promise((resolve,reject)=>{
    const q=https.get({...tlsPolicy,...identity,ca:p.ca,host:p.host,port:p.port,path,
      agent:false,signal:AbortSignal.timeout(8000),
      checkServerIdentity:(_,cert)=>cert.fingerprint256===p.fp?undefined:Error('Untrusted identity')},resolve)
    q.on('error',reject)
  })
  if(res.statusCode!==200){res.destroy();throw Error('Peer not available')}
  return JSON.parse((await body(res,limit)).toString())
}

// The loopback controller owns an unshared token. Only the ephemeral session ID
// goes over pinned mTLS. A new session cannot receive the old session's queue.
const leaseMs=20000,packetLimit=32*1024,maxPackets=128,queueLimit=2*1024**2
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
function validPacket(packet){
  return packet?.v===1&&['hello','progress','prompt','receipt','step','step-status','stop-request','step-stopped','cancel-step','result','rejected','sync'].includes(packet.type)
    &&Buffer.byteLength(JSON.stringify(packet))<=packetLimit
}
function liveSessions(peers,identity){
  const sessions=new Map()
  function current(peer){
    const state=sessions.get(peer.fp)
    if(state&&state.until<=Date.now())sessions.delete(peer.fp)
    else if(state?.id===peer.id)return state
  }
  const cleanup=setInterval(()=>{for(const p of peers.values())current(p)},5000)
  cleanup.unref()
  function pull(peer,target){
    const state=current(peer)
    if(!state||!uuid.test(target))return {session:null,packets:[]}
    const packets=[]
    if(state.target===target){
      for(const item of state.queue.splice(0))if(item.until>Date.now())packets.push(item.packet)
    }
    return {session:state.session,packets}
  }
  async function local(res,action,p,data){
    const state=current(p)
    if(action==='live-open'){
      if(data?.fp!==p.fp||data?.self!==fingerprint(identity.cert)||state)return send(res,409,{})
      const next={id:p.id,token:randomUUID(),session:randomUUID(),until:Date.now()+leaseMs,queue:[],target:null}
      sessions.set(p.fp,next)
      return send(res,200,{token:next.token})
    }
    if(!state||state.token!==data?.token)return send(res,409,{})
    if(action==='live-close'){
      sessions.delete(p.fp)
      return send(res,200,{})
    }
    if(action==='live-send'){
      if(!validPacket(data.packet))return send(res,400,{})
      if(!state.target||state.target!==data.session)return send(res,409,{})
      state.queue=state.queue.filter(x=>x.until>Date.now())
      const bytes=Buffer.byteLength(JSON.stringify(data.packet))
      if(state.queue.length>=maxPackets||state.queue.reduce((n,item)=>n+item.bytes,bytes)>queueLimit)
        return send(res,429,{})
      state.queue.push({until:Date.now()+leaseMs,packet:data.packet,bytes})
      return send(res,200,{})
    }
    if(action!=='live-poll'||state.polling)return send(res,409,{})
    state.until=Date.now()+leaseMs
    state.polling=true
    try{
      const {session,packets}=await remote(p,identity,'/live/'+state.session,queueLimit+maxPackets+128)
      if(current(p)!==state)return send(res,409,{})
      if((session!==null&&!(typeof session==='string'&&uuid.test(session)))||!Array.isArray(packets)||
        packets.length>maxPackets||(!session&&packets.length)||!packets.every(validPacket))throw Error('Invalid packet')
      if(state.target!==session)state.queue=[]
      state.target=session
      return send(res,200,{session,packets})
    }catch(error){
      state.queue=[]
      state.target=null
      throw error
    }finally{state.polling=false}
  }
  return {pull,local,close(){clearInterval(cleanup);sessions.clear()}}
}
export async function start(dir=profile(),testing=false){
  const config=await json(join(dir,'config.json'))
  if(!testing&&(!validPort(config.port)||!validPort(config.webPort)))throw Error('Недійсний порт')
  const identities={cert:await readFile(join(dir,'identity.pem')),key:await readFile(join(dir,'device.key'))}
  const peers=await loadPeers(dir,config.peers)
  const live=liveSessions(peers,identities)
  const store=join(dir,'published.json')
  let state=await json(store).catch(e=>{if(e.code==='ENOENT')return {};throw e})
  let busy=false
  const network=https.createServer({...tlsPolicy,...identities,requestCert:true,handshakeTimeout:7000,
    ca:[...peers.values()].map(p=>p.ca)},(req,res)=>{
    const peer=[...peers.values()].find(p=>p.fp===req.socket.getPeerCertificate().fingerprint256)
    if(!peer||!req.socket.authorized||req.method!=='GET')return send(res,403,{})
    if(req.url.startsWith('/live/'))return send(res,200,live.pull(peer,req.url.slice(6)))
    const current=Object.hasOwn(state,peer.id)?state[peer.id]:null
    if(req.url==='/manifest')return send(res,200,current?.fp===peer.fp?{revision:current.revision,count:current.data.chats.length}:{revision:null,count:0})
    if(req.url==='/snapshot'&&current?.fp===peer.fp)return send(res,200,current.data)
    return send(res,404,{})
  })
  const port=await listen(network,config.port,config.bind)
  const local=http.createServer(async(req,res)=>{
    const host='127.0.0.1:'+local.address().port
    try{
      if(req.headers.host!==host)return send(res,403,{})
      if(req.method==='GET'){
        const path=req.url==='/'?'index.html':req.url.slice(1)
        if(!/^[\w.-]+$/.test(path))return send(res,404,{})
        const ext=path.split('.').pop()
        if(!Object.hasOwn(types,ext))return send(res,404,{})
          let data=await readFile(join(shell,path))
          if(path==='index.html')data=data.toString().replace('<html lang="en">','<html lang="en" data-direct>')
        return res.writeHead(200,{'Content-Type':types[ext],'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'}).end(data)
      }
      if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['x-mygent-client']!=='mesh-v1'||
         req.headers['content-type']!=='application/json'||req.url!=='/local-mesh')return send(res,403,{})
      const {action,id,data}=JSON.parse((await body(req)).toString())
      if(action==='list')return send(res,200,{peers:[...peers.keys()],fingerprint:fingerprint(identities.cert),
        pins:Object.fromEntries([...peers].map(([id,p])=>[id,p.fp]))})
      const p=peers.get(id)
      if(!p)return send(res,404,{})
      if(typeof action==='string'&&action.startsWith('live-'))return await live.local(res,action,p,data)
      if(action==='probe')return send(res,200,await remote(p,identities,'/manifest'))
      if(action==='pull')return send(res,200,JSON.parse(clean(await remote(p,identities,'/snapshot'))))
      if(!['publish','revoke'].includes(action))return send(res,400,{})
      if(busy)return send(res,409,{})
      busy=true
      try{
        const next={...state}
        if(action==='revoke')delete next[id]
        else {
          const text=clean(data)
          if(Buffer.byteLength(text)>max-1024)throw Error()
          next[id]={data:JSON.parse(text),revision:digest(text),fp:p.fp}
        }
        await save(store,JSON.stringify(next))
        state=next
        send(res,200,{ok:true})
      }finally{busy=false}
    }catch{send(res,502,{error:'Недоступний пристрій або невірна відповідь'})}
  })
  try{
    const webPort=await listen(local,config.webPort,'127.0.0.1')
    return {webPort,port,close(){live.close();local.close();network.close();local.closeAllConnections();network.closeAllConnections()}}
  }catch(e){live.close();network.close();throw e}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const action=process.argv[2]
  if(action==='init')console.log(await initProfile())
  else if(action==='start'){
    const {webPort,port}=await start()
    console.log('Mygent • http://127.0.0.1:'+webPort+' • mTLS '+port+' • X25519MLKEM768')
  }else console.log('node tools/mesh-host.mjs init | start')
}
