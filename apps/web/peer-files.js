// A single transfer in each direction per tab. The transport is a verified
// live session, never a chat prompt, a model attachment or the profile bundle.
import {uid} from './store.js'
import {digest} from './plugins.js'
import {b64,un64} from './backup.js'

const MiB=1024**2, maxFiles=2000, maxFile=256*MiB, maxTotal=512*MiB
const chunk=16384, maxManifest=256*1024, windowSize=32
const encode=text=>new TextEncoder().encode(text)
const decode=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes)
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h)
const bytesText=n=>n<1024?n+' B':n<MiB?(n/1024).toFixed(1)+' KiB':(n/MiB).toFixed(1)+' MiB'
const check=(ok,message='Invalid transfer data')=>{if(!ok)throw Error(message)}
const excluded=/(?:^|\/)(?:\.git|\.ssh|\.gnupg|\.aws|\.kube|\.env(?:\..*)?|\.npmrc|\.netrc|\.mygent|id_(?:rsa|ed25519|dsa|ecdsa)|credentials(?:\.json)?|node_modules)(?:\/|$)|\.(?:pem|p12|pfx|key|jks|keystore|gguf|ggml|safetensors|onnx|pt|pth|ckpt|tflite|mlmodel|mlpackage)$|(?:^|\/)(?:pytorch_model|ggml[^/]*|model|whisper[^/]*)\.bin$/i
function pathParts(path){
  check(typeof path==='string'&&path&&path.length<=768&&path===path.normalize('NFC')&&path===decode(encode(path))&&
    !/[\0-\x1f\x7f\\:*?"<>|\u202a-\u202e\u2066-\u2069]/.test(path)&&!excluded.test(path),'Unsupported or private path')
  const parts=path.split('/')
  check(parts.length<=32&&parts.every(p=>p&&encode(p).length<=192&&!/[. ]$/.test(p)&&
    !/^(?:con|nul|prn|aux|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(p)),'Unsafe path component')
  return parts
}
export function validateFiles(items,requireHash=true){
  check(Array.isArray(items)&&integer(items.length,1,maxFiles),'Select 1–2,000 files')
  const paths=new Set(),dirs=new Set()
  let total=0
  for(const item of items){
    check(item&&integer(item.size,0,maxFile),'A file exceeds 256 MiB')
    if(requireHash)check(hash(item.hash))
    const parts=pathParts(item.path)
    let key=''
    for(const part of parts.slice(0,-1)){
      key+='/'+part.toUpperCase()
      check(!paths.has(key),'Conflicting file and directory')
      dirs.add(key)
    }
    key+='/'+parts.at(-1).toUpperCase()
    check(!paths.has(key)&&!dirs.has(key),'Duplicate or conflicting path')
    paths.add(key)
    total+=item.size
    check(total<=maxTotal,'The selection exceeds 512 MiB')
  }
  return total
}

function packetBytes(packet,size){
  check(typeof packet.data==='string'&&packet.data.length===4*Math.ceil(size/3))
  const bytes=un64(packet.data)
  check(bytes.length===size)
  return bytes
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let k=0;k<8;k++)i=(i>>>1)^((i&1)?0xedb88320:0)
  return i
})
function crc32(bytes){
  let crc=0xffffffff
  for(let i=0;i<bytes.length;i++)crc=(crc>>>8)^crcTable[(crc^bytes[i])&255]
  return (crc^0xffffffff)>>>0
}
// ZIP STORE preserves bytes, relative paths and UTF-8 names without requiring
// server-side packaging or a platform-specific filesystem API.
export function buildZip(items){
  validateFiles(items)
  const data=[],central=[]
  let offset=0,dirSize=0
  for(const {path,blob,size,crc} of items){
    check(blob.size===size&&integer(crc,0,0xffffffff))
    const name=encode(path)
    for(const index of [false,true]){
      const header=new Uint8Array(index?46:30)
      const view=new DataView(header.buffer),shift=index?2:0
      view.setUint32(0,index?0x02014b50:0x04034b50,true)
      if(index)view.setUint16(4,20,true)
      view.setUint16(4+shift,20,true)
      view.setUint16(6+shift,0x0800,true)
      view.setUint16(12+shift,33,true) // January 1, 1980
      view.setUint32(14+shift,crc,true)
      view.setUint32(18+shift,size,true)
      view.setUint32(22+shift,size,true)
      view.setUint16(26+shift,name.length,true)
      if(index){
        view.setUint32(42,offset,true)
        central.push(header,name)
        dirSize+=header.length+name.length
      }else data.push(header,name,blob)
    }
    offset+=30+name.length+size
  }
  const footer=new Uint8Array(22),end=new DataView(footer.buffer)
  end.setUint32(0,0x06054b50,true)
  end.setUint16(8,items.length,true)
  end.setUint16(10,items.length,true)
  end.setUint32(12,dirSize,true)
  end.setUint32(16,offset,true)
  return new Blob([...data,...central,footer],{type:'application/zip'})
}

export function fileChannel(notify){
  let incoming,outgoing
  const active=s=>s&&(s===incoming||s===outgoing)
  const matches=(s,link,id)=>s&&s.link.id===link.id&&s.id===id
  const report=(s,text)=>notify(s.side,text,s)
  function abort(s,message,inform=true){
    if(!active(s))return
    clearTimeout(s.timeout)
    if(s===incoming)incoming=null
    else outgoing=null
    if(inform&&s.phase!=='saved')Promise.resolve().then(()=>s.link.send({kind:'files',op:'cancel',id:s.id})).catch(()=>{})
    s.wake?.()
    notify(s.side,message,null)
  }
  function touch(s){
    clearTimeout(s.timeout)
    s.timeout=setTimeout(()=>abort(s,'Transfer expired. Select the files again.'),s.phase==='review'?180000:60000)
  }
  async function send(s,op,fields={}){
    check(active(s),'Transfer stopped')
    touch(s)
    await s.link.send({kind:'files',id:s.id,op,...fields})
  }
  async function offer(link,files){
    check(!outgoing,'Finish the current outgoing transfer first')
    const total=validateFiles(files,false)
    const s=outgoing={link,id:uid(),side:'out',phase:'prepare',total,files,ack:0,sent:0}
    try{
      const items=[]
      for(const {path,blob,size} of files){
        check(blob?.size===size)
        report(s,'Hashing '+(items.length+1)+' of '+files.length)
        const signature=await digest(await blob.arrayBuffer())
        if(!active(s))return
        items.push({path,size,hash:signature})
      }
      const manifest=encode(JSON.stringify(items))
      check(manifest.length<=maxManifest,'Too many long paths. Split the batch.')
      const signature=await digest(manifest)
      for(let offset=0;offset<manifest.length;offset+=chunk){
        if(offset+chunk>=manifest.length)s.phase='review'
        await send(s,'offer',{offset,length:manifest.length,hash:signature,data:b64(manifest.subarray(offset,offset+chunk))})
      }
      if(active(s)&&s.phase==='review')report(s,'Waiting for '+link.label+' to review the file list')
    }catch(error){abort(s,error.message)}
  }
  // Bound unacknowledged frames below the loopback mTLS host's queue budget.
  // Identical pacing also bounds storage pressure when the receiver is slow.
  async function pump(s){
    try{
      const all=new Blob(s.files.map(f=>f.blob))
      for(let offset=0;offset<all.size;offset+=chunk){
        if(s.sent-s.ack>=windowSize*chunk)await new Promise(resolve=>{s.wake=resolve})
        if(!active(s))return
        const bytes=new Uint8Array(await all.slice(offset,offset+chunk).arrayBuffer())
        check(bytes.length===Math.min(chunk,all.size-offset),'File changed during transfer')
        s.sent=offset+bytes.length
        await send(s,'data',{offset,data:b64(bytes)})
      }
      s.phase='verify'
      await send(s,'end')
    }catch(error){abort(s,error.message)}
  }
  async function readOffer(s,p){
    check(s.phase==='manifest'&&p.offset===s.offset&&p.length===s.length&&p.hash===s.hash)
    const bytes=packetBytes(p,Math.min(chunk,s.length-s.offset))
    s.meta.set(bytes,s.offset)
    s.offset+=bytes.length
    if(s.offset!==s.length)return
    check(await digest(s.meta)===s.hash,'Invalid file list digest')
    const items=JSON.parse(decode(s.meta))
    s.total=validateFiles(items)
    if(!active(s))return
    s.files=items.map(({path,hash,size})=>({path,hash,size}))
    s.meta=null
    s.offset=0
    s.phase='review'
    touch(s)
    report(s,s.link.label+' offers '+s.files.length+' files · '+bytesText(s.total))
  }
  async function accept(){
    const s=incoming
    if(s?.phase!=='review')return
    s.phase='data'
    s.parts=[]
    s.blocks=[]
    report(s,'Receiving from '+s.link.label)
    try{await send(s,'accept')}catch(error){abort(s,error.message)}
  }
  async function readData(s,p){
    check(s.phase==='data'&&p.offset===s.offset&&s.offset<s.total)
    const bytes=packetBytes(p,Math.min(chunk,s.total-s.offset))
    s.parts.push(bytes)
    s.offset+=bytes.length
    if(s.parts.length===64||s.offset===s.total){
      s.blocks.push(new Blob(s.parts))
      s.parts=[]
    }
    if(s.offset%(chunk*windowSize/2)===0||s.offset===s.total){
      report(s,'Received '+bytesText(s.offset)+' / '+bytesText(s.total))
      await send(s,'ack',{offset:s.offset})
    }
  }
  async function finish(s){
    check(s.phase==='data'&&s.offset===s.total,'Incomplete file batch')
    s.phase='verify'
    const all=new Blob(s.blocks,{type:'application/octet-stream'})
    s.blocks=null
    let offset=0
    for(const item of s.files){
      if(!active(s))return
      touch(s)
      report(s,'Verifying '+item.path)
      const blob=all.slice(offset,offset+item.size,'application/octet-stream')
      const bytes=new Uint8Array(await blob.arrayBuffer())
      check(await digest(bytes)===item.hash,'File digest mismatch. Nothing saved.')
      item.crc=crc32(bytes)
      item.blob=blob
      offset+=item.size
    }
    if(!active(s))return
    s.phase='saved'
    clearTimeout(s.timeout)
    report(s,'Verified '+s.files.length+' files from '+s.link.label+'. Save before closing this tab.')
    try{await s.link.send({kind:'files',id:s.id,op:'done'})}
    catch{/* A lost acknowledgement must not discard a verified download. */}
  }
  function receive(link,p){
    if(typeof p.id!=='string'||!/^[a-f0-9]{32}$/.test(p.id))return
    if(matches(outgoing,link,p.id)){
      const s=outgoing
      if(p.op==='cancel')return abort(s,'Transfer declined or cancelled by '+link.label,false)
      if(p.op==='accept'&&s.phase==='review'){
        s.phase='send'
        touch(s)
        report(s,'Sending to '+link.label)
        void pump(s)
      }else if(p.op==='ack'&&integer(p.offset,s.ack+1,s.sent)){
        s.ack=p.offset
        touch(s)
        s.wake?.()
        s.wake=null
        report(s,'Delivered '+bytesText(s.ack)+' / '+bytesText(s.total))
      }else if(p.op==='done'&&s.phase==='verify'&&s.sent===s.total)
        abort(s,link.label+' verified '+s.files.length+' files.',false)
      return
    }
    if(p.op==='offer'&&p.offset===0&&integer(p.length,1,maxManifest)&&hash(p.hash)){
      if(incoming){
        void Promise.resolve().then(()=>link.send({kind:'files',id:p.id,op:'cancel'})).catch(()=>{})
        return
      }
      incoming={link,id:p.id,side:'in',phase:'manifest',offset:0,length:p.length,hash:p.hash,
        meta:new Uint8Array(p.length),queue:Promise.resolve(),pending:0}
    }
    const s=incoming
    if(!matches(s,link,p.id)||s.phase==='saved')return
    if(p.op==='cancel')return abort(s,'Transfer cancelled by '+link.label,false)
    if(++s.pending>windowSize*2)return abort(s,'Peer exceeded the transfer window')
    touch(s)
    // WebRTC and the pinned-host poller deliver ordered events, but their
    // handlers may overlap. Serialize verification without blocking live chat.
    s.queue=s.queue.then(async()=>{
      if(!active(s)||s.phase==='saved')return
      if(p.op==='offer')await readOffer(s,p)
      else if(p.op==='data')await readData(s,p)
      else if(p.op==='end')await finish(s)
      else throw Error('Unknown file operation')
    }).catch(error=>abort(s,error.message)).finally(()=>s.pending--)
    return s.queue
  }
  return {offer,receive,accept,
    cancel:side=>abort(side==='out'?outgoing:incoming,'Transfer closed'),
    checkLinks:links=>{
      for(const s of [incoming,outgoing])if(s&&s.phase!=='saved'&&!links.some(l=>l.id===s.link.id))
        abort(s,'Peer disconnected. Select the files again.',false)
    }}
}

function download(name,blob){
  const link=document.createElement('a')
  link.download=name
  link.href=URL.createObjectURL(blob)
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),60000)
}

async function projectBatch(){
  const {projectDisk,currentProjectId}=await import('./file-tools.js')
  const disk=await projectDisk(currentProjectId())
  const files=[]
  let skipped=0,total=0,visited=0
  async function scan(prefix){
    for(const entry of await disk.list('/'+prefix)){
      check(++visited<=10000,'Too many project entries')
      const path=prefix+entry
      if(excluded.test(path)){skipped++;continue}
      if(entry.endsWith('/')){
        pathParts(path.slice(0,-1))
        await scan(path)
      }else{
        pathParts(path)
        let blob
        if(disk.root){
          const dir=await disk.folder('/'+prefix)
          blob=await (await dir.getFileHandle(entry)).getFile()
        }else blob=new Blob([await disk.read('/'+path)])
        total+=blob.size
        check(files.length<maxFiles&&total<=maxTotal,'Split this project into smaller selections')
        files.push({path,blob,size:blob.size})
      }
    }
  }
  try{await scan('');return {files,skipped}}finally{disk.db?.close()}
}

async function importText(files){
  const {projectDisk,currentProjectId}=await import('./file-tools.js')
  const folder='/Received-'+uid().slice(0,12)
  check(files.every(f=>f.size<=MiB)&&validateFiles(files)<=6*MiB,'Import accepts UTF-8 text up to 1 MiB per file and 6 MiB total. Use ZIP for larger or binary files.')
  const text=[]
  for(const {path,blob} of files){
    const content=decode(await blob.arrayBuffer())
    check(!content.includes('\0'),'Use ZIP for binary files')
    text.push({path:folder+'/'+path,content})
  }
  if(!confirm('Create '+files.length+' text files in '+folder+' in the active private workspace? Only import trusted files.'))return ''
  const disk=await projectDisk(currentProjectId())
  try{
    check(!(await disk.list('/')).includes(folder.slice(1)+'/'),'Folder already exists')
    for(const {path,content} of text){
      await disk.folder(path.slice(0,path.lastIndexOf('/')),true)
      await disk.write(path,content)
    }
    return 'Saved to '+folder
  }catch(error){
    throw Error('Import interrupted. Check '+folder+' for partial copies. '+error.message)
  }finally{disk.db?.close()}
}

let channel
export const receiveFiles=(link,packet)=>channel?.receive(link,packet)
export function mountPeerFiles(root,getLinks,node){
  function button(label,onClick){
    const b=node('button',label)
    b.type='button'
    b.onclick=onClick
    return b
  }
  const box=node('section',null,'hub-section peer-files')
  box.append(node('h3','Project files & builds'),node('p','Send a folder, selected files or this project’s private files over a verified live link. Both sides review the list. Up to 2,000 files · 256 MiB each · 512 MiB total.'))
  const target=node('select')
  target.setAttribute('aria-label','File recipient')
  const preview=node('div'),draftInfo=node('output')
  const panels={out:node('div'),in:node('div')}
  const notice=node('output')
  notice.setAttribute('aria-live','polite')
  const protect=fn=>async()=>{
    notice.textContent=''
    try{await fn()}catch(error){notice.textContent=error.message}
  }
  const input=(label,directory)=>{
    const picker=node('input')
    picker.type='file'
    picker.multiple=true
    if(directory)picker.webkitdirectory=true
    picker.setAttribute('aria-label',label)
    picker.hidden=true
    picker.onchange=protect(()=>{
      const selection=Array.from(picker.files)
      picker.value=''
      if(!selection.length)return
      const files=[]
      for(const blob of selection){
        const path=(blob.webkitRelativePath||blob.name).normalize('NFC')
        if(!excluded.test(path))files.push({path,blob,size:blob.size})
      }
      stage(files,selection.length-files.length)
    })
    box.append(picker)
    return button(label,()=>picker.click())
  }
  function fileList(files,choose=false){
    const list=node('div')
    list.style.cssText='max-height:12rem;overflow:auto;overflow-wrap:anywhere'
    for(const item of files){
      const label=node('label',item.path+' · '+bytesText(item.size))
      if(choose){
        const include=node('input')
        include.type='checkbox'
        include.checked=true
        include.onchange=()=>{item.exclude=!include.checked;count()}
        label.prepend(include)
      }else if(item.blob){
        const info=node('details')
        info.append(node('summary','SHA-256'),node('code',item.hash))
        label.append(info,button('Save file',()=>download(item.path.split('/').at(-1),item.blob)))
      }
      list.append(label)
    }
    return list
  }
  let draft=[],skipped=0
  const count=()=>{
    const files=draft.filter(f=>!f.exclude)
    draftInfo.textContent=files.length+' selected · '+bytesText(files.reduce((n,f)=>n+f.size,0))+(skipped?' · '+skipped+' private or generated paths skipped':'')
    submit.disabled=!files.length||!target.value
  }
  function clear(){
    draft=[]
    preview.replaceChildren()
    draftInfo.textContent=''
  }
  function stage(files,ignored){
    clear()
    validateFiles(files,false)
    draft=files
    skipped=ignored
    preview.append(node('p','Review all names. Exclusions cannot detect every secret. Remove private files and local models.'),fileList(files,true),submit,button('Clear selection',clear))
    count()
  }
  const submit=button('Offer selected files',protect(async()=>{
    const link=getLinks().find(l=>l.id===target.value)
    check(link,'Choose a connected device')
    const selected=draft.filter(f=>!f.exclude)
    const total=validateFiles(selected,false)
    if(!confirm('Send '+selected.length+' files ('+bytesText(total)+') to '+link.label+' after their approval? File names and sizes will be visible now.'))return
    clear()
    await channel.offer(link,selected)
  }))
  box.append(target,input('Choose files for transfer',false))
  if('webkitdirectory' in document.createElement('input'))box.append(input('Choose folder for transfer',true))
  box.append(button('Select private project files',protect(async()=>{
    const {files,skipped}=await projectBatch()
    stage(files,skipped)
  })),draftInfo,preview,panels.out,panels.in,notice)

  const activityIds=new Map()
  channel=fileChannel((side,text,s)=>{
    const current=activityIds.get(side)
    if(current&&(!s||s.phase==='saved'||s.phase==='review'||current!=='files:'+side+':'+s.id)){
      dispatchEvent(new CustomEvent('mygent:file-progress',{detail:{id:current}}))
      activityIds.delete(side)
    }
    if(s&&s.phase!=='saved'&&s.phase!=='review'&&s.phase!=='manifest'){
      const id='files:'+side+':'+s.id
      activityIds.set(side,id)
      dispatchEvent(new CustomEvent('mygent:file-progress',{detail:{id,
        title:side==='in'?'Receiving files':'Sending files',
        status:s.phase==='data'||s.phase==='send'?bytesText(side==='in'?s.offset:s.ack)+' / '+bytesText(s.total):s.phase==='verify'?'Checking transfer integrity':'Preparing transfer',
        stop:()=>{if(activityIds.get(side)===id)channel.cancel(side)}
      }}))
    }
    const panel=panels[side]
    // Preserve the actual cancel button while progress updates arrive.
    if(s&&panel.dataset.phase===s.phase){
      panel.querySelector('output').textContent=text
      const bar=panel.querySelector('progress')
      if(bar)bar.value=side==='in'?s.offset:s.ack
      return
    }
    panel.dataset.phase=s?.phase||''
    const status=node('output',text)
    panel.replaceChildren(status)
    if(!s)return
    if(side==='in'&&s.phase==='review'){
      panel.append(fileList(s.files),button('Accept files into memory',()=>channel.accept()),button('Decline files',()=>channel.cancel('in')))
      return
    }
    if(s.phase==='saved'){
      panel.append(button('Download ZIP',protect(()=>download('Mygent-files-'+s.id.slice(0,8)+'.zip',buildZip(s.files)))),
        button('Import text into this project',protect(async()=>{notice.textContent=await importText(s.files)})),
        button('Discard files',()=>channel.cancel('in')),fileList(s.files))
      return
    }
    if(s.phase==='data'||s.phase==='send'){
      const bar=node('progress')
      bar.max=s.total||1
      bar.value=side==='in'?s.offset:s.ack
      bar.setAttribute('aria-label',side==='in'?'Received bytes':'Delivered bytes')
      panel.append(bar)
    }
    panel.append(button(side==='in'?'Cancel receiving':'Cancel sending',()=>channel.cancel(side)))
  })
  function refresh(){
    const selected=target.value,links=getLinks()
    target.replaceChildren(new Option(links.length?'Choose a recipient':'Enable a live link on both devices',''))
    for(const l of links)target.add(new Option(l.label,l.id))
    if(links.some(l=>l.id===selected))target.value=selected
    target.disabled=!links.length
    channel.checkLinks(links)
    if(draft.length)count()
  }
  target.onchange=()=>{if(draft.length)count()}
  addEventListener('mygent:links',refresh)
  refresh()
  root.append(box)
}
