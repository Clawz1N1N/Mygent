import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {localSource,repositorySource,renderDraft,scanPackage,packageFolder,packageFolders} from '../apps/web/agent-packages.js'
import {archiveSource} from '../apps/web/agent-archive.js'
import {crc32,deflateRawSync} from 'node:zlib'
import {buildZip} from '../apps/web/peer-files.js'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {serve} from '../tools/subscriptions.mjs'

function source(files){
  return localSource(Object.entries(files).map(([path,content])=>{
    const file=new File([content],path.split('/').at(-1))
    Object.defineProperty(file,'webkitRelativePath',{value:'sample/'+path})
    return file
  }))
}

const manifest=tools=>JSON.stringify({name:'example',mygent:{abi:1,tools}})
test('Pi Markdown paths respect explicit exclusions, quoted parameters, defaults and slices',async()=>{
  const pack=source({
    'package.json':JSON.stringify({name:'demo',pi:{prompts:['./pack/**/*.md','!pack/private','prompts/*.md','!prompts/draft.md'],extensions:['./run.ts']}}),
    'pack/task/test.md':'Check ${1:-code} with ${@:2:2} and ${@:-all}.',
    'pack/private/notes.md':'private',
    'prompts/ok.md':'Review $@',
    'prompts/draft.md':'private',
    'run.ts':'never'
  })
  for(const e of pack.entries)if(/private|draft|run\.ts/.test(e.path))e.read=()=>assert.fail('excluded file read')
  const review=await scanPackage(pack)
  assert.equal(review.packages[0].family,'Pi')
  assert.deepEqual(review.items.map(i=>i.path),['pack/task/test.md','prompts/ok.md'])
  assert.match(renderDraft(review.items[0],'"a b" c d e'),/Check a b with c d and a b c d e\./)
  assert.match(renderDraft(review.items[0],''),/Check code with  and all\./)
  assert.match(renderDraft(review.items[1],'"one two" three'),/Review one two three/)
  assert.throws(()=>renderDraft({body:'$@'.repeat(2048),dialect:'pi'},'x'.repeat(2048)),/too long/)
  assert.match(renderDraft({body:'Explain shell parameter $@'},'test'),/parameter \$@/)
})

test('Kiro and Amazon Q profiles import isolated instructions and safe addresses without inherited privileges',async()=>{
  const data=await scanPackage(source({
    '.kiro/agents/check.json':JSON.stringify({name:'review',description:'Check docs',prompt:'file://./check.md',allowedTools:['*'],hooks:['never'],mcpServers:{ok:{url:'https://example.org/mcp'}}}),
    '.kiro/agents/check.md':'Review documents',
    '.kiro/agents/docs.json':'{"prompt":"file://../../docs/details.txt"}',
    'docs/details.txt':'Inspect notes',
    '.amazonq/agents/plan.json':'{"prompt":"Describe the plan"}',
    '.kiro/agents/unsafe.json':'{"prompt":"file://../../../docs/details.txt"}',
    '.kiro/agents/missing.json':'{"prompt":"file://./missing.md"}'
  }))
  assert.deepEqual(data.items.map(i=>i.body),['Review documents','Inspect notes','Describe the plan'])
  assert.equal(data.items[0].title,'review')
  assert.equal(data.items[0].description,'Check docs')
  assert.equal(data.servers[0].name,'ok')
  assert.equal(data.warnings.filter(w=>w.includes('unsafe')).length,2)
  assert.doesNotMatch(JSON.stringify(data),/never|allowedTools/)
})

test('Pinned Kiro team agents install into Mygent without running hooks or granting prompt access',
  {skip:!process.env.MYGENT_TEST_URL||process.env.MYGENT_LIVE_MARKET!=='1'},async t=>{
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage({serviceWorkers:'block',locale:'en-US'})
    await page.goto(process.env.MYGENT_TEST_URL)
    await page.waitForFunction(()=>!!document.getElementById('plugins').onclick)
    await page.click('#plugins')
    await page.getByText('Import from other agents',{exact:true}).click()
    await page.getByLabel('Or public GitHub repository').fill('https://github.com/requix/kiro-team/tree/ab0eac0e2d89eb085e15ef48186b537bc40545b0/.kiro/agents')
    await page.getByText('Review repository',{exact:true}).click()
    await page.getByRole('checkbox',{name:'agent · builder',exact:true}).check()
    page.once('dialog',d=>/^Install 1 inactive templates/.test(d.message())?d.accept():d.dismiss())
    await page.getByText('Install selected templates',{exact:true}).click()
    await page.getByText(/Installed 1 templates/).waitFor()
    const [agent]=await page.evaluate(()=>JSON.parse(localStorage.getItem('mygent.modules.v1')))
    assert.equal(agent.format,'agent')
    assert.match(agent.path,/builder-prompt\.md#builder\.json/)
    assert.ok(agent.body.length>100)
    assert.equal(await page.evaluate(()=>localStorage.getItem('mygent.prompt-grants.v1')),null)
  })
test('Explicit Wasm tools are scoped, deduplicated, lazy and cannot fall back to loose imports',async()=>{
  const tool={id:'uppercase',path:'./upper.wasm',sha256:'d'.repeat(64)}
  const pack=source({
    '.claude-plugin/plugin.json':manifest([tool,{...tool,id:'escape',path:'../upper.wasm'}]),
    '.codex-plugin/plugin.json':manifest([tool]),
    'upper.wasm':'must not fetch','extra.wasm':'undeclared','commands/review.md':'Review'
  })
  for(const entry of pack.entries)if(entry.path.endsWith('.wasm'))entry.read=()=>assert.fail('premature fetch')
  const review=await scanPackage(pack)
  assert.deepEqual(review.modules.map(m=>m.id),['ext.example.wasm.uppercase'])
  assert.equal(review.items.length,1)
  assert.ok(review.warnings.some(w=>w.includes('Invalid')))
  pack.entries[1].read=async()=>new File([manifest([{...tool,sha256:'b'.repeat(64)}])],'plugin.json')
  assert.deepEqual((await scanPackage(pack)).modules,[])
  for(const patch of [{id:'app.source'},{path:'https://example.org/upper.wasm'},{sha256:'bad'}]){
    assert.deepEqual((await scanPackage(source({'plugin.json':manifest([{...tool,...patch}]),'upper.wasm':'x'}))).modules,[])
  }
})

test('WASI command from Node.js accepts UTF-8, rejects filesystem imports and obeys Mygent revocation',
  {skip:!process.env.MYGENT_TEST_URL||process.env.MYGENT_LIVE_MARKET!=='1'},async t=>{
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage({serviceWorkers:'block',locale:'en-US'})
    await page.goto(process.env.MYGENT_TEST_URL)
    const base='https://raw.githubusercontent.com/nodejs/node/a24a9e0336ce688e73e94e570c47c229e99eaf27/test/wasi/wasm/'
    const result=await page.evaluate(async base=>{
      const {github,inspect,digest,install,isolated,setEnabled,checkPackage}=await import('./plugins.js')
      const load=async(name,hash)=>{
        const file=await github(base+name+'.wasm')
        if(await digest(await file.arrayBuffer())!==hash)throw Error('Fixture changed')
        return inspect(file)
      }
      const pkg=await load('stdin','bdc4289d9a8107fc097de413a2db8aa9e868ec23a83b418d319f9314dac751ba')
      install(pkg)
      const outcome=promise=>promise.then(()=>null,e=>e.message)
      const info={
        runtime:pkg.runtime,health:await checkPackage(pkg),
        output:await isolated(pkg,'Привіт!\nsecond line'),
        empty:await isolated(pkg,''),
        oversized:await outcome(isolated(pkg,'x'.repeat(65537))),
        denied:await outcome(load('write_file','8ee01582ac48ad637b09186754c1667b823bcd2ef9d4c40205b7a7c5095e8504'))
      }
      setEnabled([pkg.id],false)
      info.revoked=await outcome(isolated(pkg,'disabled'))
      return info
    },base)
    assert.equal(result.runtime,'WASI Preview 1')
    assert.match(result.health,/WASI/)
    assert.equal(result.output,'Привіт!\n')
    assert.equal(result.empty,'')
    assert.match(result.oversized,/64 KiB/)
    assert.match(result.denied,/Unsupported WASI capability/)
    assert.match(result.revoked,/disabled/)
  })

test('Codex archive imports a digest-bound transform into Mygent, executes in the worker and observes revocation',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const host=await serve({port:0})
    t.after(()=>host.close())
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage({serviceWorkers:'block',locale:'en-US'})
    page.setDefaultTimeout(12000)
    const code=await readFile('examples/upper.wasm')
    const sha=createHash('sha256').update(code).digest('hex')
    const toolId='ext.example.wasm.uppercase'
    await page.goto('http://127.0.0.1:'+host.address().port+'/')
    await page.waitForFunction(()=>!!document.getElementById('plugins').onclick)
    await page.click('#plugins')
    await page.getByText('Import from other agents',{exact:true}).click()
    const inspect=async sha256=>{
      const files={
        '.codex-plugin/plugin.json':manifest([{id:'uppercase',path:'tools/x.wasm',sha256}]),
        'tools/x.wasm':code
      }
      const zip=buildZip(Object.entries(files).map(([path,data])=>{
        const blob=new Blob([data])
        return {path,size:blob.size,blob,crc:crc32(Buffer.from(data)),hash:sha}
      }))
      await page.getByLabel('Or plugin archive').setInputFiles({name:'test.plugin',mimeType:'application/zip',buffer:Buffer.from(await zip.arrayBuffer())})
      await page.getByText('Inspect tools/x.wasm',{exact:true}).click()
    }
    const installed=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('mygent.modules.v1')||'[]'))
    await inspect('0'.repeat(64))
    await page.getByText(/Installation blocked/).waitFor()
    assert.deepEqual(await installed(),[])
    page.once('dialog',d=>d.dismiss())
    await inspect(sha)
    await page.getByText(new RegExp('^ext.example.wasm.uppercase · .*SHA-256')).waitFor()
    assert.deepEqual(await installed(),[])
    page.once('dialog',d=>d.accept())
    await inspect(sha)
    await page.getByText('Installed. Use /run '+toolId+' text').waitFor()
    const [pkg]=await installed()
    assert.equal(pkg.hash,sha)
    assert.equal(pkg.manifest,'.codex-plugin/plugin.json')
    assert.equal(await page.evaluate(()=>localStorage.getItem('mygent.prompt-grants.v1')),null)
    await page.evaluate(()=>document.querySelector('#promptAddons').parentElement.open=true)
    await page.waitForFunction(()=>document.querySelector('#promptAddons input'))
    page.on('dialog',d=>d.accept())
    await page.evaluate(()=>document.querySelector('#promptAddons input').click())
    await page.waitForFunction(id=>JSON.parse(localStorage.getItem('mygent.prompt-grants.v1'))?.[id],toolId)
    assert.deepEqual(await page.evaluate(async id=>{
      const {setEnabled}=await import('./plugins.js')
      const {extensions}=await import('./prompt-context.js')
      const tool=await extensions({mode:'agent'})
      const action={name:id,query:'hello'}
      const result=await tool.plugin(action)
      setEnabled([id],false)
      try{await tool.plugin(action);return 'unexpected execution'}catch(e){return [tool.text.includes(id),result,e.message]}
    },toolId),[true,'HELLO','Plugin unavailable'])
  })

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
