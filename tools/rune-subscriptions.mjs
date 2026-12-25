// Private Rune child. Advertise the port and session only on the inherited pipe.
import { randomBytes } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { mkdir, mkdtemp, rmdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { profileStore } from '../apps/desktop/shell/profiles.mjs'
import {existingCodex,existingAntigravity,manager} from '../apps/desktop/shell/packages.mjs'
import {pathToFileURL} from 'node:url'
import { serve } from './subscriptions.mjs'

// Some Windows profiles have a configured TEMP that this process cannot
// write to. Probe with an empty directory before either CLI sees a request.
// Never retry a model call or move login files to repair a scratch path.
export async function scratchRoot(current,home){
  const probe=async dir=>rmdir(await mkdtemp(join(dir,'mygent-probe-')))
  try{
    await probe(current)
    return current
  }catch(error){
    if(!['EPERM','EACCES','EROFS','ENOENT','ENOTDIR'].includes(error.code))throw error
    const fallback=join(home,'.mygent','rune','scratch')
    await mkdir(fallback,{recursive:true,mode:0o700})
    await probe(fallback)
    return fallback
  }
}

export async function openHost(){
  const root=join(homedir(),'.mygent','rune')
  const {profiles,agyProfiles,create}=await profileStore(root)
  const plugins=manager(root)
  const systemCodex=process.env.MYGENT_CODEX_BIN||await existingCodex()
  const agy=process.env.MYGENT_AGY_BIN||await existingAntigravity()
  if(agy)process.env.MYGENT_AGY_BIN=agy
  await plugins.list()
  const token=randomBytes(32).toString('hex')
  const host=await serve({port:0,systemCodex,profiles,agyProfiles,providerAllowed:plugins.allowed,rune:{token,create,plugins}})
  const close=()=>{
    for (const {id} of plugins.progress()) plugins.download({id,action:'cancel'})
    host.close()
    host.closeAllConnections()
  }
  return {close,hello:host.address().port+' '+token+'\n'}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  // Only adjust the dedicated child host. The desktop parent owns its own env.
  if(process.platform==='win32'){
    const dir=await scratchRoot(tmpdir(),homedir()).catch(()=>null)
    if(dir)process.env.TEMP=process.env.TMP=dir
  }
  const {close,hello}=await openHost()
  process.stdin.on('end',()=>{close();setTimeout(()=>process.exit(0),1500).unref()})
  process.stdin.resume()
  process.stdout.write(hello)
}
