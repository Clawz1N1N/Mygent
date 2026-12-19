import {mkdir,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

// Names exposed to the renderer are opaque handles. It can never choose a path.
export async function profileStore(home){
  const base=join(home,'profiles')
  const first=join(base,'codex')
  await mkdir(first,{recursive:true,mode:0o700})
  const profiles=new Map([['',undefined],['Mygent',first]])
  for(const entry of await readdir(base,{withFileTypes:true})){
    if(entry.isDirectory()&&/^p-[0-9a-f]{32}$/.test(entry.name))
      profiles.set(entry.name,join(base,entry.name))
  }
  let creating=false
  async function create(){
    if(creating||profiles.size>=33)throw Error('Cannot create another profile')
    creating=true
    try{
      const id='p-'+randomUUID().replaceAll('-','')
      const path=join(base,id)
      await mkdir(path,{mode:0o700})
      profiles.set(id,path)
      return id
    }finally{creating=false}
  }
  return {profiles,create}
}
