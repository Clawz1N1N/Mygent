// The native picker returns an opaque, per-selection token. The web view
// receives only a display name and paths relative to that selection.
export function hasIOSDisk(){
  return typeof window!=='undefined'&&window.top===window&&window.location?.protocol==='mygent:'&&
    window.location.host==='localhost'&&window.location.pathname==='/index.html'&&
    typeof window.webkit?.messageHandlers?.mygentDevice?.postMessage==='function'
}

export async function selectIOSDisk(Disk){
  if(!hasIOSDisk())throw Error('Requires the Mygent iOS application.')
  const bridge=window.webkit.messageHandlers.mygentDevice
  async function call(action,body={}){
    const result=await bridge.postMessage({op:'documents',action,...body})
    if(result?.cancelled)throw new DOMException('Folder selection cancelled','AbortError')
    if(result?.missing)throw new DOMException('File missing','NotFoundError')
    if(!result||result.error)throw Error(result?.error||'Folder unavailable. Select it again.')
    return result
  }
  const {token,name}=await call('select')
  if(!token||typeof name!=='string')throw Error('No editable folder selected.')
  class IOSDisk extends Disk{
    close(){return call('close',{token}).catch(()=>{})}
    async list(path='.'){
      const result=await call('list',{token,path:this.path(path)})
      return result.entries.sort()
    }
    async folder(path,create=false){
      await call(create?'mkdir':'folder',{token,path:this.path(path)})
    }
    async read(path){return (await call('read',{token,path:this.path(path)})).text}
    async write(path,text,expected=null){
      const full=this.path(path)
      if(typeof text!=='string'||text.includes('\0')||new TextEncoder().encode(text).length>1048576)
        throw Error('Expected UTF-8 text up to 1 MiB')
      const {bytes}=await call('write',{token,path:full,text,expected})
      return 'Saved '+full+' · '+bytes+' bytes'
    }
    async remove(path){
      const full=this.path(path)
      if(full==='/'||this.cwd===full||this.cwd.startsWith(full+'/'))throw Error('Cannot remove the working directory')
      await call('remove',{token,path:full})
    }
  }
  return new IOSDisk({name})
}
