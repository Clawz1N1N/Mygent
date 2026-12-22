import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {collectRules,mentions} from '../apps/web/profiles.js'

test('Project instructions respect directory boundaries, overrides and byte limits',async()=>{
  const tree={
    'AGENTS.md':'ignored',
    'agents.override.md':'root',
    'Claude.md':'claude',
    '.github/copilot-instructions.md':'repo',
    'module/CODEX.md':'module',
    'module/src/opencode.md':'leaf',
    'module/doc/AGENTS.md':'other folder',
    'module/src/secret.env':'unrelated',
  }
  const files={
    list:p=>Object.keys(tree).filter(path=>('/'+path).startsWith(p)).map(path=>path.slice(p.length-1)),
    read:p=>tree[p.slice(1)]
  }
  const result=await collectRules(files,'module\\src')
  assert.deepEqual(result.files.map(([,v])=>v),['repo','root','claude','module','leaf'])
  assert.equal(result.scope,'module/src')
  tree['.claude/CLAUDE.md']='special'
  assert.equal((await collectRules(files,'.claude')).files.filter(([,v])=>v==='special').length,1)
  await assert.rejects(collectRules(files,'../etc'))
  await assert.rejects(collectRules(files,'/root'))
  await assert.rejects(collectRules(files,'module/.git'))
  tree['Claude.md']='і'.repeat(16385)
  await assert.rejects(collectRules(files))
  tree['CLAUDE.md']='different'
  await assert.rejects(collectRules(files),/Ambiguous/)
})

test('Composer mentions apply for a request plus one model-selected follow-up, independently of project rules',{skip:!process.env.MYGENT_TEST_URL,timeout:60000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage({serviceWorkers:'block'})
  p.setDefaultTimeout(12000)
  const errors=[],systems=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('dialog',d=>d.accept())
  await p.route('https://model.invalid/**',r=>{
    if(r.request().method()==='GET')return r.fulfill({json:{data:[{id:'test'}]}})
    systems.push(r.request().postDataJSON().messages[0].content)
    return r.fulfill({json:{choices:[{message:{content:'Validated'+(systems.length===3?'\nMYGENT_KEEP_ROLES':'')}}]}})
  })
  const ready=()=>p.waitForFunction(()=>!!document.getElementById('composer').onsubmit)
  await p.goto(process.env.MYGENT_TEST_URL)
  await ready()
  await p.click('#models')
  await p.click('[data-tab=api]')
  await p.click('#add')
  await p.selectOption('#provider','custom')
  await p.fill('#nickname','Test')
  await p.fill('#modelName','test')
  await p.fill('#base','https://model.invalid/v1')
  await p.click('#account .primary')
  await p.waitForSelector('#account',{state:'hidden'})
  await p.click('#settings [data-close]')
  const open=async()=>{await p.click('#attach');await p.click('#profileMenu')}
  const send=async text=>{
    await p.fill('#prompt',text)
    await p.click('#send')
    await p.waitForFunction(()=>!document.querySelector('#attach').disabled)
  }
  await open()
  await p.click('#agentNew')
  await p.fill('#agentName','Reviewer')
  await p.fill('#agentPrompt','UserRoleMarker')
  await p.click('#agentSave')
  await open()
  await p.setInputFiles('#rulesFiles',{name:'CODEX.md',mimeType:'text/plain',buffer:Buffer.from('ProjectRuleMarker')})
  await p.click('#rulesApply')
  await p.reload()
  await ready()
  assert.equal(await p.inputValue('#prompt'),'@Reviewer ')
  await p.fill('#prompt','First @Reviewer request')
  assert.equal(await p.locator('.mentionMirror .agentMention').innerText(),'@Reviewer')
  await p.click('#send')
  await p.waitForFunction(()=>!document.querySelector('#attach').disabled)
  assert.equal(await p.locator('#feed .agentMention').innerText(),'@Reviewer')
  assert.match(systems[0],/UserRoleMarker/)
  assert.match(systems[0],/ProjectRuleMarker/)
  await p.click('#fresh')
  await send('Second request')
  assert.doesNotMatch(systems[1],/UserRoleMarker|ProjectRuleMarker/)
  await p.reload()
  await ready()
  await p.click('#history [title="First @Reviewer request"]')
  await open()
  await p.click('#rulesDisable')
  await open()
  await p.click('#profileDialog details summary')
  await p.fill('#agentPrompt','UpdatedRoleMarker')
  await p.click('#agentSave')
  await send('Continue @Reviewer')
  assert.match(systems[2],/UpdatedRoleMarker/)
  assert.doesNotMatch(systems[2],/UserRoleMarker|ProjectRuleMarker/)
  assert.doesNotMatch(await p.locator('#feed').innerText(),/MYGENT_KEEP_ROLES/)
  await send('Finish the review')
  assert.match(systems[3],/UpdatedRoleMarker/)
  await send('Different subject')
  assert.doesNotMatch(systems[4],/UpdatedRoleMarker/)
  await open()
  await p.click('#agentDelete')
  await open()
  assert.equal(await p.locator('#agentProfile option').count(),1)
  await p.click('#rulesForget')
  await send('One more')
  assert.doesNotMatch(systems[5],/UpdatedRoleMarker|UserRoleMarker|ProjectRuleMarker/)
  assert.deepEqual(errors,[])
})

test('mention scanner rejects quoted and code content and email substrings',()=>{
  const agents=[{name:'Reviewer'},{name:'Огляд коду'}]
  const text='mail@Reviewer @Reviewer.net @Reviewer2 >x\n> @Reviewer\n\x60@Reviewer\x60\n~~~\n@Reviewer\n~~~\n@Reviewer, @"Огляд коду"!'
  assert.deepEqual(mentions(text,agents).map(m=>text.slice(m.start,m.end)),['@Reviewer','@"Огляд коду"'])
})
