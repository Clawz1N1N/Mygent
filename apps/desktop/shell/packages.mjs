import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {mkdir,mkdtemp,rename,rm,readFile,writeFile,chmod,access,readdir} from 'node:fs/promises'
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
// A Windows profile created by the Codex app can have ACLs that only
// permit its own CLI. Never search the working directory for executables.
export async function existingCodex(){
  if(!windows||!process.env.LOCALAPPDATA)return
  const base=join(process.env.LOCALAPPDATA,'OpenAI','Codex','bin')
  for(const folder of (process.env.PATH||'').split(delimiter)){
    if(!isAbsolute(folder)||!/^[a-f0-9]{8,64}$/i.test(relative(base,folder)))continue
    const bin=join(folder,'codex.exe')
    try{await access(bin);return bin}catch{}
  }
}
async function unpack(meta,file,out,raw=false){
  if(!file){
    file=out+'.archive'
    if(!['registry.npmjs.org','storage.googleapis.com'].includes(new URL(meta.url).hostname))throw Error('Unknown registry')
    await exec(tool('curl'),['--disable','--fail','--silent','--location','--proto','=https','--proto-redir','=https','--connect-timeout','20','--retry','2','--max-filesize','800000000','--output',file,meta.url],flags)
  }
  const sum=createHash('sha512')
  for await(const data of createReadStream(file))sum.update(data)
  if(sum.digest(meta.sha512.length===128?'hex':'base64')!==meta.sha512)throw Error('Invalid package digest')
  if(raw){
    const {copyFile}=await import('node:fs/promises')
    await copyFile(file,join(out,'agy.exe'))
  }else{
    await exec(tool('tar'),['-xf',file,'-C',out],{...flags,env:{...process.env,TAR_OPTIONS:'',GZIP:''}})
  }
}
export function manager(root){
  const running=new Map()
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
  async function install(id,offline){
    if(await enable(id))return true
    const {meta,dir}=entry(id)
    await mkdir(dirname(dir),{recursive:true,mode:0o700})
    const stage=await mkdtemp(dir+'-')
    try{
      const content=join(stage,'content')
      await mkdir(content)
      if(id==='copilot'){
        for(const [name,p] of Object.entries(sdk)){
          if(!name||p.os&&!p.os.includes(process.platform)||p.cpu&&!p.cpu.includes(process.arch)||name.includes('linuxmusl'))continue
          const out=await mkdtemp(join(stage,'sdk-'))
          await unpack({url:p.resolved,sha512:p.integrity.replace(/^sha512-/,'')},null,out)
          const slot=join(content,name)
          await mkdir(dirname(slot),{recursive:true})
          await rename(join(out,'package'),slot)
        }
      }else await unpack(meta,offline,content,id==='agy'&&windows)
      await writeFile(join(content,'ready'),meta.sha512)
      await rename(content,dir)
      if(!await enable(id))throw Error('Missing executable')
      return true
    }finally{await rm(stage,{recursive:true,force:true})}
  }
  return {
    async list(){
      const list={}
      for(const id of Object.keys(variables))list[id]={version:entry(id).meta.version,installed:await enable(id)}
      return list
    },
    async ensure(id,offline){
      if(!running.has(id))running.set(id,install(id,offline).finally(()=>running.delete(id)))
      return running.get(id)
    }
  }
}
