import {send,read,checkedUrl,checkedArchive,googleDrive,oneDrive,dropbox,seal,materialFor,archiveKey} from './cloud.js'
import {un64,b64} from './backup.js'
const format='mygent-checkpoint-v1'
const max=24*1024*1024
const enc=new TextEncoder(),decode=bytes=>new TextDecoder('utf8',{fatal:true}).decode(bytes)
async function transform(input,stream){
  const reader=new Blob([input]).stream().pipeThrough(stream).getReader()
  const chunks=[]
  let size=0
  try{
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      if((size+=value.length)>max)throw Error('Backup exceeds 24 MiB uncompressed.')
      chunks.push(value)
    }
    return await new Blob(chunks).arrayBuffer()
  }finally{await reader.cancel().catch(()=>{})}
}
export async function pack(data,material){
  const input=enc.encode(JSON.stringify(data))
  if(input.length>max)throw Error('Backup exceeds 24 MiB uncompressed.')
  return seal(await transform(input,new CompressionStream('gzip')),material,format)
}
export async function unpack(input,material){
  const archive=JSON.parse(checkedArchive(input,[format]))
  const key=await archiveKey(material,un64(archive.salt),'decrypt')
  try{
    const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(archive.iv),additionalData:enc.encode(format)},key,un64(archive.ciphertext))
    return JSON.parse(decode(await transform(data,new DecompressionStream('gzip'))))
  }catch{throw Error('Incorrect backup password or damaged checkpoint.')}
}
export async function fingerprint(body){
  return b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(body))))
}
const json=async response=>JSON.parse(await read(response,2*1024*1024))
const pattern=/^chat-([a-f0-9]{32})\.json$/
const graph='https://graph.microsoft.com/v1.0/me/drive/root'
const drive='https://www.googleapis.com/drive/v3/files'
const rpc='https://api.dropboxapi.com/2/files/'
const mime='application/vnd.google-apps.folder'

export function folderOptions({target,url,token}){
  if(token&&/[^\x20-\x7e]/.test(token))throw Error('Invalid access token.')
  if(!['google','onedrive','dropbox','webdav','custom'].includes(target))throw Error('Use a folder service. Single-use S3 links only support manual archives.')
  if(['webdav','custom'].includes(target)){
    const root=checkedUrl(url,true)
    if(!root.pathname.endsWith('/')||root.search)throw Error('Enter a WebDAV base folder URL ending in / without query parameters.')
    url=new URL('Mygent/',root).href
  }else if(url||!token)throw Error('Enter the service access token and leave the URL or ID empty.')
  return {target,url,token}
}

export async function folder(options,signal){
  const {target,url,token}=folderOptions(options)
  const auth=token?{Authorization:/^Bearer /i.test(token)||target==='webdav'&&/^Basic /i.test(token)?token:'Bearer '+token}:{}
  const post=(dest,data)=>send(dest,'POST',{...auth,'Content-Type':'application/json'},JSON.stringify(data),signal).then(json)
  // Provider metadata is an index. Never follow arbitrary links with credentials.
  const entries=new Map()
  function add(name,id,revision){
    const key=pattern.exec(name)?.[1]
    if(!key)return
    if(entries.has(key)||entries.size>=5000)throw Error('Duplicate chat name or too many backups.')
    entries.set(key,{id,revision:String(revision||'')})
  }
  let parent
  if(target==='google'){
    const list=async(q,each)=>{
      let token=''
      for(let n=0;n<10;n++){
        const params=new URLSearchParams({q:q+' and trashed = false',fields:'nextPageToken,files(id,name,version)',pageSize:'1000'})
        if(token)params.set('pageToken',token)
        const data=await json(await send(drive+'?'+params,'GET',auth,undefined,signal))
        for(const f of data.files||[])each(f)
        if(!data.nextPageToken)return
        token=data.nextPageToken
      }
      throw Error('Too many Drive entries.')
    }
    const matches=[]
    await list("'root' in parents and name = 'Mygent' and mimeType = '"+mime+"'",f=>matches.push(f))
    if(matches.length>1)throw Error('Google Drive has more than one Mygent folder.')
    parent=(matches[0]||await post(drive,{name:'Mygent',mimeType:mime})).id
    if(!/^[\w-]{1,256}$/.test(parent||''))throw Error('Invalid Drive folder.')
    await list("'"+parent+"' in parents",f=>add(f.name,f.id,f.version))
  }else if(target==='onedrive'){
    let next=graph+':/Mygent:/children?$select=name,eTag&$top=500'
    for(let n=0;next;n++){
      if(n>=30||!next.startsWith('https://graph.microsoft.com/v1.0/me/drive/'))throw Error('Unexpected OneDrive page.')
      let data
      try{data=await json(await send(next,'GET',auth,undefined,signal))}
      catch(e){
        if(n||e.status!==404)throw e
        await post(graph+'/children',{name:'Mygent',folder:{},'@microsoft.graph.conflictBehavior':'fail'})
        break
      }
      for(const f of data.value)add(f.name,null,f.eTag)
      next=data['@odata.nextLink']
    }
  }else if(target==='dropbox'){
    let data
    try{data=await post(rpc+'list_folder',{path:'/Mygent'})}
    catch(e){
      if(e.status!==409)throw e
      await post(rpc+'create_folder_v2',{path:'/Mygent'})
      data=await post(rpc+'list_folder',{path:'/Mygent'})
    }
    for(let n=0;;n++){
      if(n>=30)throw Error('Too many Dropbox pages.')
      for(const f of data.entries)add(f.name,null,f.rev)
      if(!data.has_more)break
      data=await post(rpc+'list_folder/continue',{cursor:data.cursor})
    }
  }else{
    const list=()=>send(url,'PROPFIND',{...auth,Depth:'1','Content-Type':'application/xml'},'<propfind xmlns="DAV:"><prop><getetag/></prop></propfind>',signal)
    let response
    try{response=await list()}
    catch(e){
      if(e.status!==404)throw e
      await (await send(url,'MKCOL',auth,undefined,signal)).body?.cancel()
      response=await list()
    }
    const raw=await read(response,2*1024*1024)
    if(/<!DOCTYPE|<!ENTITY/i.test(raw))throw Error('Invalid WebDAV response.')
    const doc=new DOMParser().parseFromString(raw,'application/xml')
    if(doc.documentElement.localName!=='multistatus')throw Error('A WebDAV folder is required.')
    for(const el of doc.getElementsByTagNameNS('DAV:','response')){
      const field=k=>el.getElementsByTagNameNS('DAV:',k)[0]?.textContent
      const file=new URL(field('href'),url)
      if(file.href.startsWith(url))add(file.href.slice(url.length),null,field('getetag'))
    }
  }
  return {entries,material:await materialFor(options.password),async request(key,body,signal,expectedHash){
    if(!/^[a-f0-9]{32}$/.test(key))throw Error('Invalid chat key.')
    const upload=body!==undefined,name='chat-'+key+'.json'
    if(upload)body=checkedArchive(body,[format])
    let r
    if(target==='google'){
      const id=entries.get(key)?.id||''
      r=await googleDrive(id,upload,name,body,auth,signal,parent)
      if(upload){entries.set(key,{id:r});return}
    }else if(target==='onedrive')r=await oneDrive(upload,name,body,auth,signal,true)
    else if(target==='dropbox')r=await dropbox(upload,'Mygent/'+name,body,auth,signal)
    else {
      const headers={...auth}
      if(upload){
        headers['Content-Type']='application/json'
        const revision=entries.get(key)?.revision
        if(!entries.has(key))headers['If-None-Match']='*'
        else if(/^"[^"\r\n]*"$/.test(revision))headers['If-Match']=revision
        else {
          // Some WebDAV servers omit ETags or hide them through CORS.
          // Compare bytes before updating, then use a strong tag if GET exposed it.
          const current=await send(url+name,'GET',auth,undefined,signal)
          if(!expectedHash||expectedHash!==await fingerprint(checkedArchive(await read(current),[format])))
            throw Object.assign(Error('Cloud changed during upload.'),{status:412})
          const tag=current.headers.get('etag')
          if(/^"[^"\r\n]*"$/.test(tag))headers['If-Match']=tag
        }
      }
      r=await send(url+name,upload?'PUT':'GET',headers,body,signal)
      if(upload)entries.set(key,{revision:r.headers.get('etag')||''})
    }
    if(upload)await r.body?.cancel()
    else return checkedArchive(await read(r),[format])
  }}
}
