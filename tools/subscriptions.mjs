// Optional same-origin subscription host. No network binding beyond loopback.
// Only operator-supplied profiles may select CODEX_HOME. Never read auth files.
import http from 'node:http'
import {spawn} from 'node:child_process'
import {readFile,readdir,realpath,stat} from 'node:fs/promises'
import {isAbsolute,resolve,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {BridgeError,codex} from './codex.mjs'
const root=fileURLToPath(new URL('../apps/web/',import.meta.url))
const mime={js:'text/javascript',html:'text/html; charset=utf-8',css:'text/css',svg:'image/svg+xml',wasm:'application/wasm',json:'application/json',webmanifest:'application/manifest+json',txt:'text/plain'}
export async function loadProfiles(path){
  const list=new Map([['',undefined]])
  if(!path)return list
  const config=JSON.parse(await readFile(path,'utf8'))
  if(!config||Array.isArray(config)||typeof config!=='object'||Object.keys(config).length>16)throw Error('Потрібен JSON-об’єкт із максимум 16 профілями')
  for(const [name,folder] of Object.entries(config)){
    if(!/^[a-zA-Z0-9_-]{1,40}$/.test(name)||!isAbsolute(folder)||!(await stat(folder)).isDirectory())throw Error('Перевірте ідентифікатор і теку профілю Codex')
    const home=await realpath(folder)
    if([...list.values()].includes(home))throw Error('Повторюється каталог CLI')
    list.set(name,home)
  }
  return list
}
export async function serve({port=17349,profiles=new Map([['',undefined]]),invoke=codex}={}){
  const files=new Set(await readdir(root))
  const busy=new Set()
  const app=http.createServer(async(req,res)=>{
    const host='127.0.0.1:'+app.address().port
    const send=(code,body={},type='application/json')=>{
      res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin',
        'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'})
      res.end(Buffer.isBuffer(body)?body:JSON.stringify(body))
    }
    try{
      if(req.headers.host!==host)return send(403)
      if(req.method==='GET'){
        const name=req.url==='/'?'index.html':req.url.slice(1)
        const ext=name.split('.').pop()
        if(!files.has(name)||!Object.hasOwn(mime,ext))return send(404)
        return send(200,await readFile(join(root,name)),mime[ext])
      }
      if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['x-mygent-client']!=='desktop-v1'||
        req.headers['content-type']!=='application/json')return send(403)
      const match=/^\/bridge\/(status|codex)(?:\/([a-zA-Z0-9_-]{1,40}))?$/.exec(req.url)
      const id=match?.[2]||''
      if(!match||!profiles.has(id))return send(404)
      const size=Number(req.headers['content-length'])
      if(!Number.isInteger(size)||size>524288||size<2)return send(413)
      const chunks=[]
      for await(const chunk of req)chunks.push(chunk)
      const data=JSON.parse(Buffer.concat(chunks).toString())
      let prompt
      if(match[1]==='codex'){
        if(!Array.isArray(data)||!data.length||data.some(m=>!['user','assistant','system'].includes(m?.role)||typeof m.content!=='string'))return send(400)
        prompt='Reply only to the final user request in this JSON transcript. Never use tools.\n'+JSON.stringify(data.map(({role,content})=>({role,content})))
      }
      if(busy.has(id))return send(409)
      busy.add(id)
      try{
        const env={...process.env}
        if(id)env.CODEX_HOME=profiles.get(id)
        const details={}
        const result=await invoke({prompt,timeout:prompt?180000:14000,
          launch:(bin,args,opts)=>spawn(bin,args,{...opts,env}),
          onDetails:d=>Object.assign(details,d)})
        send(200,{result,...details})
      }catch(e){
        const error=e instanceof BridgeError?e.message:'Помилка Codex CLI'
        send(200,{error,exhausted:error.includes('квоту підписки')})
      }finally{busy.delete(id)}
    }catch{send(400)}
  })
  app.headersTimeout=10000
  app.requestTimeout=20000
  app.maxConnections=32
  await new Promise((ok,fail)=>app.once('error',fail).listen(port,'127.0.0.1',ok))
  return app
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const app=await serve({profiles:await loadProfiles(process.argv[2])})
  console.log('Mygent · Codex · http://127.0.0.1:'+app.address().port+'/')
}
