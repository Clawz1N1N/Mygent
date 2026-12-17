// Browser workspace. Separate project roots, no OS paths or process execution.
import {reviewPath,reviewPipeline,explainAccess} from './permissions.js'
import {hasIOSDisk,selectIOSDisk} from './ios-files.js'
import {hasAndroidDisk,selectAndroidDisk} from './android-files.js'
const max=1048576
const bytes=s=>new TextEncoder().encode(s)
export function resolvePath(cwd,raw='.'){
  if(typeof raw!=='string'||/[\0-\x1f\\:]/u.test(raw)||raw.length>1024)throw Error('Invalid path')
  const parts=raw.startsWith('/')?[]:cwd.split('/').filter(Boolean)
  for(const p of raw.split('/')){
    if(!p||p==='.')continue
    if(p==='..'){if(!parts.length)throw Error('Outside the workspace');parts.pop()}
    else if(p.length>192||/[. ]$/.test(p))throw Error('Invalid path component')
    else parts.push(p)
  }
  return '/'+parts.join('/')
}
function directory(file){return file.slice(0,file.lastIndexOf('/'))||'/'}
function base(file){return file.split('/').at(-1)}
function check(text){
  if(typeof text!=='string'||bytes(text).length>max||text.includes('\0'))throw Error('Expected UTF-8 text up to 1 MiB')
  return text
}
export class Disk{
  constructor(root){this.root=root;this.cwd='/'}
  path(input){return resolvePath(this.cwd,input)}
  async folder(path,create=false){
    let dir=this.root
    for(const p of this.path(path).split('/').filter(Boolean))dir=await dir.getDirectoryHandle(p,{create})
    return dir
  }
  async list(path='.'){
    const dir=await this.folder(path),rows=[]
    for await(const [name,item] of dir.entries()){
      if(rows.length>=2000)throw Error('Directory has over 2,000 entries')
      rows.push(name+(item.kind==='directory'?'/':''))
    }
    return rows.sort()
  }
  async read(input){
    const path=this.path(input)
    const dir=await this.folder(directory(path))
    const file=await (await dir.getFileHandle(base(path))).getFile()
    if(file.size>max)throw Error('File exceeds 1 MiB')
    return check(new TextDecoder('utf8',{fatal:true}).decode(await file.arrayBuffer()))
  }
  async prior(path){
    try{return await this.read(path)}catch(e){if(e.name==='NotFoundError')return null;throw e}
  }
  async write(input,text,expected=null){
    check(text)
    const path=this.path(input)
    if(!base(path))throw Error('Choose a file name')
    const dir=await this.folder(directory(path))
    const save=async()=>{
      if(await this.prior(path)!==expected)throw Error('File changed or already exists. Reopen it before writing.')
      const handle=await dir.getFileHandle(base(path),{create:true})
      const stream=await handle.createWritable()
      try{await stream.write(text);await stream.close()}
      catch(e){await stream.abort().catch(()=>{});throw e}
      if(await this.read(path)!==text)throw Error('Could not verify saved file')
      return 'Saved '+path+' · '+bytes(text).length+' bytes'
    }
    return navigator.locks?navigator.locks.request('mygent.workspace.'+path,save):save()
  }
  async remove(input){
    const path=this.path(input)
    if(!base(path)||this.cwd===path||this.cwd.startsWith(path+'/'))throw Error('Cannot remove the working directory')
    await (await this.folder(directory(path))).removeEntry(base(path),{recursive:false})
  }
}
// Some WKWebView and Android WebView builds expose IndexedDB without OPFS.
// Keep a separate transactional store so file contents never enter profile sync.
class PrivateDisk extends Disk{
  constructor(db,project){
    super(null)
    this.db=db
    this.key=project||'personal'
  }
  async transaction(write,fn){
    return new Promise((resolve,reject)=>{
      const tx=this.db.transaction('trees',write?'readwrite':'readonly')
      const store=tx.objectStore('trees'),get=store.get(this.key)
      let result
      get.onsuccess=()=>{
        const tree=get.result||new Map([['/',null]])
        try{
          result=fn(tree)
          if(write)store.put(tree,this.key)
        }catch(error){tx.abort();reject(error)}
      }
      tx.onabort=()=>reject(tx.error||Error('Storage unavailable'))
      tx.oncomplete=()=>resolve(result)
    })
  }
  folder(path,create=false){
    const full=this.path(path)
    return this.transaction(create,tree=>{
      let current=''
      for(const part of full.split('/').filter(Boolean)){
        current+='/'+part
        if(!tree.has(current)&&create)tree.set(current,null)
        if(tree.get(current)!==null)throw Error('Missing directory')
      }
    })
  }
  list(path='.'){
    const full=this.path(path)
    return this.transaction(false,tree=>{
      if(tree.get(full)!==null)throw Error('Missing directory')
      return [...tree].filter(([name])=>name!=='/'&&directory(name)===full)
        .map(([name,value])=>base(name)+(value===null?'/':'')).sort()
    })
  }
  read(path){
    const full=this.path(path)
    return this.transaction(false,tree=>{
      if(!tree.has(full))throw new DOMException('File missing','NotFoundError')
      if(tree.get(full)===null)throw Error('Choose a file')
      return tree.get(full)
    })
  }
  write(path,text,expected=null){
    const full=this.path(path)
    check(text)
    return this.transaction(true,tree=>{
      if(tree.get(directory(full))!==null||tree.get(full)===null)throw Error('Invalid file location')
      if((tree.get(full)??null)!==expected)throw Error('File changed or already exists. Reopen it before writing.')
      tree.set(full,text)
      if(tree.size>2000||[...tree.values()].reduce((n,v)=>n+(v?.length||0),0)>8000000)throw Error('Project storage full')
      return 'Saved '+full+' · '+bytes(text).length+' bytes'
    })
  }
  remove(path){
    const full=this.path(path)
    return this.transaction(true,tree=>{
      if(!tree.has(full)||full===this.cwd||full==='/'||[...tree.keys()].some(p=>p.startsWith(full+'/')))throw Error('Path missing or directory in use')
      tree.delete(full)
    })
  }
}
export async function projectDisk(projectId){
  const key='mygent.files.backend.'+(projectId||'personal')
  const prior=localStorage.getItem(key)
  if(prior!=='idb'&&navigator.storage?.getDirectory){
    try{
      const root=await navigator.storage.getDirectory()
      const container=await root.getDirectoryHandle('mygent-workspaces',{create:true})
      const disk=new Disk(await container.getDirectoryHandle(projectId||'personal',{create:true}))
      if(!disk.root.getFileHandle)throw Error('File access unavailable')
      localStorage.setItem(key,'opfs')
      return disk
    }catch(e){if(prior==='opfs')throw e}
  }
  if(prior==='opfs')throw Error('Private file system unavailable. Reopen with the original browser.')
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open('mygent.private-files',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('trees')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>resolve(request.result)
  })
  localStorage.setItem(key,'idb')
  return new PrivateDisk(db,projectId)
}

const help='pwd · ls [path] · cd path · mkdir path · touch file · cat file · cp source destination · mv source destination · rm file · echo text · wc · head [n] · tail [n] · grep text · sort · uniq · sha256 · json · clear\nUse | for filters, > to save, >> to append. Quote names containing spaces. No system shell.'
export function parseLine(text){
  if(!text.trim()||text.length>8192||/[\r\n\0]/.test(text))throw Error('Enter one command')
  const pipeline=[[]]
  let word='',quote='',started=false,redirect=null
  function push(){
    if(!started)return
    if(redirect){if(redirect.file)throw Error('Expected one destination');redirect.file=word}
    else pipeline.at(-1).push(word)
    word='';started=false
  }
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(c===quote)quote=''
    else if(quote)word+=c
    else if(c==="'"||c==='"'){quote=c;started=true}
    else if(/\s/.test(c))push()
    else if(c==='|'){push();if(redirect)throw Error('Invalid pipeline');pipeline.push([])}
    else if(c==='>'){push();if(redirect)throw Error('One destination only');redirect={append:text[i+1]==='>'};if(redirect.append)i++}
    else if(';&<`'.includes(c))throw Error('Unsupported shell operator')
    else{word+=c;started=true}
  }
  push()
  if(quote||pipeline.length>12||pipeline.some(parts=>!parts.length)||redirect&&!redirect.file)throw Error('Invalid command')
  return {pipeline,redirect}
}
export async function terminal(disk,line,approve){
  const {pipeline,redirect}=parseLine(line)
  if(disk.readOnly&&(redirect||pipeline.some(([cmd])=>['mkdir','touch','rm','cp','mv'].includes(cmd))))
    throw Error('Read-only attachment. Open an editable folder before changing files.')
  const permission=message=>{if(!approve(message))throw Error('Cancelled')}
  let data=''
  for(const [i,[cmd,...args]] of pipeline.entries()){
    const [a,b]=args,lines=data.split(/\r?\n/)
    if(['mkdir','touch','rm','cp','mv','cd'].includes(cmd)&&(pipeline.length>1||redirect))throw Error('Run file operations separately')
    if(['mkdir','touch','rm','cd','cat'].includes(cmd)&&(!a||args.length!==1))throw Error('Expected one path')
    switch(cmd){
      case 'help':return help
      case 'pwd':data=disk.cwd;break
      case 'ls':data=(await disk.list(a)).join('\n');break
      case 'cd':await disk.folder(a);disk.cwd=disk.path(a);return disk.cwd
      case 'mkdir':await disk.folder(a,true);return 'Created '+disk.path(a)
      case 'touch':return (await disk.prior(a))===null?disk.write(a,''):disk.path(a)
      case 'rm':permission('Remove '+disk.path(a)+'?');await disk.remove(a);return 'Removed '+disk.path(a)
      case 'cp':case 'mv':{
        if(!a||!b||args.length!==2)throw Error('Expected source and destination')
        const source=await disk.read(a)
        if(cmd==='mv')permission('Move '+disk.path(a)+' to '+disk.path(b)+'?')
        const saved=await disk.write(b,source)
        if(cmd==='mv'){
          if(await disk.read(a)!==source)throw Error('Source changed. Both files kept.')
          await disk.remove(a)
        }
        return saved
      }
      case 'cat':data=await disk.read(a);break
      case 'echo':data=args.join(' ')+'\n';break
      case 'grep':if(!a)throw Error('Enter a search term');data=lines.filter(v=>v.includes(args.join(' '))).join('\n');break
      case 'sort':data=lines.sort().join('\n');break
      case 'uniq':data=[...new Set(lines)].join('\n');break
      case 'head':case 'tail':{
        const n=Number(a??10)
        if(!Number.isInteger(n)||n<1||n>5000)throw Error('Choose 1–5000 lines')
        data=(cmd==='head'?lines.slice(0,n):lines.slice(-n)).join('\n')
        break
      }
      case 'json':data=JSON.stringify(JSON.parse(data),null,2);break
      case 'wc':case 'sha256':{
        if(!i&&a)data=await disk.read(a)
        if(cmd==='sha256'){
          const {digest}=await import('./plugins.js')
          data=await digest(bytes(data))
        }else data=(data.match(/\n/g)?.length||0)+' lines · '+(data.match(/\S+/gu)?.length||0)+' words · '+bytes(data).length+' bytes'
        break
      }
      default:throw Error('Unknown command. Type help.')
    }
    check(data)
  }
  if(!redirect)return data
  const old=await disk.prior(redirect.file)
  if(old!==null&&!redirect.append)permission('Replace '+disk.path(redirect.file)+'?')
  return disk.write(redirect.file,(redirect.append?old??'':'')+data,old)
}

let getProject=()=>''
export function currentProjectId(){return getProject()||''}
export function initFiles({project,attach,approval=()=>'ask'}){
  getProject=project
  const get=id=>document.getElementById(id)
  let disk,projectId,original=null,opened='',dirty=false,external=false,enabled=false
  get('applyEdit').onclick=()=>get('editReview').close('apply')
  const out=get('terminalLog'),editor=get('fileText'),path=get('filePath'),list=get('fileTree'),box=get('fileDialog')
  function print(s){out.textContent=(out.textContent+'\n'+s).slice(-50000);out.scrollTop=out.scrollHeight}
  function protect(fn){return async()=>{try{await fn()}catch(e){print(e.message)}}}
  function leave(){return !dirty||confirm('Discard unsaved edits?')}
  function load(name='',text=null){
    opened=name;path.value=name;original=text;editor.value=text??'';dirty=false
  }
  async function refresh(){
    get('diskLabel').textContent=(external?'Selected folder · '+disk.root.name:'Private project files')+' · '+disk.cwd
    list.replaceChildren()
    for(const entry of [...(disk.cwd!=='/'?['../']:[]),...await disk.list()]){
      const button=document.createElement('button')
      button.textContent=entry
      button.title=entry
      button.onclick=protect(async()=>{
        if(entry.endsWith('/')){disk.cwd=disk.path(entry);await refresh();return}
        if(leave())load(disk.path(entry),await disk.read(entry))
      })
      list.append(button)
    }
  }
  function permit(value){enabled=get('agentFiles').checked=value}
  async function reset(picked){
    const nextProject=project()
    const next=picked instanceof Disk?picked:picked?new Disk(picked):await projectDisk(nextProject)
    await disk?.close?.()
    disk?.db?.close()
    projectId=nextProject
    disk=next
    external=!!picked
    permit(false);load();out.textContent='Type help for commands.'
    await refresh()
  }
  editor.oninput=path.oninput=()=>dirty=true
  get('agentFiles').onchange=e=>permit(e.target.checked)
  get('openFiles').onclick=protect(async()=>{
    box.showModal()
    if(!disk||projectId!==project()){
      if(disk&&dirty&&!leave()){box.close();return}
      await reset()
    }else await refresh()
  })
  get('diskPrivate').onclick=protect(async()=>{if(leave())await reset()})
  const canMount=hasAndroidDisk()||hasIOSDisk()||!!window.showDirectoryPicker
  const pick=()=>hasAndroidDisk()?selectAndroidDisk(Disk):hasIOSDisk()?selectIOSDisk(Disk):window.showDirectoryPicker({mode:'readwrite'})
  get('diskMount').hidden=!canMount
  get('diskMount').onclick=protect(async()=>{if(leave())await reset(await pick())})
  get('newText').onclick=()=>{if(leave())load()}
  get('saveText').onclick=protect(async()=>{
    const file=disk.path(path.value)
    print(await disk.write(file,editor.value,file===opened?original:null))
    load(file,editor.value)
    await refresh()
  })
  get('importText').onchange=protect(async()=>{
    const f=get('importText').files[0]
    if(!f||!leave())return
    if(f.size>max)throw Error('Choose a text file up to 1 MiB')
    load('',check(new TextDecoder('utf8',{fatal:true}).decode(await f.arrayBuffer())))
    path.value=f.name;dirty=true;get('importText').value=''
  })
  get('exportText').onclick=()=>{
    if(hasIOSDisk()&&window.webkit.messageHandlers.mygentSave){
      window.webkit.messageHandlers.mygentSave.postMessage({filename:base(path.value)||'note.txt',text:editor.value})
      return
    }
    const a=document.createElement('a')
    a.download=base(path.value)||'note.txt'
    a.href=URL.createObjectURL(new Blob([editor.value],{type:'text/plain'}))
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  get('attachText').onclick=protect(async()=>{attach({name:base(path.value)||'note.txt',text:check(editor.value)});box.close()})
  const command=get('terminalCommand'),history=[]
  let cursor=0
  command.onkeydown=e=>{
    if(['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault()
      cursor=Math.min(history.length,Math.max(0,cursor+(e.key==='ArrowUp'?-1:1)))
      command.value=history[cursor]??''
    }
  }
  get('terminalForm').onsubmit=async e=>{
    e.preventDefault()
    if(!disk)return
    const line=command.value
    command.value=''
    history.push(line);cursor=history.length
    if(line==='clear'){out.textContent='';return}
    print('$ '+line)
    try{print(await terminal(disk,line,msg=>confirm(msg)));await refresh()}catch(error){print(error.message)}
  }
  async function reviewCommand(title,text,signal){
    const review=get('commandReview')
    get('commandReviewTitle').textContent=title
    get('commandReviewText').textContent=text
    review.returnValue=''
    return new Promise(resolve=>{
      const abort=()=>review.close()
      const done=()=>{
        signal?.removeEventListener('abort',abort)
        resolve(review.returnValue==='allow'&&!signal?.aborted)
      }
      signal?.throwIfAborted()
      signal?.addEventListener('abort',abort,{once:true})
      review.addEventListener('close',done,{once:true})
      review.showModal()
    })
  }
  function access(attached=null){
    if(!attached&&(!enabled||!disk||projectId!==project()))return null
    const scope=attached||disk,mode=approval()
    const rootLabel=attached?'Read-only attachment · '+attached.label:external?'Editable folder · '+disk.root.name:'Private project'
    const operation=async(action,signal)=>{
      function checkAccess(){
        signal?.throwIfAborted()
        if(!attached&&(scope!==disk||projectId!==project()||!enabled))throw Error('Workspace access changed')
      }
      checkAccess()
      if(action.tool==='terminal'){
        const line=action.command
        if(typeof line!=='string'||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(line))throw Error('Invalid command')
        const review=reviewPipeline(mode,scope,parseLine(line))
        if(review&&!await reviewCommand('Run this browser command?',rootLabel+' · '+scope.cwd+'\n\n'+line,signal))return 'Declined'
        checkAccess()
        let result
        try{result=await terminal(scope,line,msg=>confirm(msg))}
        catch(error){result='Command failed · '+error.message}
        checkAccess()
        if(!attached){print('$ '+line);print(result)}
        const limited=result.length>11975?result.slice(0,11975)+'\n[output truncated]':result
        if(review&&!await reviewCommand('Share this result with the model?',limited||'(no output)',signal))return 'Command attempted. Output withheld by user.'
        checkAccess()
        return limited
      }
      if(scope.readOnly&&action.tool==='write')return 'Read-only attachment. No change made.'
      const file=scope.path(action.path)
      if(!['list','read','write'].includes(action.tool))throw Error('Unknown workspace operation')
      const write=action.tool==='write'
      const ask=reviewPath(mode,file,write)
      if(ask&&!confirm((write?'Review proposed edit of ':'Share '+action.tool+' result with the selected model for ')+JSON.stringify(file)+' in '+rootLabel+'?'))return 'Declined'
      if(action.tool==='list')return (await scope.list(file)).join('\n')
      if(!write)return scope.read(file)
      const prior=await scope.prior(file)
      const next=check(action.content)
      checkAccess()
      if(!ask&&prior===null){
        const saved=await scope.write(file,next,null)
        if(opened===file&&!dirty)load(file,next)
        return saved
      }
      const review=get('editReview')
      get('beforeText').textContent=prior??'(new file)'
      get('afterText').textContent=next
      get('changeFile').textContent=file
      review.returnValue=''
      const accepted=await new Promise(resolve=>{
        const cancel=()=>review.close()
        signal?.addEventListener('abort',cancel,{once:true})
        review.addEventListener('close',()=>{signal?.removeEventListener('abort',cancel);resolve(review.returnValue==='apply')},{once:true})
        review.showModal()
      })
      checkAccess()
      if(!accepted)return 'Declined'
      const saved=await scope.write(file,next,prior)
      if(opened===file&&!dirty)load(file,next)
      return saved
    }
    operation.readOnly=!!scope.readOnly
    operation.scope=rootLabel
    operation.approval=mode
    return operation
  }
  access.forDisk=scope=>access(scope)
  access.canMount=canMount
  if(hasAndroidDisk())access.pickReadOnly=()=>selectAndroidDisk(Disk,true)
  access.revoke=()=>permit(false)
  access.enable=async()=>{
    if(!disk||projectId!==project()){
      if(!leave())return false
      await reset()
    }
    if(!confirm('Enable file and browser commands for this conversation in '+(external?disk.root.name:'private project files')+'? '+explainAccess(approval())))return false
    permit(true)
    return true
  }
  access.mount=async()=>{
    if(!leave())return false
    const picked=await pick()
    await reset(picked)
    permit(true)
    return true
  }
  return access
}
