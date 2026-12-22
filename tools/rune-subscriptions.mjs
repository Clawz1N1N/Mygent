// Private Rune child. Advertise the port and session only on the inherited pipe.
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { profileStore } from '../apps/desktop/shell/profiles.mjs'
import {existingCodex,existingAntigravity,manager} from '../apps/desktop/shell/packages.mjs'
import {pathToFileURL} from 'node:url'
import { serve } from './subscriptions.mjs'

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
  const {close,hello}=await openHost()
  process.stdin.on('end',()=>{close();setTimeout(()=>process.exit(0),1500).unref()})
  process.stdin.resume()
  process.stdout.write(hello)
}
