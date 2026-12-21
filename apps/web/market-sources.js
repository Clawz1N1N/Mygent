// Catalogs only supply metadata. User-selected GitHub candidates go through
// repositorySource and scanPackage in Mygent. No provider CLI is invoked.
export const catalogs=[
  ['claude','Claude Code','claude-code-plugin','anthropics/claude-plugins-official','.claude-plugin/marketplace.json'],
  ['codex','Codex','codex-plugin','openai/plugins','.agents/plugins/marketplace.json'],
  ['opencode','OpenCode','opencode-plugin'],
  ['pi','Pi','pi-package'],
  ['kiro','Kiro','kiro-cli'],
  ['amazonq','Amazon Q','amazon-q-cli'],
  ['kilo','Kilo Code','kilocode'],
  ['hermes','Hermes','hermes-agent'],
  ['cursor','Cursor','cursor-plugin'],
  ['cline','Cline','cline'],
  ['continue','Continue','continue-dev'],
  ['gemini','Gemini','gemini-cli-extension'],
  ['antigravity','Antigravity','antigravity-skills'],
  ['skills','Agent Skills','agent-skills']
]
const registry='https://registry.modelcontextprotocol.io/v0.1/servers'
const github='https://github.com/'
const checkedRepo=value=>typeof value==='string'&&/^[a-z0-9-]{1,39}\/[\w.-]{1,100}$/i.test(value)&&!value.endsWith('/.')&&!value.endsWith('/..')
const tidy=v=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ').trim().slice(0,280):''
const repoOf=link=>{
  if(typeof link!=='string')return
  const name=/^(?:git\+)?https:\/\/github\.com\/([^?#]+?)\/?$/.exec(link)?.[1].replace(/\.git$/,'')
  return checkedRepo(name)?name:undefined
}

async function json(url,signal){
  const timeout=AbortSignal.timeout(18000)
  const res=await fetch(url,{redirect:'error',referrerPolicy:'no-referrer',credentials:'omit',cache:'no-store',
    signal:signal?AbortSignal.any([signal,timeout]):timeout})
  if(!res.ok)throw Error('HTTP '+res.status)
  const reader=res.body.getReader(),chunks=[]
  let size=0
  while(true){
    const {done,value}=await reader.read()
    if(done)break
    size+=value.byteLength
    if(size>4*1024*1024){await reader.cancel();throw Error('Catalog too large')}
    chunks.push(value)
  }
  return JSON.parse(await new Blob(chunks).text())
}

export function manifestPlugins(repo,data){
  if(!checkedRepo(repo)||!Array.isArray(data?.plugins))throw Error('Invalid marketplace')
  const rows=[]
  for(const plugin of data.plugins){
    const source=plugin?.source
    const local=typeof source==='string'||source?.source==='local'
    const name=local?repo:repoOf(source?.url)
    if(!name||!tidy(plugin.name)||plugin.policy?.installation==='NOT_AVAILABLE')continue
    const path=typeof source==='string'?source:source?.path??''
    if(typeof path!=='string'||(local&&!path.startsWith('./')))continue
    const folder=path.replace(/^\.\//,'').replace(/\/$/,'')
    if(folder&&(folder.length>300||folder.split('/').some(p=>!/^[\w.-]+$/.test(p)||p==='.'||p==='..')))continue
    const revision=local?'HEAD':source?.sha
    if(!local&&(typeof revision!=='string'||!/^[a-f0-9]{40}$/i.test(revision)))continue
    const link=github+name+(!folder&&local?'':'/tree/'+revision+(folder?'/'+folder:''))
    rows.push({name:tidy(plugin.name),description:tidy(plugin.description)||tidy(plugin.category),link,origin:'Official'})
  }
  return rows
}

async function topicPage(topic,page,query,signal){
  const url=new URL('https://api.github.com/search/repositories')
  url.search=new URLSearchParams({q:'topic:'+topic+' archived:false '+query,sort:'stars',order:'desc',per_page:50,page})
  const data=await json(url,signal)
  if(!Array.isArray(data?.items))throw Error('Invalid GitHub response')
  const items=data.items.filter(item=>checkedRepo(item?.full_name)).map(item=>({
    name:item.full_name,description:tidy(item.description),origin:'GitHub',link:github+item.full_name
  }))
  return {items,partial:data.incomplete_results||data.total_count>1000,more:page*50<Math.min(1000,data.total_count)}
}

async function npmPage(topic,page,query,signal){
  const search=new URLSearchParams({text:'keywords:'+topic+' '+query,from:(page-1)*50,size:50})
  const data=await json('https://registry.npmjs.org/-/v1/search?'+search,signal)
  if(!Array.isArray(data?.objects))throw Error('Invalid npm response')
  const items=[]
  for(const row of data.objects){
    const pkg=row?.package,name=repoOf(pkg?.links?.repository)
    if(name&&tidy(pkg.name))items.push({name:tidy(pkg.name),description:tidy(pkg.description),origin:'npm',link:github+name})
  }
  return {items,more:page*50<data.total}
}

export async function pluginPage(id,{query='',page=1,signal}={}){
  const entry=catalogs.find(row=>row[0]===id)
  if(!entry)throw Error('Unknown catalog')
  const [,,topic,repo,manifest]=entry
  const term=tidy(query).replace(/[^\p{L}\p{N}\s_.-]/gu,' ').trim().slice(0,72)
  const sources=[['GitHub',()=>topicPage(topic,page,term,signal)],['npm',()=>npmPage(topic,page,term,signal)]]
  if(repo&&page===1)sources.unshift(['Official',async()=>{
    const data=await json('https://raw.githubusercontent.com/'+repo+'/main/'+manifest,signal)
    return {items:manifestPlugins(repo,data).filter(row=>(row.name+' '+row.description+' '+row.link).toLowerCase().includes(term.toLowerCase()))}
  }])
  const results=await Promise.allSettled(sources.map(([,load])=>load()))
  const items=[],errors=[]
  let more=false,partial=false
  for(const [i,result] of results.entries()){
    if(result.status==='rejected'){
      errors.push(sources[i][0]+(/^HTTP \d+$/.test(result.reason?.message)?' '+result.reason.message:''))
      continue
    }
    items.push(...result.value.items)
    more||=!!result.value.more
    partial||=!!result.value.partial
  }
  return {items,more,partial,errors}
}

// A registry entry never authorizes a network request. Only expose public
// HTTPS Streamable HTTP endpoints, never headers, commands or URI templates.
function endpoint(raw){
  if(typeof raw!=='string'||raw.length>512||!/^https:\/\/[a-z\d.-]+(?::\d+)?(?:\/[a-z0-9@~._/-]*)?$/i.test(raw))return
  try{
    const u=new URL(raw)
    if(!/\.[a-z]{2,}$/i.test(u.hostname)||/\.(localhost|local|internal|lan|test|invalid|home|arpa)$/i.test(u.hostname))return
    if(/(?:^|\/)(?:sk-|ghp_|token\/|key\/|[a-z0-9_-]{32,})/i.test(u.pathname))return
    return u.href
  }catch{}
}
export function remoteServers(server){
  const items=[]
  for(const remote of Array.isArray(server?.remotes)?server.remotes:[]){
    if(remote?.type!=='streamable-http')continue
    const link=endpoint(remote.url)
    if(!link||remote.headers&&!Array.isArray(remote.headers))continue
    if(remote.headers?.some(h=>h?.isRequired&&tidy(h?.name).toLowerCase()!=='authorization'))continue
    items.push({name:tidy(server.title)||tidy(server.name)||new URL(link).hostname,link,
      origin:tidy(server.name),description:tidy(server.description),version:tidy(server.version),auth:!!remote.headers?.length})
  }
  return items
}
export async function mcpPage({query='',cursor='',signal}={}){
  const params=new URLSearchParams({limit:100,version:'latest'})
  if(query.trim())params.set('search',query.trim().slice(0,100))
  if(cursor)params.set('cursor',cursor)
  const data=await json(registry+'?'+params,signal)
  if(!Array.isArray(data?.servers))throw Error('Invalid registry response')
  const items=[]
  let omitted=0
  for(const entry of data.servers){
    const info=entry?._meta?.['io.modelcontextprotocol.registry/official']
    const endpoints=info?.status&&info.status!=='active'?[]:remoteServers(entry?.server)
    items.push(...endpoints)
    if(!endpoints.length)omitted++
  }
  const next=data.metadata?.nextCursor
  return {items,omitted,more:typeof next==='string'&&next.length<=1024&&next!==cursor?next:''}
}
export const documentationServers=[
  ['Microsoft Learn','https://learn.microsoft.com/api/mcp'],
  ['Cloudflare Docs','https://docs.mcp.cloudflare.com/mcp'],
  ['Context7','https://mcp.context7.com/mcp'],
  ['DeepWiki','https://mcp.deepwiki.com/mcp']
].map(([name,link])=>({name,link,origin:'Streamable HTTP'}))

export async function mcpProjects({page=1,query='',signal}={}){
  return topicPage('mcp-server',page,tidy(query).replace(/[^\p{L}\p{N}\s_.-]/gu,' ').slice(0,72),signal)
}
export async function inspectServerProject(link,signal){
  const repo=repoOf(link)
  if(!repo)throw Error('Invalid repository')
  const commit=await json('https://api.github.com/repos/'+repo+'/commits/HEAD',signal)
  if(!/^[a-f0-9]{40}$/i.test(commit?.sha))throw Error('Invalid revision')
  const manifest=await json('https://raw.githubusercontent.com/'+repo+'/'+commit.sha+'/server.json',signal)
  return remoteServers(manifest).map(item=>({...item,origin:repo+' @ '+commit.sha}))
}
