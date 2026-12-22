// Foreign manifests describe data only. They cannot select an interpreter,
// contact another repository or grant access to the local computer.
import {digest,github} from './plugins.js'

const encoder=new TextEncoder()
const record=o=>o&&typeof o==='object'&&!Array.isArray(o)
const safe=path=>typeof path==='string'&&path.length<=500&&
  !/[\x00-\x1f\x7f\\:?#%\u202a-\u202e\u2066-\u2069]/u.test(path)&&
  path.split('/').every(p=>p&&p!=='.'&&p!=='..')
const excluded=/(^|\/)(\.git|node_modules|\.venv|__pycache__|vendor|dist|build|target|\.env|credentials|secrets)(\/|$)/i

export function localSource(files){
  const entries=[]
  if(!files.length||files.length>20000)throw Error('Choose a folder or files (up to 20,000 entries).')
  const root=files[0].webkitRelativePath?.split('/')[0]||''
  for(const file of files){
    const rel=file.webkitRelativePath
    if(root&&!rel?.startsWith(root+'/'))throw Error('Choose one folder at a time.')
    const path=root?rel.slice(root.length+1):file.name
    entries.push({path,size:file.size,read:async()=>file})
  }
  return {name:root||'local',source:'Local files',entries}
}

async function gitJson(url){
  const response=await fetch(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(30000)})
  if(!response.ok)throw Error('GitHub HTTP '+response.status+'. For a private or rate-limited repository, choose a local folder.')
  const reader=response.body.getReader(),chunks=[]
  let total=0
  while(true){
    const {done,value}=await reader.read()
    if(done)break
    total+=value.length
    if(total>6*1024*1024){await reader.cancel();throw Error('Large repository. Choose a local plugin folder instead.')}
    chunks.push(value)
  }
  return JSON.parse(await new Blob(chunks).text())
}

export const examples=[
  ['Pi · Remove unnecessary edits','badlogic/pi-mono','fff9c0621a431511fe4aff4dc1fd6ea6c68904c2','.pi/prompts','deslop.md'],
  ['Claude Code · Code review','anthropics/claude-plugins-official','03ee161f621d745fa84a4b88e935cebdbf446fd3','plugins/code-review','commands/code-review.md'],
  ['Codex · Build macOS apps','openai/plugins','b81fd9eb0c96f5cfa06cab4479560bdec4c52592','plugins/build-macos-apps','skills/test-triage/SKILL.md'],
  ['OpenCode · Spellcheck','anomalyco/opencode','3d7a012f4bf829704bd9c6fac94761f75eaf8691','.opencode','command/spellcheck.md'],
  ['Hermes · Meeting action items','NousResearch/hermes-agent','35ee9b9acefe61751292a3fc3383c2a4f710fbce','skills/productivity/meeting-action-items','SKILL.md'],
  ['Superpowers · Writing plans','obra/superpowers','522986dabe61efd8bee711a6ffe30df679cf6195','','skills/writing-plans/SKILL.md'],
  ['Kilo Code · Review an upstream merge','Kilo-Org/kilocode','44ee6a5462e1eab8fb408e24db685c0bf86d5851','.kilo','command/review-upstream-merge.md'],
  ['Continue · Generate unit tests','continuedev/continue','5522c6f44ca0ac3528b37244818fbfa39b5af470','.continue','prompts/core-unit-test.prompt'],
  ['Cline · Writing documentation','cline/cline','9989d14323e87ca176c90916100e9437751b9129','.clinerules','workflows/writing-documentation.md']
].map(([label,repo,commit,path,entry])=>({label,entry,url:'https://github.com/'+repo+'/tree/'+commit+(path?'/'+path:'')}))

export async function repositorySource(input,{latest=false}={}){
  const match=/^https:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)(?:\/(tree|blob)\/([a-zA-Z0-9_.-]{1,128})(?:\/(.*?))?)?\/?$/i.exec(input.trim())
  let selected
  try{selected=decodeURIComponent(match?.[5]||'')}catch{}
  const file=match?.[3]?.toLowerCase()==='blob'
  if(!match||!safe(match[1]+'/'+match[2])||!safe(match[4]||'HEAD')||selected===undefined||
    (file&&!selected)||(selected&&(!safe(selected)||excluded.test(selected))))
    throw Error('Enter a public GitHub repository, folder or portable file URL.')
  const repo=match[1]+'/'+match[2]
  const api='https://api.github.com/repos/'+repo
  const ref=latest?'HEAD':match[4]||'HEAD'
  const commit=/^[a-f0-9]{40}$/i.test(ref)?ref:(await gitJson(api+'/commits/'+ref)).sha
  if(!/^[a-f0-9]{40}$/i.test(commit))throw Error('No valid GitHub revision.')
  const folder=file?selected.split('/').slice(0,-1).join('/'):selected
  // Scope the listing on GitHub. Large monorepos can exceed the GitHub tree
  // limit or our download budget even when the plugin has only two files.
  // Each bundled example previews a portable entry point without spending
  // the GitHub tree allowance. Other URLs review the repository.
  const entry=examples.find(e=>e.url===input.trim())?.entry
  const tree=entry?{tree:[{type:'blob',mode:'100644',path:entry}],partial:true}:await gitJson(api+'/git/trees/'+commit+(folder?encodeURIComponent(':'+folder):'')+(file?'':'?recursive=1'))
  if(tree.truncated||!Array.isArray(tree.tree))throw Error('Incomplete GitHub listing. Import a local folder instead.')
  const entries=[]
  for(const item of tree.tree){
    if(item.type!=='blob'||!['100644','100755'].includes(item.mode)||!safe(item.path))continue
    const fullPath=folder?folder+'/'+item.path:item.path
    if(file&&fullPath!==selected)continue
    const path=file?fullPath:item.path
    const read=()=>github('https://raw.githubusercontent.com/'+repo+'/'+commit+'/'+fullPath.split('/').map(encodeURIComponent).join('/'))
    if(tree.partial){
      const file=await read()
      entries.push({path,size:file.size,read:async()=>file})
    }else entries.push({path,size:item.size,read})
  }
  if(!entries.length)throw Error('No regular plugin files found at this revision.')
  return {name:folder.split('/').at(-1)||match[2],source:repo+' @ '+commit+(tree.partial?' · Starter template only':'')+(selected?' · '+selected:''),entries,repository:input.trim()}
}

const families={claude:'Claude Code',codex:'Codex',hermes:'Hermes',cursor:'Cursor',antigravity:'Antigravity',kimi:'Kimi',devin:'Devin',muse:'Muse'}
function manifest(path){
  const named=/(^|\/)\.(claude|codex|hermes|cursor|antigravity|kimi|devin|muse)-plugin\/plugin\.(json|ya?ml)$/i.exec(path)
  if(named)return {family:families[named[2].toLowerCase()],root:path.slice(0,named.index+(named[1]?1:0))}
  const generic=/(^|\/)(plugin\.ya?ml|plugin\.json|gemini-extension\.json|(?:opencode|kilo|kilocode)\.jsonc?|\.kilocodemodes|\.roomodes)$/i.exec(path)
  if(generic){
    const family=/^opencode/i.test(generic[2])?'OpenCode':/^\.?kilo/i.test(generic[2])?'Kilo Code':
      /^\.roomodes/i.test(generic[2])?'Roo Code':/^gemini/i.test(generic[2])?'Gemini':/ya?ml$/i.test(path)?'Hermes':'Plugin'
    return {family,root:path.slice(0,generic.index+(generic[1]?1:0))}
  }
}

// A marketplace may have thousands of files. Scope the scan before fetching
// blobs. Never follow a marketplace's remote source or installation hooks.
export function packageFolders({entries}){
  const roots=new Set()
  for(const {path} of entries){
    if(!safe(path)||excluded.test(path))continue
    const root=manifest(path)?.root||/^((?:plugins|external_plugins|extensions)\/[^/]+\/)/.exec(path)?.[1]
    if(root)roots.add(root.slice(0,-1))
  }
  return [...roots].sort()
}
export function packageFolder(input,folder){
  if(!safe(folder)||excluded.test(folder)||!packageFolders(input).includes(folder))throw Error('Unknown plugin folder.')
  const prefix=folder+'/'
  const entries=input.entries.filter(e=>e.path.startsWith(prefix)).map(e=>({...e,path:e.path.slice(prefix.length)}))
  return {name:folder.split('/').at(-1),source:input.source+' · '+folder,entries,repository:input.repository,subfolder:folder}
}
function standardKind(path){
  if(/(^|\/)SKILL\.md$/i.test(path))return 'skill'
  if(/(^|\/)(\.?mcp\.jsonc?|mcp_config\.json|claude_desktop_config\.json|cline_mcp_settings\.json|config\.toml|\.gemini\/settings\.json|\.vscode\/settings\.json)$/i.test(path))return 'config'
  if(/(^|\/)(AGENTS(?:\.override)?|CLAUDE|GEMINI|SOUL|copilot-instructions|CONVENTIONS|QWEN|CRUSH|KIMI|CODEX|AGENT)\.md$/i.test(path))return 'instructions'
  if(/(^|\/)\.(cursorrules|windsurfrules|clinerules|roorules|kilocoderules|goosehints|aider\.instructions\.md)$/i.test(path))return 'rule'
  if(/(^|\/)agents?\/.+\.(md|toml)$/i.test(path)||/\.agent\.md$/i.test(path))return 'agent'
  if(/(^|\/)(commands?|prompts|workflows|output-styles)\/.+\.(md|toml)$/i.test(path)||/\.prompt(?:\.md)?$/i.test(path))return 'command'
  if(/(^|\/)\.continue\/checks\/.+\.md$/i.test(path))return 'command'
  if(/(^|\/)(\.(cursor|claude|windsurf|roo|continue|agent|agents|kiro|kilo|kilocode|opencode)\/(rules(?:-[\w-]+)?|steering)|\.clinerules|\.roorules|\.kilocoderules)\/.+\.mdc?$/i.test(path)||/\.instructions\.md$/i.test(path))return 'rule'
}
function jsonConfig(text,path){
  if(path.endsWith('.jsonc'))text=text.replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    v=>v.startsWith('"')?v:' ').replace(/"(?:\\.|[^"\\])*"|,(?=\s*[\]}])/g,v=>v===','?'':v)
  const data=JSON.parse(text)
  if(!record(data))throw Error('Expected a JSON object')
  return data
}
function scalar(text,key,sep=':'){
  const raw=new RegExp('^'+key+'[ \\t]*'+sep+'[ \\t]*(.*)$','m').exec(text)?.[1].trim()||''
  if(raw.startsWith('"'))try{return JSON.parse(raw)}catch{}
  return raw.replace(/^(['"])(.*)\1$/,'$2')
}
function tomlText(text,key){
  const block=new RegExp('^'+key+'[ \\t]*=[ \\t]*("""|\\x27\\x27\\x27)([\\s\\S]*?)\\1','m').exec(text)
  return block?block[2].trim():scalar(text,key,'=')
}
function markdown(text){
  const first=/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text)
  if(!first)return {body:text}
  return {name:scalar(first[1],'name'),description:scalar(first[1],'description'),body:text.slice(first[0].length)}
}
function slug(text){
  return text.toLowerCase().replace(/[^a-z0-9_.-]+/g,'-').replace(/^[.-]+|[.-]+$/g,'')||'item'
}
function safeMcp(raw){
  if(typeof raw!=='string'||raw.length>512||/[?#\\\s{}$]/.test(raw))return
  try{
    const u=new URL(raw)
    if(u.username||u.password||!(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))return
    if(/(?:^|\/)(?:sk-|ghp_|token\/|key\/|[a-z0-9_-]{32,})/i.test(decodeURIComponent(u.pathname)))return
    return u.href
  }catch{}
}

// Pi packages distribute prompt templates as files, folders or Markdown
// globs. Apply exclusions before opening any candidate file.
function piPrompts(paths,warn){
  if(!Array.isArray(paths)||paths.length>128){
    warn('Invalid Pi prompts list. Select up to 128 paths.')
    return ()=>false
  }
  const include=[],exclude=[]
  for(const item of paths){
    const rel=typeof item==='string'?item.replace(/^!?(?:\.\/)?/,'').replace(/\/$/,''):''
    const glob=/(?:^|\/)(\*\*\/)?\*\.md$/.exec(rel)
    const folder=glob?rel.slice(0,glob.index):rel
    if(!safe(rel)||excluded.test(rel)||/[*[\]]/.test(folder)){
      warn('Unsupported Pi pattern. Select prompt files directly.')
      return ()=>false
    }
    const prefix=folder?folder+'/':''
    const group=item.startsWith('!')?exclude:include
    group.push(path=>glob?path.startsWith(prefix)&&(glob[1]||!path.slice(prefix.length).includes('/')):
      path===folder||path.startsWith(prefix))
  }
  return path=>include.some(match=>match(path))&&!exclude.some(match=>match(path))
}

// Resolve conventional layouts and explicit relative paths inside the chosen
// tree. Multiple manifests in one package share the same files.
export async function scanPackage({name,source,entries,repository,subfolder}){
  const warnings=[],items=[],servers=[],packages=[],locations=[],roots=new Map()
  const available=new Map()
  let budget=0,count=0
  const warn=message=>{if(warnings.length<80)warnings.push(message)}
  for(const entry of entries){
    if(!safe(entry.path)||excluded.test(entry.path))continue
    if(available.has(entry.path))throw Error('Duplicate path. Select a single plugin folder.')
    available.set(entry.path,entry)
  }
  const cache=new Map()
  const read=async path=>{
    if(cache.has(path))return cache.get(path)
    const entry=available.get(path)
    if(!Number.isInteger(entry.size)||entry.size<0||entry.size>262144){warn('Skipped oversized file · '+path);return}
    budget+=entry.size
    if(++count>192||budget>4194304)throw Error('Select a smaller plugin folder (192 inputs and 4 MiB maximum).')
    const file=await entry.read()
    if(file.size!==entry.size)throw Error('Source changed during review. Scan again.')
    const raw=await file.arrayBuffer()
    let text
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(raw).replaceAll('\r\n','\n').trim()}
    catch{warn('Skipped non UTF-8 data · '+path);return}
    if(!text||text.includes('\0')){warn('Skipped empty or binary file · '+path);return}
    const data={text,hash:await digest(raw)}
    cache.set(path,data)
    return data
  }
  const addServer=(id,value,path)=>{
    if(servers.length>=128)throw Error('Too many MCP endpoints. Select a smaller package.')
    const url=record(value)&&!value.command&&!value.httpCommand&&!['local','stdio'].includes(value.type)&&
      value.enabled!==false&&!value.disabled&&safeMcp(value.url??value.httpUrl??value.serverUrl)
    if(!url){warn('Unsupported or sensitive MCP configuration skipped · '+path);return}
    if(!servers.some(s=>s.url===url))servers.push({name:id.slice(0,96),url,path})
  }
  const addServers=(config,path)=>{
    const map=config.mcpServers??config.mcp?.servers??config.mcp??config.servers??(standardKind(path)==='config'&&!path.endsWith('/settings.json')?config:null)
    if(record(map))for(const [id,value] of Object.entries(map))addServer(id,value,path)
  }
  const addText=async(path,kind,data,raw)=>{
    const body=typeof data.body==='string'?data.body.trim():''
    if(!body||items.length>=128){warn('Skipped empty or excess item · '+path);return}
    const title=typeof data.name==='string'&&data.name||path.split('/').at(-1).replace(/\.(mdc?|toml|prompt)$/i,'')
    const origin=[...roots.keys()].filter(root=>path.startsWith(root)).sort((a,b)=>b.length-a.length)[0]
    const prefix=roots.get(origin)||name
    const tail=slug(title==='SKILL'?path.split('/').at(-2)||name:title)
    const id='ext.'+slug(prefix).slice(0,24)+'.'+kind+'.'+tail.slice(0,31)+'.'+(await digest(encoder.encode(path))).slice(0,12)
    const description=(typeof data.description==='string'&&data.description||kind+' · '+path).slice(0,600)
    const normalized='---\nname: '+id+'\ndescription: '+JSON.stringify(description)+'\n---\n'+body
    if(encoder.encode(normalized).length>262144){warn('Normalized text exceeds 256 KiB · '+path);return}
    const pi=kind==='command'&&(piCommands?.(path)||/(?:^|\/)\.pi\/(?:agent\/)?prompts\//i.test(path)||/\/\.pi\/(?:agent\/)?prompts\/?$/.test(repository||''))
    items.push({id,kind,title:title.slice(0,128),description,body,path,source,sourceHash:raw.hash,normalized,...(pi?{dialect:'pi'}:{})})
  }
  // Foreign manifests may opt in to Mygent's text ABI. Never interpret a
  // provider's native commands. Fetch code only after the user inspects it.
  const tools=new Map(),declaredRoots=new Set()
  const referenced=new Set()
  let piCommands
  for(const path of available.keys()){
    if(path==='package.json'){
      const raw=await read(path)
      if(!raw)continue
      let pkg
      try{pkg=jsonConfig(raw.text,path)}catch{continue}
      if(!record(pkg.pi))continue
      const title=typeof pkg.name==='string'?pkg.name:name
      packages.push({family:'Pi',name:title.slice(0,128),version:typeof pkg.version==='string'?pkg.version.slice(0,48):'',path,hash:raw.hash})
      if(!roots.has('')&&![...available.keys()].some(p=>manifest(p)?.root===''))roots.set('',title)
      if(pkg.pi.prompts!==undefined)piCommands=piPrompts(pkg.pi.prompts,warn)
      if(pkg.pi.extensions||pkg.pi.themes||pkg.scripts)warn('Pi extensions, themes and package scripts skipped · '+path)
      continue
    }
    if(/(?:^|\/)(?:\.kiro|\.amazonq)\/agents\/[^/]+\.json$/i.test(name+'/'+path)||
       (name==='agents'&&/^[^/]+\.json$/i.test(path))){
      const raw=await read(path)
      if(!raw)continue
      let config
      try{config=jsonConfig(raw.text,path)}catch{warn('Invalid agent definition · '+path);continue}
      if(typeof config.prompt!=='string')continue
      const family=(name+'/'+path).includes('.amazonq/')?'Amazon Q':'Kiro'
      const title=typeof config.name==='string'?config.name:path.split('/').at(-1).slice(0,-5)
      packages.push({family,name:title.slice(0,128),version:'',path,hash:raw.hash})
      if(config.tools||config.allowedTools||config.resources||config.hooks||config.model)
        warn(family+' agent permissions, model overrides, resources and hooks skipped · '+path)
      if(record(config.mcpServers))addServers(config,path)
      let body=config.prompt,content=raw,location=path
      if(body.startsWith('file://')){
        const parts=path.split('/').slice(0,-1)
        for(const part of body.slice(7).split('/')){
          if(part==='..'&&parts.length&&parts.at(-1)!=='..')parts.pop()
          else if(part!=='.')parts.push(part)
        }
        const target=parts.join('/')
        if(!safe(target)||!available.has(target)||!/(?:\.md|\.txt)$/i.test(target)){
          warn('Missing or unsafe agent prompt · '+path)
          continue
        }
        content=await read(target)
        if(!content)continue
        body=content.text
        location=target+'#'+path
        referenced.add(target)
      }
      await addText(location,'agent',{name:title,description:config.description,body},content)
      continue
    }
    const info=manifest(path)
    if(!info)continue
    const raw=await read(path)
    if(!raw)continue
    const yaml=/ya?ml$/i.test(path)
    let config
    try{config=yaml?{name:scalar(raw.text,'name'),version:scalar(raw.text,'version')}:jsonConfig(raw.text,path)}
    catch{warn('Cannot parse manifest · '+path);continue}
    const packageName=typeof config.name==='string'&&config.name||info.root.split('/').at(-2)||name
    const version=typeof config.version==='string'?config.version:''
    packages.push({family:info.family,name:packageName.slice(0,128),version:version.slice(0,48),path,hash:raw.hash})
    if(!roots.has(info.root))roots.set(info.root,packageName)
    if(config.mygent!==undefined){
      declaredRoots.add(info.root)
      const ext=config.mygent
      if(ext?.abi!==1||!Array.isArray(ext.tools)||ext.tools.length>32)warn('Unsupported Mygent tool manifest · '+path)
      else for(const tool of ext.tools){
        const rel=typeof tool?.path==='string'?tool.path.replace(/^\.\//,''):''
        const target=info.root+rel
        const entry=available.get(target)
        const maxSize=rel.endsWith('.wasm')?262144:131072
        if(!safe(rel)||!/\.(wasm|[cm]?js|ts|py)$/.test(rel)||!entry||!Number.isInteger(entry.size)||entry.size<=0||entry.size>maxSize||
          typeof tool.id!=='string'||!/^[a-z][a-z0-9_-]{0,31}$/.test(tool.id)||
          typeof tool.sha256!=='string'||!/^[a-f0-9]{64}$/.test(tool.sha256)){
          warn('Invalid or missing tool · '+path)
          continue
        }
        const suffix=rel.split('.').at(-1)
        const id='ext.'+slug(packageName).slice(0,24)+'.'+suffix+'.'+tool.id
        const prior=tools.get(id)
        if(tools.has(id)){
          if(prior?.path!==target||prior?.sha256!==tool.sha256){
            tools.set(id,null)
            warn('Conflicting tool declarations · '+id)
          }
          continue
        }
        if(tools.size>=32)throw Error('Select a smaller package (32 tools maximum).')
        tools.set(id,{...entry,id,sha256:tool.sha256,manifest:path,manifestHash:raw.hash,
          description:typeof tool.description==='string'?tool.description.slice(0,256):''})
      }
    }
    if(config.hooks||config.plugin||config.tools||/^provides_hooks:/m.test(raw.text))warn('Executable hooks and external dependencies skipped · '+path)
    for(const [key,kind] of Object.entries({skills:'skill',commands:'command',agents:'agent',instructions:'instructions',mcpServers:'config'})){
      const paths=Array.isArray(config[key])?config[key]:[config[key]]
      for(const location of paths){
        if(typeof location!=='string')continue
        const rel=location.replace(/^\.\//,'').replace(/\/$/,'')
        if(!safe(rel)||/[*[\]]/.test(rel)){warn('Unsupported external path or glob · '+path);continue}
        if(locations.length>=256)throw Error('Too many manifest locations.')
        locations.push({path:info.root+rel,kind})
      }
    }
    addServers(config,path)
    if(info.family==='Gemini'&&typeof config.contextFileName==='string'){
      const rel=config.contextFileName.replace(/^\.\//,'')
      if(safe(rel)&&/\.md$/i.test(rel))locations.push({path:info.root+rel,kind:'instructions'})
    }
    if(['Kilo Code','Roo Code'].includes(info.family)&&Array.isArray(config.customModes)){
      for(const [index,mode] of config.customModes.slice(0,128).entries()){
        if(!record(mode))continue
        const body=[mode.roleDefinition,mode.customInstructions].filter(v=>typeof v==='string').join('\n\n')
        await addText(path+'#customModes.'+index,'agent',{name:mode.name||mode.slug,description:mode.whenToUse,body},raw)
      }
      warn('Custom modes imported as text only. Tool permissions are ignored · '+path)
    }
    if(['OpenCode','Kilo Code'].includes(info.family))for(const [section,attr] of [['command','template'],['agent','prompt']]){
      if(!record(config[section]))continue
      for(const [key,definition] of Object.entries(config[section])){
        const body=definition?.[attr]
        if(typeof body!=='string')continue
        const reference=/^\{file:(?:\.\/)?([^{}]+)\}$/.exec(body.trim())
        if(reference){
          const target=info.root+reference[1]
          if(!safe(target)||!available.has(target)||!/\.(?:md|txt)$/i.test(target)){
            warn('Missing or unsafe prompt reference · '+path)
            continue
          }
          const file=await read(target)
          if(file)await addText(target+'#'+section+'.'+key,section,{...markdown(file.text),name:key,description:definition.description},file)
        }else if(/\{(?:file|env):/.test(body))warn('Dynamic '+info.family+' substitution skipped · '+path)
        else await addText(path+'#'+section+'.'+key,section,{name:key,description:definition.description,body},raw)
      }
    }
  }
  // Resolve Codex custom roles before processing files so file order cannot
  // affect discovery. Accept only paths relative to the selected config.
  for(const path of available.keys()){
    if(!/(^|\/)config\.toml$/i.test(path))continue
    const raw=await read(path)
    if(!raw)continue
    const root=path.slice(0,-'config.toml'.length)
    for(const m of raw.text.matchAll(/^\[agents\.([\w.-]+)\][ \t]*(?:#.*)?\n([\s\S]*?)(?=^\[|(?![\s\S]))/gm)){
      const rel=scalar(m[2],'config_file','=')
      if(!rel)continue
      const target=root+rel.replace(/^\.\//,'')
      if(!safe(target)||!available.has(target)||!target.endsWith('.toml')){
        warn('Missing or unsafe Codex role reference · '+path)
        continue
      }
      if(locations.length>=256)throw Error('Too many manifest locations.')
      locations.push({path:target,kind:'agent',alias:m[1],description:scalar(m[2],'description','=')})
    }
  }
  let ignored=0
  const modules=[...tools.values()].filter(Boolean)
  for(const path of available.keys()){
    if(manifest(path)||referenced.has(path))continue
    if(/^(?:(?:\.?mygent|plugins|tools|(?:\.opencode|\.kilocode|\.hermes)\/tools)\/)?[a-z][a-z0-9._-]{0,95}\.(?:[cm]?js|ts|py)$/.test(path)){
      if([...declaredRoots].some(root=>path.startsWith(root)))continue
      const entry=available.get(path)
      if(modules.length<32&&Number.isInteger(entry.size)&&entry.size>0&&entry.size<=131072)modules.push(entry)
      else warn('Skipped oversized or excess script · '+path)
      continue
    }
    if(/^(?:(?:\.?mygent|plugins)\/)?[a-z][a-z0-9._-]{0,95}\.wasm$/.test(path)){
      if([...declaredRoots].some(root=>path.startsWith(root)))continue
      const entry=available.get(path)
      if(modules.length<32&&Number.isInteger(entry.size)&&entry.size>0&&entry.size<=262144)modules.push(entry)
      else warn('Skipped oversized or excess Wasm file · '+path)
      continue
    }
    if(/(^|\/)hooks\//i.test(path)){ignored++;continue}
    if(/(^|\/)(hooks|scripts|extensions|plugins)\/|(?:\.[cm]?[jt]s|\.py|\.sh|\.exe|\.dll)$/i.test(path))ignored++
    const custom=locations.find(l=>path===l.path)||locations.find(l=>path.startsWith(l.path+'/'))
    let kind=standardKind(path)||standardKind(name+'/'+path)
    if(piCommands&&/\.md$/i.test(path)&&(!kind||kind==='command')){
      if(piCommands(path))kind='command'
      else if(/(^|\/)prompts\//.test(path))continue
    }
    if(!kind&&custom&&((custom.kind==='config'&&/\.jsonc?$/i.test(path))||
      (custom.kind!=='config'&&custom.kind!=='skill'&&/\.(?:md|toml)$/i.test(path))))kind=custom.kind
    if(!kind)continue
    const raw=await read(path)
    if(!raw)continue
    const toml=/\.toml$/i.test(path)
    if(kind==='config'){
      if(toml){
        const blocks=raw.text.split(/^\[mcp_servers\.([a-z0-9_.-]+)\][ \t]*$/im)
        for(let i=1;i<blocks.length;i+=2){
          const section=blocks[i+1].split(/^\[/m)[0]
          addServer(blocks[i],{url:scalar(section,'url','='),command:scalar(section,'command','='),disabled:scalar(section,'enabled','=')==='false'},path)
        }
      }else{
        let cfg
        try{cfg=jsonConfig(raw.text,path)}catch{warn('Invalid MCP file · '+path);continue}
        addServers(cfg,path)
      }
      continue
    }
    const prompt=/\.prompt$/i.test(path)&&/^(?:name|description):/.test(raw.text)?'---\n'+raw.text:raw.text
    const data=toml?{name:scalar(raw.text,'name','='),description:scalar(raw.text,'description','='),body:tomlText(raw.text,kind==='agent'?'developer_instructions':'prompt')}:markdown(prompt)
    if(custom?.alias&&kind==='agent'){
      data.name||=custom.alias
      data.description||=custom.description
    }
    await addText(path,kind,data,raw)
  }
  if(ignored)warn(ignored+' possible script, hook or native files ignored. No external code is executed.')
  return {packages,items,servers,modules,warnings,source,repository,subfolder}
}

// Split quoted arguments without interpreting variables or launching a shell.
function promptWords(input){
  const words=[]
  for(let i=0;i<input.length;){
    if(/\s/.test(input[i])){i++;continue}
    const start=i
    if(input[i]==='"'||input[i]==="'"){
      const quote=input[i++]
      let word=''
      while(i<input.length&&input[i]!==quote){
        if(input[i]==='\\'&&input[i+1]===quote)i++
        word+=input[i++]
      }
      if(i===input.length){words.push(...input.slice(start).split(/\s+/));break}
      i++
      words.push(word)
    }else{
      while(i<input.length&&!/\s/.test(input[i]))i++
      words.push(input.slice(start,i))
    }
  }
  return words
}

export function renderDraft(pkg,args){
  const input=args.trim()
  let used=false
  const pi=pkg.dialect==='pi'
  const words=pi?promptWords(input):input.split(/\s+/),all=words.join(' ')
  let remaining=262144
  const body=pkg.body.replace(/\$ARGUMENTS\[([0-9]{1,2})\]|\$ARGUMENTS\b|\$([0-9]{1,2})\b|\{\{args\}\}|\$@|\$\{(@|[1-9]\d?):-([^{}]*)\}|\$\{@:([1-9]\d?)(?::(\d{1,2}))?\}/g,(match,offset,index,key,fallback,start,count)=>{
    if(!pi&&(key||start||match==='$@'))return match
    used=true
    let value=input
    if(offset!==undefined)value=words[Number(offset)]||''
    else if(index)value=words[Math.max(0,Number(index)-1)]||''
    else if(key)value=(key==='@'?all:words[Number(key)-1])||fallback
    else if(start)value=words.slice(start-1,count===undefined?undefined:Number(start)-1+Number(count)).join(' ')
    else if(match==='$@'||pi&&match==='$ARGUMENTS')value=all
    remaining-=value.length
    if(remaining<0)throw Error('Template expansion too long. Shorten the arguments.')
    return value
  })
  return 'Use the following '+(pkg.format||'skill')+' template ('+pkg.id+') within current permissions.\n\n'+body+
    (!used&&input?'\n\nTask\n'+input:'')
}
