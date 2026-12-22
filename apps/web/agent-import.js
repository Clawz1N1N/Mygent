import {active,inspect,installBatch,installed} from './plugins.js'
import {localSource,repositorySource,scanPackage,renderDraft,packageFolders,packageFolder,examples} from './agent-packages.js'
import {archiveSource} from './agent-archive.js'
import {mountMarket} from './market.js'

function element(parent,tag,text){
  const node=document.createElement(tag)
  if(text!==undefined)node.textContent=text
  parent.append(node)
  return node
}
function preview(parent,title,text){
  const details=element(parent,'details')
  element(details,'summary',title)
  const box=element(details,'textarea')
  box.readOnly=true
  box.rows=6
  box.value=text
  box.setAttribute('aria-label',title)
  return details
}
function action(parent,label,fn,status){
  const button=element(parent,'button',label)
  button.type='button'
  button.onclick=async()=>{
    button.disabled=true
    try{await fn()}catch(error){status.textContent=error.message}
    finally{button.disabled=false}
  }
  return button
}
// Render the exact inspected bytes before presenting a separate install action.
// The source file may already have changed by the time the user approves.
export function reviewScript(parent,pkg,save){
  parent.querySelector('[data-script-review]')?.remove()
  const panel=element(parent,'div')
  panel.dataset.scriptReview=pkg.id
  const bytes=Uint8Array.from(atob(pkg.binary),c=>c.charCodeAt(0))
  const title=pkg.id+' · '+pkg.runtime+' · source SHA-256 '+pkg.sourceHash
  preview(panel,title,new TextDecoder().decode(bytes.subarray(19))).open=true
  element(panel,'p','A run receives only the text you approve. Check the code and its origin. Never pass secrets to an untrusted tool.')
  const status=element(panel,'output')
  action(panel,'Install '+pkg.id,()=>{
    if(!panel.isConnected||!confirm('Install or replace '+pkg.id+'?\nPackage SHA-256 '+pkg.hash))return
    save()
    panel.remove()
  },status)
  action(panel,'Discard',()=>panel.remove(),status)
}
function checkbox(parent,title){
  const label=element(parent,'label')
  const check=element(label,'input')
  check.type='checkbox'
  label.append(' '+title)
  return check
}
function saveAddresses(addresses){
  const key='mygent.mcp.servers.v1'
  const saved=JSON.parse(localStorage.getItem(key)||'[]')
  const next=[...new Set([...saved,...addresses])]
  if(next.length>128)throw Error('Remove some saved MCP addresses first.')
  localStorage.setItem(key,JSON.stringify(next))
  dispatchEvent(new Event('mygent:status'))
}

function review(root,scan,draw){
  const {packages,items,servers,modules,warnings,source}=scan
  const origin={source,repository:scan.repository,subfolder:scan.subfolder}
  root.replaceChildren()
  element(root,'p',source)
  const tokenadeSource=/^https:\/\/github\.com\/pi-infected\/tokenade(?:\/tree\/[a-zA-Z0-9_.-]+)?\/?$/i.test(scan.repository||'')
  if(tokenadeSource){
    element(root,'p','Tokenade · Mygent edition. Installs the bundled Rust/Wasm adapter only, pinned to a3c0795. Use the Tokenade switch in chat. No CLI hooks or account changes.')
    const result=element(root,'output')
    action(root,'Install Tokenade for Mygent',async()=>{
      const {installTokenade}=await import('./tokenade.js')
      await installTokenade()
      draw()
      result.textContent='Installed in Mygent'
    },result)
  }
  for(const info of packages){
    const row=element(root,'details')
    element(row,'summary',[info.family,info.name,info.version].filter(Boolean).join(' · '))
    element(row,'p',info.path+' · SHA-256 '+info.hash)
  }
  if(warnings.length){
    const note=element(root,'details')
    element(note,'summary','Skipped or unsupported content · '+warnings.length)
    for(const text of warnings)element(note,'p',text)
  }
  if(!items.length&&!servers.length&&!modules.length){
    if(!tokenadeSource)element(root,'p','No portable instructions, compatible text tools or MCP addresses were found.')
    return
  }
  if(modules.length){
    element(root,'h4','Isolated tools · '+modules.length)
    element(root,'p','QuickJS, MicroPython, Mygent ABI 1 and WASI Preview 1 text filters. Up to 64 KiB per input or output. No file, network or environment access. Inspection never runs the module.')
    for(const entry of modules){
      const row=element(root,'div')
      if(entry.manifest){
        element(row,'strong',entry.id)
        if(entry.description)element(row,'p',entry.description)
        element(row,'small',entry.manifest+' · Expected SHA-256 '+entry.sha256)
      }
      const status=element(row,'output')
      action(row,'Inspect '+entry.path,async()=>{
        const file=await entry.read()
        if(file.size!==entry.size)throw Error('Source changed. Review again.')
        const name=entry.path.split('/').at(-1)
        const pkg=await inspect(new File([file],entry.manifest?entry.id+'.'+name.split('.').at(-1):name))
        if(entry.manifest){
          if((name.endsWith('.wasm')?pkg.hash:pkg.sourceHash)!==entry.sha256)throw Error('Tool SHA-256 differs from the reviewed manifest. Installation blocked.')
          Object.assign(pkg,{manifest:entry.manifest,manifestHash:entry.manifestHash,description:entry.description})
        }
        if(!root.contains(row))return
        status.textContent=pkg.id+' · '+(pkg.runtime||'Mygent ABI 1')+' · '+entry.size+' bytes · SHA-256 '+pkg.hash
        function save(){
          installBatch([{...pkg,...origin,path:entry.path,sourceHash:pkg.sourceHash||pkg.hash}])
          draw()
          status.textContent='Installed. Use /run '+pkg.id+' text'
        }
        if(pkg.format)return reviewScript(row,pkg,save)
        if(!confirm('Install or replace '+pkg.id+' from '+source+'?\n'+entry.path+'\nSHA-256 '+pkg.hash))return
        save()
      },status)
    }
  }
  if(items.length){
    element(root,'h4','Instruction templates · '+items.length)
    element(root,'p','Review each template. Installation does not send messages or activate prompt extensions. Replacements revoke existing grants.')
    const status=element(root,'output')
    const old=new Set(installed().map(p=>p.id))
    const filter=element(element(root,'label','Filter templates'),'input')
    filter.type='search'
    filter.placeholder='Name, description, type or path'
    const list=element(root,'div')
    const choices=items.map(item=>{
      const row=element(list,'div')
      const check=checkbox(row,item.kind+' · '+item.title+(old.has(item.id)?' · replace':''))
      const details=preview(row,'Review '+item.path,item.body)
      element(details,'p',item.description)
      element(details,'p',item.id+' · Source SHA-256 '+item.sourceHash)
      return {item,check,row}
    })
    const select=action(root,'Select all templates',()=>choices.forEach(c=>c.check.checked=!c.row.hidden),status)
    filter.oninput=()=>{
      const query=filter.value.trim().toLowerCase()
      select.textContent=query?'Select matching templates':'Select all templates'
      for(const {item,row,check} of choices){
        row.hidden=![item.title,item.path,item.kind,item.description].some(field=>field.toLowerCase().includes(query))
        if(row.hidden)check.checked=false
      }
    }
    action(root,'Clear selection',()=>choices.forEach(c=>c.check.checked=false),status)
    action(root,'Install selected templates',async()=>{
      const chosen=choices.filter(c=>c.check.checked)
      if(!chosen.length)throw Error('Select at least one template.')
      const modules=[]
      for(const {item} of chosen){
        const parsed=await inspect(new File([item.normalized],'SKILL.md'))
        if(parsed.id!==item.id||parsed.body!==item.body)throw Error('Template changed during conversion. Review the source.')
        modules.push({...parsed,format:item.kind,dialect:item.dialect,...origin,path:item.path,sourceHash:item.sourceHash})
      }
      const current=installed()
      const replacing=modules.filter(m=>current.some(p=>p.id===m.id)).map(m=>m.id)
      if(!confirm('Install '+modules.length+' inactive templates from '+source+'?'+
        (replacing.length?'\nReplace these modules and revoke their approvals?\n'+replacing.join('\n'):'')))return
      installBatch(modules)
      draw()
      status.textContent='Installed '+modules.length+' templates. Choose Use once below, or approve instructions in Settings → General → Prompt extensions.'
      for(const c of choices)c.check.checked=false
    },status)
  }
  if(servers.length){
    element(root,'h4','MCP addresses · '+servers.length)
    element(root,'p','Addresses can be shared in workspace sync. Reject URLs containing secrets. Headers, commands and credentials are excluded.')
    const choices=servers.map(s=>({url:s.url,check:checkbox(root,s.name+' · '+s.url+' · '+s.path)}))
    const status=element(root,'output')
    action(root,'Save selected addresses',()=>{
      const selected=choices.filter(c=>c.check.checked).map(c=>c.url)
      if(!selected.length)throw Error('Select at least one address.')
      if(!confirm('Save these MCP addresses without connecting?\n'+selected.join('\n')))return
      saveAddresses(selected)
      status.textContent='Saved. Open MCP to connect manually.'
      for(const c of choices)c.check.checked=false
    },status)
  }
}

export function mountAgentImport(box,draw){
  const panel=element(box,'details')
  element(panel,'summary','Import from other agents')
  element(panel,'p','Read skills, commands, agent instructions, rules and MCP addresses from Claude Code, Codex, Pi, Kiro, Amazon Q, OpenCode, Kilo Code, Continue, Cline, Hermes and other packages. No scripts or install hooks run.')
  const schema=preview(panel,'Declare a text tool in a JSON plugin manifest',JSON.stringify({
    mygent:{abi:1,tools:[{id:'upper',path:'tools/upper.wasm',sha256:'abfc739d6c330f5daa14376e825d489e0baa6e52f779e114319786764741d9b9',description:'Convert ASCII letters to uppercase.'}]}
  },null,2))
  element(schema,'p','Example for Mygent’s examples/upper.wasm. Paths are relative to the plugin root. Include the SHA-256 of your original Wasm, JS or Python file. Approve individual tools separately under General → Prompt extensions.')
  const picker=(title,directory)=>{
    const input=element(element(panel,'label',title),'input')
    input.type='file'
    input.multiple=true
    if(directory)input.setAttribute('webkitdirectory','')
    else input.accept='.md,.mdc,.prompt,.toml,.yaml,.yml,.json,.jsonc,.wasm,.py,.js,.mjs,.cjs,.ts,.cursorrules,.windsurfrules,.clinerules,.roorules,.roomodes,.kilocoderules,.kilocodemodes'
    return input
  }
  const folder=picker('Plugin folder',true)
  const files=picker('Or portable files',false)
  const archive=element(element(panel,'label','Or plugin archive'),'input')
  archive.type='file'
  archive.accept='.zip,.plugin'
  const presets=element(element(panel,'label','Pinned public examples'),'select')
  presets.add(new Option('Choose a repository or paste a link',''))
  for(const example of examples)presets.add(new Option(example.label,example.url))
  const url=element(element(panel,'label','Or public GitHub repository'),'input')
  url.type='url'
  url.placeholder='https://github.com/obra/superpowers'
  url.autocomplete='off'
  element(panel,'p','Examples load one starter template. Paste a GitHub repository, folder or file link to inspect other packages. Review downloads portable files from one commit. For branches containing slashes, use a full commit SHA.')
  const status=element(panel,'output')
  const folders=element(panel,'div')
  const result=document.createElement('div')
  let request=0
  function resetReview(){
    request++
    result.replaceChildren()
    folders.replaceChildren()
    status.textContent=''
  }
  presets.onchange=()=>{resetReview();url.value=presets.value}
  url.oninput=()=>{resetReview();presets.value=''}
  async function load(source,narrowed=false){
    const id=++request
    result.replaceChildren()
    if(!narrowed)folders.replaceChildren()
    status.textContent='Reading package…'
    try{
      const input=await source()
      if(request!==id)return
      if(!narrowed){
        const roots=packageFolders(input)
        if(roots.length){
          const picker=element(element(folders,'label','Package in repository or archive'),'select')
          picker.add(new Option('Entire selection',''))
          for(const path of roots)picker.add(new Option(path,path))
          action(folders,'Review package',()=>load(()=>picker.value?packageFolder(input,picker.value):input,true),status)
          picker.onchange=()=>{
            request++
            result.replaceChildren()
            status.textContent='Click Review package to read this selection.'
          }
          if(roots.length>1||input.entries.length>192){
            status.textContent='Choose a package before reviewing this collection.'
            return
          }
        }
      }
      const data=await scanPackage(input)
      if(request!==id)return
      status.textContent=''
      review(result,data,draw)
    }catch(error){if(request===id)status.textContent=error.message}
  }
  folder.onchange=()=>load(()=>localSource(folder.files))
  files.onchange=()=>load(()=>localSource(files.files))
  archive.onchange=()=>load(()=>archiveSource(archive.files[0]))
  action(panel,'Review repository',()=>load(()=>repositorySource(url.value)),status)
  action(panel,'Clear review',()=>{
    resetReview()
    folder.value=files.value=archive.value=url.value=presets.value=''
  },status)
  panel.append(result)
  function openReview(link,update){
    resetReview()
    panel.open=true
    presets.value=link||''
    folder.value=files.value=archive.value=''
    url.value=link||''
    if(!link){
      status.textContent='Select a replacement package for '+update.id+'. Review before installing.'
      folder.scrollIntoView({block:'center'})
      return
    }
    load(async()=>{
      const input=await repositorySource(link,{latest:!!update})
      return update?.subfolder?packageFolder(input,update.subfolder):input
    })
    url.focus({preventScroll:true})
    url.scrollIntoView({block:'center'})
  }
  box.parentElement.addEventListener('mygent:review-plugin',({detail})=>openReview(detail.repository,detail))
  mountMarket(box,link=>openReview(link))
}

export function templateControls(list,pkg){
  const detail=preview(list,(pkg.format||'skill')+' · '+pkg.id,pkg.body)
  if(pkg.path)element(detail,'p',pkg.source+' · '+pkg.path+' · Source SHA-256 '+pkg.sourceHash)
  if(pkg.disabled){element(detail,'p','Disabled. Enable in Modules and plugins first.');return detail}
  const args=element(element(detail,'label','Task or arguments'),'textarea')
  const status=element(detail,'output')
  action(detail,'Use once',()=>{
    if(!active(pkg))throw Error('Plugin disabled, changed or removed.')
    const composer=document.getElementById('prompt')
    if(composer.value.trim())throw Error('Save or clear your current draft first.')
    const draft=renderDraft(pkg,args.value)
    if(draft.length>composer.maxLength)throw Error('This template is too long. Shorten it before importing.')
    composer.value=draft
    document.getElementById('back').click()
    composer.dispatchEvent(new Event('input',{bubbles:true}))
    composer.focus()
    args.value=''
  },status)
}
