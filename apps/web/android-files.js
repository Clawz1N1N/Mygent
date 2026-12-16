import {uid} from './store.js'

export function hasAndroidDisk(){
  return typeof window!=='undefined'&&window.top===window&&
    window.location?.origin==='https://appassets.androidplatform.net'&&window.location.pathname==='/index.html'&&
    typeof window.MygentAndroid?.documents==='function'
}

// The bridge returns the selected display name and an opaque in-memory grant.
// No content URI, path outside the selection, or durable Android permission is exposed.
export function selectAndroidDisk(Disk,readOnly=false){
  if(!hasAndroidDisk())throw Error('Requires the Mygent Android application.')
  const bridge=window.MygentAndroid
  function call(action,body={}){
    const id=uid()
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>finish(Error('Folder request timed out. Reopen files before retrying a change.')),action==='select'?300000:60000)
      const parts=[]
      let length=0
      function finish(error,result){
        clearTimeout(timer)
        window.removeEventListener('mygent:folder-response',receive)
        if(error)reject(error)
        else resolve(result)
      }
      function receive(event){
        const part=event.detail
        if(part?.id!==id)return
        try{
          if(typeof part.data!=='string'||(length+=part.data.length)>10*1024*1024)throw Error('Invalid folder response')
          parts.push(part.data)
          if(!part.done)return
          const encoded=atob(parts.join('')),bytes=new Uint8Array(encoded.length)
          for(let i=0;i<bytes.length;i++)bytes[i]=encoded.charCodeAt(i)
          const result=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))
          if(result.cancelled)throw new DOMException('Folder selection cancelled','AbortError')
          if(result.missing)throw new DOMException('File missing','NotFoundError')
          if(result.error)throw Error(result.error)
          finish(null,result)
        }catch(error){finish(error)}
      }
      window.addEventListener('mygent:folder-response',receive)
      try{
        if(!bridge.documents(JSON.stringify({id,action,readOnly,...body})))throw Error('Folder bridge unavailable.')
      }catch(error){finish(error)}
    })
  }
  return call('select').then(({token,name})=>{
    if(!token||typeof name!=='string')throw Error('Choose a folder.')
    class AndroidDisk extends Disk {
      constructor(){super({name});this.readOnly=readOnly;this.label=name}
      close(){return call('close',{token}).catch(()=>{})}
      async list(path='.'){
        const result=await call('list',{token,path:this.path(path)})
        return result.entries.sort()
      }
      async folder(path,create=false){
        if(create&&readOnly)throw Error('Read-only attachment')
        await call(create?'mkdir':'folder',{token,path:this.path(path)})
      }
      async read(path){return (await call('read',{token,path:this.path(path)})).text}
      async write(path,text,expected=null){
        if(readOnly)throw Error('Read-only attachment')
        if(typeof text!=='string'||text.includes('\0')||new TextEncoder().encode(text).length>1048576)
          throw Error('Use UTF-8 text up to 1 MiB.')
        const full=this.path(path)
        const result=await call('write',{token,path:full,text,expected})
        return 'Saved '+full+' · '+result.bytes+' bytes'
      }
      async remove(path){
        if(readOnly)throw Error('Read-only attachment')
        const full=this.path(path)
        if(full==='/'||full===this.cwd||this.cwd.startsWith(full+'/'))throw Error('Cannot remove the working directory')
        await call('remove',{token,path:full})
      }
    }
    return new AndroidDisk()
  })
}
