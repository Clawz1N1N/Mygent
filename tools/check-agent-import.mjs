// Explicit network integration check. No vendor package code or hooks run.
import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {serve} from './subscriptions.mjs'
import {examples} from '../apps/web/agent-packages.js'

const samples=[
  ['Claude Code','commands/code-review.md'],
  ['Codex','skills/test-triage/SKILL.md'],
  ['OpenCode','command/spellcheck.md'],
  ['Hermes','SKILL.md'],
  ['Superpowers','skills/writing-plans/SKILL.md']
]
let host,browser
try{
  if(!process.env.MYGENT_TEST_URL)host=await serve({port:0})
  const url=process.env.MYGENT_TEST_URL||'http://127.0.0.1:'+host.address().port+'/'
  assert.ok(new URL(url).hostname==='127.0.0.1'||url==='https://clawz1n1n.github.io/Mygent/')
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  const context=await browser.newContext({serviceWorkers:'block',locale:'en-US'})
  const page=await context.newPage()
  page.setDefaultTimeout(30000)
  page.setDefaultNavigationTimeout(120000)
  const requests=[]
  page.on('request',request=>{
    if(new URL(request.url()).origin!==new URL(url).origin)requests.push(request)
  })
  page.on('dialog',d=>/^Install 1 inactive templates from /.test(d.message())?d.accept():d.dismiss())
  const modules=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('mygent.modules.v1')||'[]'))
  await page.goto(url)
  for(const [label,path] of samples){
    const example=examples.find(s=>s.label.startsWith(label+' · '))
    const revision=example.url.split('/tree/')[1].split('/')[0]
    const before=(await modules()).length
    await page.waitForFunction(()=>!!document.getElementById('plugins').onclick)
    await page.click('#plugins')
    await page.getByText('Import from other agents',{exact:true}).click()
    const panel=page.locator('details').filter({has:page.locator('> summary').filter({hasText:'Import from other agents'})}).last()
    await page.getByLabel('Pinned public examples').selectOption({label:example.label})
    assert.equal(await page.getByLabel('Or public GitHub repository').inputValue(),example.url)
    if(process.env.MYGENT_IMPORT_FOLDER){
      const [,repo,commit,root='']=example.url.match(/^https:\/\/github.com\/([^/]+\/[^/]+)\/tree\/([^/]+)\/?(.*)$/)
      const folder=join(process.env.MYGENT_IMPORT_FOLDER,label)
      await mkdir(join(folder,...path.split('/').slice(0,-1)),{recursive:true})
      if(!process.env.MYGENT_PRELOADED){
      const res=await fetch('https://raw.githubusercontent.com/'+[repo,commit,root,path].filter(Boolean).join('/'),{signal:AbortSignal.timeout(50000)})
      assert.equal(res.status,200)
      await writeFile(join(folder,path),Buffer.from(await res.arrayBuffer()))
      }
      await page.getByLabel('Plugin folder',{exact:true}).setInputFiles(folder)
    }else await page.getByRole('button',{name:'Review repository',exact:true}).click()
    const row=page.getByText('Review '+path,{exact:true})
    const feedback=panel.locator(':scope > output')
    await Promise.race([row.waitFor({timeout:180000}),feedback.filter({hasText:/^(?!Reading package).+/}).waitFor({timeout:180000}).then(async()=>{
      throw Error(label+' · '+await feedback.textContent())
    })])
    await row.click()
    const body=await page.getByLabel('Review '+path,{exact:true}).inputValue()
    assert.ok(body.length>100)
    await row.locator('../..').getByRole('checkbox').check()
    await page.getByRole('button',{name:'Install selected templates'}).click()
    await page.waitForFunction(n=>JSON.parse(localStorage.getItem('mygent.modules.v1')||'[]').length===n,before+1)
    assert.equal((await modules()).length,before+1)
    const pkg=(await modules()).find(m=>m.path===path)
    assert.equal(pkg.kind,'skill')
    assert.equal(pkg.path,path)
    assert.equal(pkg.body,body)
    if(!process.env.MYGENT_IMPORT_FOLDER)assert.ok(pkg.source.includes(revision))
    assert.match(pkg.sourceHash,/^[a-f0-9]{64}$/)
    await page.reload()
    await page.waitForFunction(()=>!!document.getElementById('plugins').onclick)
    await page.click('#plugins')
    const summary=page.getByText(pkg.format+' · '+pkg.id,{exact:true})
    await summary.click()
    const controls=summary.locator('..')
    await controls.getByLabel('Task or arguments').fill('demo')
    await controls.getByText('Use once',{exact:true}).click()
    assert.ok((await page.locator('#prompt').inputValue()).includes(pkg.id))
    assert.equal(await page.locator('#feed article').count(),0)
    assert.equal(await page.evaluate(()=>localStorage.getItem('mygent.prompt-grants.v1')),null)
    console.log(label,pkg.format,pkg.path,pkg.sourceHash,'installed, reloaded and inserted')
    await page.fill('#prompt','')
    await page.reload()
  }
  assert.equal((await modules()).length,samples.length)
  if(!process.env.MYGENT_IMPORT_FOLDER)assert.ok(requests.some(r=>new URL(r.url()).hostname==='raw.githubusercontent.com'))
  for(const r of requests){
    assert.ok(['api.github.com','raw.githubusercontent.com'].includes(new URL(r.url()).hostname))
    assert.equal(r.method(),'GET')
  }
  console.log('Pass ·',samples.length,'installed templates ·',requests.length,'public GitHub requests · no activation or model calls')
}finally{
  await browser?.close()
  host?.close()
}
