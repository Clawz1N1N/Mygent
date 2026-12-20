import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {mkdir,mkdtemp,rename,rm,readFile,writeFile,chmod,access,readdir,open,lstat,realpath,rmdir} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join,dirname,delimiter,relative,isAbsolute} from 'node:path'
const exec=promisify(execFile)
const read=async name=>JSON.parse(await readFile(new URL(name,import.meta.url)))
const platform=process.platform+'-'+process.arch
const releases=(await read('./providers.json'))[platform]
const sdk=(await read('../../../tools/copilot/package-lock.json')).packages
const windows=process.platform==='win32'
const tool=name=>windows?join(process.env.SystemRoot,'System32',name+'.exe'):'/usr/bin/'+name
const flags={windowsHide:true,timeout:1800000,maxBuffer:1024*1024}
const variables={codex:'MYGENT_CODEX_BIN',claude:'MYGENT_CLAUDE_BIN',agy:'MYGENT_AGY_BIN',copilot:'MYGENT_COPILOT_DIR'}
// Reuse official per-user installs. Never search the working directory for executables.
export async function existingAntigravity(){
  if(!windows||!process.env.LOCALAPPDATA)return
  const bin=join(process.env.LOCALAPPDATA,'agy','bin','agy.exe')
  try{await access(bin);return bin}catch{return}
}
export async function existingCodex(){
  if(!windows||!process.env.LOCALAPPDATA)return
  const base=join(process.env.LOCALAPPDATA,'OpenAI','Codex','bin')
  for(const folder of (process.env.PATH||'').split(delimiter)){
    if(!isAbsolute(folder)||!/^[a-f0-9]{8,64}$/i.test(relative(base,folder)))continue
    const bin=join(folder,'codex.exe')
    try{await access(bin);return bin}catch{}
  }
}
const maxArchive=800000000
const cancelled=()=>new Error('Plugin download cancelled')
function transfer(id){
  const info={id,phase:'connecting',received:0,total:null,index:0,count:1}
  const lifetime=new AbortController()
  let request,resume
  function command(action){
    if(action==='cancel'&&!['finishing','cancelling'].includes(info.phase)){
      info.phase='cancelling'
      lifetime.abort(cancelled())
      request?.abort()
      resume?.()
      return true
    }
    if(action==='pause'&&['connecting','downloading'].includes(info.phase)){
      info.phase='paused'
      request?.abort()
      return true
    }
    if(action==='resume'&&info.phase==='paused'){
      info.phase='connecting'
      resume?.()
      return true
    }
    return false
  }
  return {info,command,signal:lifetime.signal,async next(){
    while(info.phase==='paused')await new Promise(resolve=>{resume=resolve})
    lifetime.signal.throwIfAborted()
    info.phase='connecting'
    request=new AbortController()
    return request.signal
  }}
}

async function downloadArchive(url,file,job,request){
  const {info}=job
  let retries=0,validator='',restarted=false
  while(true){
    const signal=await job.next()
    const headers={'Accept-Encoding':'identity'}
    if(info.received){
      headers.Range='bytes='+info.received+'-'
      if(validator)headers['If-Range']=validator
    }
    const idle=new AbortController()
    let timer
    const keepAlive=()=>{
      clearTimeout(timer)
      timer=setTimeout(()=>idle.abort(),45000)
    }
    let response,handle
    try{
      keepAlive()
      let next=new URL(url)
      for(let redirects=0;redirects<=3;redirects++){
        if(next.protocol!=='https:'||next.username||next.password||next.port||
          !['registry.npmjs.org','storage.googleapis.com'].includes(next.hostname))throw Error('Unknown registry')
        response=await request(next,{headers,redirect:'manual',credentials:'omit',signal:AbortSignal.any([signal,idle.signal])})
        signal.throwIfAborted()
        if(![301,302,303,307,308].includes(response.status))break
        const location=response.headers.get('location')
        if(!location||redirects===3)throw Error('Invalid package redirect')
        await response.body?.cancel()
        next=new URL(location,next)
      }
      const length=response.headers.get('content-length')
      const tag=response.headers.get('etag')||''
      if(response.status===206&&info.received){
        const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range')||'')
        if(!range||Number(range[1])!==info.received||Number(range[2])+1!==Number(range[3])||
            length!==null&&Number(length)!==Number(range[3])-info.received||
            info.total!==null&&info.total!==Number(range[3])||validator&&tag&&validator!==tag)throw Error('Mismatched package range')
        info.total=Number(range[3])
      }else if(response.status===200){
        // A registry that ignores Range returns a complete file. Truncate
        // the partial copy so a full response is never appended to it.
        info.received=0
        info.total=length===null?null:Number(length)
        validator=tag.startsWith('"')?tag:''
      }else if(response.status===416&&info.received&&!restarted){
        restarted=true
        info.received=0
        info.total=null
        validator=''
        continue
      }else throw Error('Package HTTP '+response.status)
      if(info.total!==null&&(!Number.isSafeInteger(info.total)||info.total<=info.received||info.total>maxArchive))
        throw Error('Invalid package size')
      handle=await open(file,info.received?'a':'w',0o600)
      signal.throwIfAborted()
      info.phase='downloading'
      for await(const chunk of response.body){
        signal.throwIfAborted()
        keepAlive()
        if(info.received+chunk.length>(info.total??maxArchive))throw Error('Package exceeded size limit')
        await handle.writeFile(chunk)
        info.received+=chunk.length
      }
      if(!info.received||info.total!==null&&info.received!==info.total)throw Error('Incomplete package')
      if(!signal.aborted)return
    }catch(error){
      job.signal.throwIfAborted()
      if(signal.aborted)continue
      if(!(error instanceof TypeError||idle.signal.aborted||response?.status>=500)||++retries>2)throw error
      info.phase='connecting'
      await delay(500*retries,undefined,{signal:job.signal})
    }finally{
      clearTimeout(timer)
      await handle?.close()
      await response?.body?.cancel().catch(()=>{})
    }
  }
}

async function unpack(meta,file,out,job,request,raw=false){
  const {info,signal}=job
  signal.throwIfAborted()
  info.index++
  info.total=null
  info.received=0
  if(!file){
    file=out+'.archive'
    await downloadArchive(meta.url,file,job,request)
  }
  signal.throwIfAborted()
  info.phase='verifying'
  const sum=createHash('sha512')
  for await(const data of createReadStream(file,{signal}))sum.update(data)
  if(sum.digest(meta.sha512.length===128?'hex':'base64')!==meta.sha512)throw Error('Invalid package digest')
  signal.throwIfAborted()
  info.phase='installing'
  if(raw){
    const {copyFile}=await import('node:fs/promises')
    await copyFile(file,join(out,'agy.exe'))
  }else{
    await exec(tool('tar'),['-xf',file,'-C',out],{...flags,signal,env:{...process.env,TAR_OPTIONS:'',GZIP:''}})
  }
}
export function manager(root,{request=fetch}={}){
  const running=new Map(),changing=new Set(),disabled=new Set()
  // Only touch a versioned Mygent-managed package. A system CLI and all
  // authentication profiles live outside of this directory.
  async function privateFolder(id){
    const {dir}=entry(id)
    const parent=dirname(dir)
    await mkdir(parent,{recursive:true,mode:0o700})
    const actual=await realpath(root)
    if(await realpath(parent)!==join(actual,'providers'))throw Error('Unexpected provider directory.')
    try{
      const info=await lstat(dir)
      if(!info.isDirectory()||info.isSymbolicLink()||await realpath(dir)!==join(actual,'providers',relative(parent,dir)))
        throw Error('Unexpected package directory.')
      return dir
    }catch(e){if(e.code!=='ENOENT')throw e}
  }
  function flag(id){return join(root,'providers','disabled-'+id)}
  async function configuration(id){
    entry(id)
    try{await lstat(flag(id));disabled.add(id)}
    catch(e){if(e.code!=='ENOENT')throw e;disabled.delete(id)}
    const installed=await enable(id)
    let previous=false
    if(!installed){
      const base=join(root,'providers')
      const rows=await readdir(base,{withFileTypes:true}).catch(()=>[])
      for(const item of rows){
        if(!item.isDirectory()||!item.name.startsWith(id+'-'+platform+'-')||join(base,item.name)===entry(id).dir)continue
        if(await lstat(join(base,item.name,'ready')).then(s=>s.isFile(),()=>false)){previous=true;break}
      }
    }
    return {installed,previous,version:entry(id).meta.version,disabled:disabled.has(id)}
  }
  async function configure({id,action}={}){
    entry(id)
    if(!['enable','disable','remove'].includes(action))throw Error('Unknown plugin action.')
    if(running.has(id)||changing.has(id))throw Error('Plugin busy.')
    changing.add(id)
    try{
      const folder=await privateFolder(id)
      if(action==='enable'){
        try{await rmdir(flag(id))}catch(e){if(e.code!=='ENOENT')throw e}
        disabled.delete(id)
        await enable(id)
      }else{
        // Fail closed even if a locked binary prevents immediate removal.
        await mkdir(flag(id),{recursive:true,mode:0o700})
        disabled.add(id)
        if(action==='remove'&&folder){
          const cached=process.env[variables[id]]
          if(cached&&(cached===folder||cached.startsWith(folder+'/')||cached.startsWith(folder+'\\')))delete process.env[variables[id]]
          await rm(folder,{recursive:true,maxRetries:3})
        }
      }
      return true
    }finally{changing.delete(id)}
  }
  function entry(id){
    if(!Object.hasOwn(variables,id)||!releases?.[id])throw Error('Unsupported plugin')
    const meta=releases[id]
    const dir=join(root,'providers',id+'-'+platform+'-'+meta.version)
    return {meta,dir}
  }
  async function enable(id){
    const {dir,meta}=entry(id)
    let bin
    try{
      if((await readFile(join(dir,'ready'),'utf8'))!==meta.sha512)return false
      if(id==='codex'){
        const vendor=join(dir,'package','vendor')
        const [target]=await readdir(vendor)
        bin=join(vendor,target,'bin',windows?'codex.exe':'codex')
      }else if(id==='copilot')bin=dir
      else if(id==='agy')bin=join(dir,windows?'agy.exe':'antigravity')
      else bin=join(dir,'package',windows?'claude.exe':'claude')
      await access(bin)
      if(!windows&&id!=='copilot')await chmod(bin,0o700)
      process.env[variables[id]]=bin
      return true
    }catch{return false}
  }
  async function install(id,offline,job){
    if(await enable(id))return true
    const {meta,dir}=entry(id)
    await mkdir(dirname(dir),{recursive:true,mode:0o700})
    const stage=await mkdtemp(dir+'-')
    try{
      const content=join(stage,'content')
      await mkdir(content)
      if(id==='copilot'){
        const packages=Object.entries(sdk).filter(([name,p])=>name&&(!p.os||p.os.includes(process.platform))&&
          (!p.cpu||p.cpu.includes(process.arch))&&!name.includes('linuxmusl'))
        job.info.count=packages.length
        for(const [name,p] of packages){
          const out=await mkdtemp(join(stage,'sdk-'))
          await unpack({url:p.resolved,sha512:p.integrity.replace(/^sha512-/,'')},null,out,job,request)
          const slot=join(content,name)
          await mkdir(dirname(slot),{recursive:true})
          await rename(join(out,'package'),slot)
        }
      }else await unpack(meta,offline,content,job,request,id==='agy'&&windows)
      job.signal.throwIfAborted()
      job.info.phase='finishing'
      await writeFile(join(content,'ready'),meta.sha512)
      await rename(content,dir)
      if(!await enable(id))throw Error('Missing executable')
      return true
    }finally{await rm(stage,{recursive:true,force:true,maxRetries:4})}
  }
  return {
    configure,
    allowed:id=>!disabled.has(id)&&!changing.has(id),
    async list(){
      const list={}
      for(const id of Object.keys(variables))if(releases?.[id])list[id]=await configuration(id)
      return list
    },
    progress(){return Array.from(running.values(),job=>({...job.info}))},
    download({id,action}={}){
      return running.get(id)?.command(action)??false
    },
    async ensure(id,offline){
      entry(id)
      if(disabled.has(id)||changing.has(id))throw Error("Enable this plugin in Plugins first.")
      if(!running.has(id)){
        const job=transfer(id)
        running.set(id,job)
        job.promise=install(id,offline,job).catch(error=>{
          if(job.signal.aborted)throw cancelled()
          throw error
        }).finally(()=>running.delete(id))
      }
      return running.get(id).promise
    }
  }
}
