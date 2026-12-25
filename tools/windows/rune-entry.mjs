// Windows application entry. The installed Mygent.exe hosts subscriptions
// in-process and hands one short-lived capability to its native GUI over stdin.
import {isSea,getAssetKeys,getRawAsset} from 'node:sea'
import {dirname,join} from 'node:path'
import {createRequire} from 'node:module'
import {homedir} from 'node:os'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,writeFile,lstat,readFile,rename,rm} from 'node:fs/promises'

// Only the portable app carries SEA assets. Never resolve a portable module
// from the download directory or from the user's current working directory.
export async function portableRoot(cache,keys,asset){
  const files=new Map()
  const digest=createHash('sha256')
  for(const name of [...keys].sort()){
    if(!/^(mygent-rune\.exe|(?:apps\/desktop\/shell|tools(?:\/copilot)?)\/[a-z0-9-]+\.(?:cjs|mjs|json))$/.test(name))
      throw Error('Unexpected Rune asset')
    const bytes=Buffer.from(asset(name))
    digest.update(name).update('\0'+bytes.length+'\0').update(bytes)
    files.set(name,bytes)
  }
  for(const name of ['mygent-rune.exe','tools/rune-boot.cjs','tools/start-rune.mjs']){
    if(!files.has(name))throw Error('Incomplete Rune assets')
  }
  const root=join(cache,digest.digest('hex'))
  const verify=async()=>{
    const dirs=new Set([root])
    for(const name of files.keys()){
      let dir=dirname(join(root,name))
      while(!dirs.has(dir)){dirs.add(dir);dir=dirname(dir)}
    }
    for(const dir of dirs)if(!(await lstat(dir)).isDirectory())throw Error('Unexpected Rune directory')
    for(const [name,bytes] of files){
      const path=join(root,name)
      const stat=await lstat(path)
      if(!stat.isFile()||stat.size!==bytes.length||!(await readFile(path)).equals(bytes))
        throw Error('Modified portable runtime')
    }
  }
  await mkdir(cache,{recursive:true,mode:0o700})
  if(await lstat(root).catch(e=>{if(e.code!=='ENOENT')throw e})){
    await verify()
    return root
  }
  const stage=await mkdtemp(join(cache,'stage-'))
  try{
    for(const [name,bytes] of files){
      const path=join(stage,name)
      await mkdir(dirname(path),{recursive:true,mode:0o700})
      await writeFile(path,bytes,{flag:'wx',mode:0o700})
    }
    try{await rename(stage,root)}
    catch(e){
      // Another copy of the same version may have finished first.
      if(!['EEXIST','ENOTEMPTY','EPERM','EACCES'].includes(e.code))throw e
      await verify()
    }
  }finally{await rm(stage,{recursive:true,force:true})}
  return root
}

export async function startInstalled(executable,root=join(dirname(executable),'runtime')){
  const runRune=createRequire(executable)(join(root,'tools','rune-boot.cjs'))
  return runRune(join(root,'mygent-rune.exe'))
}

if(isSea()){
  try{
    const keys=getAssetKeys()
    process.env.MYGENT_RUNE_FORMAT=keys.length?'exe':'msi'
    const root=keys.length?await portableRoot(join(homedir(),'.mygent','rune','portable'),keys,getRawAsset):undefined
    process.exitCode=await startInstalled(process.execPath,root)
  }
  catch{process.exitCode=1}
}
