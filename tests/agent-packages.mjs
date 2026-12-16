import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {localSource,repositorySource,renderDraft,scanPackage} from '../apps/web/agent-packages.js'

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
test('accept only pinned GitHub content and refuse traversal',async()=>{
  for(const url of ['https://github.com/example/plugin/tree/main','https://github.com/example/plugin/tree/'+'a'.repeat(40)+'/../secrets','https://github.com.evil.invalid/a/b']){
    await assert.rejects(repositorySource(url),/Enter a public/)
  }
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
