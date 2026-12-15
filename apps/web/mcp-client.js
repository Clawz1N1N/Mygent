import {node,button} from './ui.js'

const sessions=new Map()
const storageKey='mygent.mcp.servers.v1'
const saved=()=>{try{return JSON.parse(localStorage.getItem(storageKey)||'[]')}catch{return []}}
const changed=()=>dispatchEvent(new Event('mygent:status'))
export const connected=()=>[...sessions.values()].map(s=>s.url.host+' · '+s.tools.length+' tools')

export async function connectMcp(address,token,request=fetch){
  const url=new URL(address)
  if(url.username||url.password||url.hash||url.search||
    !(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw Error('Use HTTPS or a local HTTP endpoint without credentials or query parameters.')
  let id=0,session,version='2025-06-18'
  async function send(method,params={},notify=false){
    const headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream'}
    if(session)headers['Mcp-Session-Id']=session
    if(method!=='initialize')headers['MCP-Protocol-Version']=version
    if(token)headers.Authorization='Bearer '+token
    const msg={jsonrpc:'2.0',method,params}
    if(!notify)msg.id=++id
    const res=await request(url,{method:'POST',headers,redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(30000),body:JSON.stringify(msg)})
    if(!res.ok)throw Error('MCP HTTP '+res.status)
    if(notify){await res.body?.cancel();return}
    if(method==='initialize')session=res.headers.get('Mcp-Session-Id')
    const stream=res.headers.get('content-type')?.startsWith('text/event-stream')
    const reader=res.body.getReader(),decoder=new TextDecoder()
    let bytes=0,buffer=''
    try{
      while(true){
        const {value,done}=await reader.read()
        bytes+=value?.length||0
        if(bytes>2097152)throw Error('MCP response exceeds 2 MiB')
        buffer+=decoder.decode(value,{stream:!done})
        if(!done&&!stream)continue
        const chunks=stream?buffer.split(/\r?\n\r?\n/):[buffer]
        if(!done)buffer=chunks.pop()
        for(const chunk of chunks){
          const data=stream?chunk.split(/\r?\n/).filter(v=>v.startsWith('data:')).map(v=>v.slice(5)).join('\n'):chunk
          if(!data)continue
          const result=JSON.parse(data)
          if(result.jsonrpc!=='2.0'||result.id!==msg.id)continue
          if(result.error)throw Error(result.error.message||'MCP error')
          return result.result
        }
        if(done)throw Error('Missing MCP response')
      }
    }finally{await reader.cancel().catch(()=>{})}
  }
  const init=await send('initialize',{protocolVersion:version,clientInfo:{name:'Mygent',version:'0.3.0'},capabilities:{}})
  if(!['2025-03-26','2025-06-18','2025-11-25'].includes(init.protocolVersion))throw Error('Unsupported MCP version')
  version=init.protocolVersion
  await send('notifications/initialized',{},true)
  const client={url,tools:[],async refresh(){
    const tools=[]
    let cursor
    for(let page=0;page<50;page++){
      const result=await send('tools/list',cursor?{cursor}:{})
      if(!Array.isArray(result.tools)||!result.tools.every(t=>typeof t.name==='string'))throw Error('Invalid MCP tool list')
      tools.push(...result.tools)
      if(!result.nextCursor){client.tools=tools;return}
      cursor=result.nextCursor
    }
    throw Error('Too many tool pages')
  },call:(name,args)=>send('tools/call',{name,arguments:args})}
  await client.refresh()
  return client
}

export function manageMcp(){
  const dialog=node('dialog'),header=node('div',null,'row')
  header.append(node('h2','MCP'),button('x','Close',()=>dialog.close()))
  header.lastChild.classList.add('push')
  const field=(name,type)=>{
    const label=node('label',name),input=node('input')
    input.type=type
    input.autocomplete='off'
    label.append(input)
    dialog.append(label)
    return input
  }
  dialog.append(header,node('p','Streamable HTTP · Connect only to trusted servers. Credentials stay in this tab. Tool results are displayed here.'))
  const url=field('Server URL','url'),token=field('Bearer token (optional)','password')
  const list=node('div'),output=node('pre'),catalog=node('select')
  const save=node('label','Remember address for workspace sync (token excluded)')
  const remember=node('input')
  remember.type='checkbox'
  save.append(remember)
  catalog.setAttribute('aria-label','Saved MCP addresses')
  function options(){
    catalog.replaceChildren(new Option('Saved MCP addresses',''))
    for(const entry of saved())catalog.add(new Option(entry,entry))
    catalog.hidden=!saved().length
  }
  options()
  catalog.onchange=()=>{url.value=catalog.value;token.value=''}
  url.oninput=()=>{token.value=''}
  const remove=node('button','Forget saved address')
  remove.onclick=()=>{
    localStorage.setItem(storageKey,JSON.stringify(saved().filter(x=>x!==url.value)))
    options()
    url.value=token.value=''
  }
  dialog.append(catalog,save,remove)
  async function run(b,fn){
    b.disabled=true
    output.textContent='Connecting…'
    try{output.textContent=await fn()||''}catch(e){output.textContent=e.message}finally{b.disabled=false}
  }
  function draw(){
    list.replaceChildren()
    for(const [key,client] of sessions){
      const select=node('select'),args=node('textarea'),schema=node('pre')
      select.setAttribute('aria-label','Tool')
      args.setAttribute('aria-label','JSON arguments')
      for(const tool of client.tools)select.add(new Option(tool.name,tool.name))
      select.onchange=()=>{schema.textContent=JSON.stringify(client.tools[select.selectedIndex]?.inputSchema,null,2)||'';args.value='{}'}
      select.onchange()
      const call=node('button','Run tool'),disconnect=node('button','Disconnect'),check=node('button','Refresh')
      call.disabled=!select.length
      call.onclick=()=>run(call,async()=>{
        const params=JSON.parse(args.value)
        if(!params||Array.isArray(params)||typeof params!=='object')throw Error('Enter a JSON object')
        if(confirm('Run '+select.value+' on '+key+' with these arguments?\n'+args.value))return JSON.stringify(await client.call(select.value,params),null,2)
      })
      check.onclick=()=>run(check,async()=>{try{await client.refresh()}catch(e){sessions.delete(key);throw e}finally{draw()}})
      disconnect.onclick=()=>{sessions.delete(key);draw()}
      const row=node('div',null,'row')
      row.append(call,check,disconnect)
      list.append(node('h3',key),select,schema,args,row)
    }
    changed()
  }
  const connect=node('button','Connect','primary')
  connect.onclick=()=>run(connect,async()=>{
    const key=token.value
    token.value=''
    const client=await connectMcp(url.value,key)
    if(remember.checked){
      localStorage.setItem(storageKey,JSON.stringify([...new Set([...saved(),client.url.href])]))
      options()
    }
    sessions.set(client.url.href,client)
    draw()
  })
  dialog.append(connect,list,output)
  document.body.append(dialog)
  dialog.onclose=()=>dialog.remove()
  draw()
  dialog.showModal()
}
