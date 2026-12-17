import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {localSource,repositorySource,renderDraft,scanPackage,packageFolder,packageFolders} from '../apps/web/agent-packages.js'
import {archiveSource} from '../apps/web/agent-archive.js'
import {crc32,deflateRawSync} from 'node:zlib'
import {buildZip} from '../apps/web/peer-files.js'

function source(files){
  return localSource(Object.entries(files).map(([path,content])=>{
    const file=new File([content],path.split('/').at(-1))
    Object.defineProperty(file,'webkitRelativePath',{value:'sample/'+path})
    return file
  }))
}

test('multiple agent manifests share one reviewed tree without loading native scripts',async()=>{
  const inputs=source({
    '.codex-plugin/plugin.json':'{"name":"sample","skills":"./skills"}',
    '.claude-plugin/plugin.json':'{"name":"sample","commands":"./extras/","hooks":"./hooks.json"}',
    '.hermes-plugin/plugin.yaml':'name: sample\nversion: 1.0\nprovides_hooks:\n - pre_llm_call',
    'skills/design/SKILL.md':'---\nname: design\ndescription: Plan\n---\nStart by asking for requirements.',
    'extras/review.md':'---\ndescription: Review\n---\nReview $ARGUMENTS and cite $1.',
    '.codex/agents/helper.toml':'name = "helper"\ndeveloper_instructions = """\nVerify the artifact.\n"""',
    '.opencode/agents/helper.md':'Use the sandbox.',
    'opencode.jsonc':'{// test\n"command":{"ask":{"template":"Check $ARGUMENTS"}}, "agent":{"note":{"prompt":"Read notes"}},}',
    '.hermes-plugin/__init__.py':'never',
    '../commands/inject.md':'never',
    '.git/config.toml':'never',
    '.env':'never'
  })
  for(const f of inputs.entries)if(f.path.includes('..')||f.path.endsWith('.py')||f.path.startsWith('.git')||f.path==='.env')f.read=()=>assert.fail('unsafe file read')
  const {packages,items,warnings}=await scanPackage(inputs)
  assert.deepEqual(packages.map(p=>p.family),['Codex','Claude Code','Hermes','OpenCode'])
  assert.equal(items.length,6)
  assert.equal(new Set(items.map(t=>t.id)).size,6)
  assert.equal(items.filter(t=>t.kind==='agent').length,3)
  const cmd=items.find(t=>t.path==='extras/review.md')
  assert.match(renderDraft({...cmd,format:'command'},'one two'),/Review one two and cite one\./)
  assert.ok(warnings.some(w=>w.includes('hooks')))
})

test('MCP configuration import excludes stdio, tokens, headers and script URLs',async()=>{
  const data=await scanPackage(source({
    '.mcp.json':JSON.stringify({mcpServers:{
      external:{url:'https://example.org/mcp',headers:{Authorization:'not-to-import'}},
      exec:{command:'launch',url:'https://example.org/exec'},
      local:{url:'http://localhost:1234/mcp'},
      token:{url:'https://example.org/mcp?key=not-to-import'},
      script:{url:'javascript:alert(1)'}
    }}),
    '.codex/config.toml':'[mcp_servers.docs]\nurl = "https://example.net/tools"\n[mcp_servers.hidden]\ncommand = "local"',
  }))
  assert.deepEqual(data.servers.map(s=>s.name),['external','local','docs'])
  assert.doesNotMatch(JSON.stringify(data),/not-to-import|javascript:|launch/)
})
test('refuse traversal, excluded paths and malformed GitHub URLs',async()=>{
  for(const url of ['https://github.com/example/plugin/tree/..','https://github.com/example/plugin/tree/main/%2e%2e/out','https://github.com/example/plugin/tree/main/.git','https://github.com/example/plugin/blob/main','https://github.com/example/plugin/tree/'+'a'.repeat(40)+'/../secrets','https://github.com.evil.invalid/a/b']){
    await assert.rejects(repositorySource(url),/Enter a public/)
  }
})

test('GitHub folder and file links resolve branches once, scope listings and pin every download',async t=>{
  const sha='b'.repeat(40),prefix='https://api.github.com/repos/example/plugin'
  const urls=[]
  const text='Check the draft.'
  t.mock.method(globalThis,'fetch',async url=>{
    urls.push(String(url))
    if(String(url).endsWith('/commits/main'))return Response.json({sha})
    if(String(url).startsWith('https://raw.'))return new Response(text)
    return Response.json({tree:[
      {type:'blob',mode:'100644',path:'review.md',size:text.length},
      {type:'blob',mode:'120000',path:'link.md',size:1},
      {type:'blob',mode:'100644',path:'../escape.md',size:1}
    ]})
  })
  const input=await repositorySource('https://github.com/example/plugin/tree/main/.opencode/command')
  assert.equal(input.entries.length,1)
  assert.equal((await scanPackage(input)).items[0].kind,'command')
  assert.deepEqual(urls,[prefix+'/commits/main',prefix+'/git/trees/'+sha+'%3A.opencode%2Fcommand?recursive=1','https://raw.githubusercontent.com/example/plugin/'+sha+'/.opencode/command/review.md'])
  const file=await repositorySource('https://github.com/example/plugin/blob/'+sha+'/.opencode/command/review.md')
  assert.equal(file.entries[0].path,'.opencode/command/review.md')
  assert.equal((await scanPackage(file)).items[0].body,text)
  assert.equal(urls[3],prefix+'/git/trees/'+sha+'%3A.opencode%2Fcommand')
  assert.equal(urls[4],urls[2])
})

test('marketplace selection scopes file reads and resolves only in-folder prompt references',async()=>{
  const input=source({
    'plugins/ok/.codex/roles/docs.toml':'developer_instructions = """\nUse the manual.\n"""',
    'plugins/ok/.codex/config.toml':'[agents.docs]\ndescription = "Manual"\nconfig_file = "roles/docs.toml"\n[agents.no]\nconfig_file = "../outside.toml"',
    'plugins/ok/opencode.json':'{"command":{"doc":{"template":"{file:./text/doc.md}"},"escape":{"template":"{file:../no.md}"}}}',
    'plugins/ok/text/doc.md':'Review $ARGUMENTS[1] for $ARGUMENTS[0].',
    'plugins/ok/.kiro/steering/style.md':'Use short sentences.',
    'plugins/other/commands/other.md':'skip'
  })
  input.entries.at(-1).read=()=>assert.fail('unselected file')
  assert.deepEqual(packageFolders(input),['plugins/ok','plugins/other'])
  assert.throws(()=>packageFolder(input,'plugins/ok/..'))
  const {items,warnings}=await scanPackage(packageFolder(input,'plugins/ok'))
  assert.equal(items.length,3)
  assert.equal(items.find(i=>i.kind==='agent').title,'docs')
  assert.equal(items.find(i=>i.kind==='rule').body,'Use short sentences.')
  assert.match(renderDraft(items.find(i=>i.kind==='command'),'customers guides'),/Review guides for customers\./)
  assert.equal(warnings.filter(s=>s.includes('unsafe')).length,2)
})

test('Gemini, Antigravity, VS Code and Codex MCP variants filter disabled and local-process entries',async()=>{
  const {servers,items}=await scanPackage(source({
    '.vscode/mcp.json':'{"servers":{"review":{"type":"http","url":"https://example.org/mcp"},"skip":{"type":"stdio","url":"https://example.org/local"}}}',
    '.gemini/settings.json':'{"mcpServers":{"docs":{"httpUrl":"https://example.net/docs"}}}',
    'mcp_config.json':'{"mcpServers":{"more":{"serverUrl":"https://example.net/more"},"disabled":{"disabled":true,"url":"https://example.net/skip"}}}',
    '.codex/config.toml':'[mcp_servers.disabled]\nenabled = false\nurl = "https://example.net/not-enabled"',
    'gemini-extension.json':'{"contextFileName":"description.md"}',
    'description.md':'Hello'
  }))
  assert.deepEqual(servers.map(s=>s.name),['review','docs','more'])
  assert.equal(items[0].body,'Hello')
})

function deflated(path,body,delta=0){
  const name=Buffer.from(path),raw=Buffer.from(body),data=deflateRawSync(raw)
  const header=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22)
  header.writeUInt32LE(0x04034b50)
  header.writeUInt16LE(8,8)
  header.writeUInt32LE(crc32(raw),14)
  header.writeUInt32LE(data.length,18)
  header.writeUInt32LE(raw.length+delta,22)
  header.writeUInt16LE(name.length,26)
  central.writeUInt32LE(0x02014b50)
  header.copy(central,6,4)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1,8)
  end.writeUInt16LE(1,10)
  end.writeUInt32LE(central.length+name.length,12)
  end.writeUInt32LE(header.length+name.length+data.length,16)
  return new File([header,name,data,central,name,end],'example.plugin')
}
test('ZIP reads stored and deflated instructions and rejects traversal, corrupt or oversized entries',async()=>{
  const body='Use the reference.'
  const zip=deflated('project/commands/ask.md',body)
  assert.equal((await scanPackage(await archiveSource(zip))).items[0].body,body)
  const item={path:'commands/ask.md',hash:'a'.repeat(64),size:body.length,blob:new Blob([body]),crc:crc32(Buffer.from(body))}
  const store=data=>new File([buildZip([data])],'commands.zip')
  assert.equal((await scanPackage(await archiveSource(store(item)))).items[0].body,body)
  await assert.rejects(archiveSource(deflated('../commands/ask.md',body)),/Unsafe/)
  await assert.rejects(scanPackage(await archiveSource(store({...item,crc:0}))),/checksum/)
  await assert.rejects(scanPackage(await archiveSource(deflated('AGENTS.md',body,-1))),/declared ZIP size/)
})

test('foreign plugin import stays inactive until approved and can fill one draft', {skip:!process.env.MYGENT_TEST_URL},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage()
  p.on('dialog',dialog=>dialog.accept())
  await p.goto(process.env.MYGENT_TEST_URL)
  await p.waitForFunction(()=>!!document.getElementById('plugins').onclick)
  await p.click('#plugins')
  await p.getByText('Import from other agents',{exact:true}).click()
  const archive=deflated('commands/other.md','Archived')
  await p.getByLabel('Or plugin archive').setInputFiles({name:archive.name,mimeType:'application/zip',buffer:Buffer.from(await archive.arrayBuffer())})
  await p.getByText('Review commands/other.md').waitFor()
  await p.getByLabel('Filter templates').fill('missing')
  assert.equal(await p.getByText('Review commands/other.md').isVisible(),false)
  await p.getByLabel('Or portable files').setInputFiles({name:'hello.prompt.md',mimeType:'text/markdown',buffer:Buffer.from('Explain $ARGUMENTS')})
  await p.getByText('Select all templates',{exact:true}).click()
  await p.getByText('Install selected templates',{exact:true}).click()
  await p.getByText(/command · ext\.local\.command\./).click()
  assert.equal(await p.evaluate(()=>localStorage.getItem('mygent.prompt-grants.v1')),null)
  await p.getByLabel('Task or arguments').fill('gravity')
  await p.getByText('Use once',{exact:true}).click()
  assert.match(await p.locator('#prompt').inputValue(),/Explain gravity/)
  assert.equal(await p.locator('#feed article').count(),0)
})
