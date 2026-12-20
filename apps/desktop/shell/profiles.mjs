import {mkdir,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

// Names exposed to the renderer are opaque handles. It can never choose a path.
export async function profileStore(home){
  const base=join(home,'profiles')
  const first=join(base,'codex')
  await mkdir(first,{recursive:true,mode:0o700})
  const profiles=new Map([['',undefined],['Mygent',first]])
  const agyProfiles=new Map([["",undefined]])
  for(const entry of await readdir(base,{withFileTypes:true})){
    if(entry.isDirectory()&&/^a-[0-9a-f]{32}$/.test(entry.name))
      agyProfiles.set(entry.name,join(base,entry.name))
    if(entry.isDirectory()&&/^p-[0-9a-f]{32}$/.test(entry.name))
      profiles.set(entry.name,join(base,entry.name))
  }
  let creating=false
  async function create(provider='codex'){
    if(!['codex','antigravity'].includes(provider))throw Error('Unknown profile type')
    const google=provider==='antigravity'
    const store=google?agyProfiles:profiles
    if(creating||store.size>=33)throw Error('Cannot create another profile')
    creating=true
    try{
      const id=(google?'a-':'p-')+randomUUID().replaceAll('-','')
      const path=join(base,id)
      await mkdir(path,{mode:0o700})
      store.set(id,path)
      return id
    }finally{creating=false}
  }
  return {profiles,agyProfiles,create}
}
