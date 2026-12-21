import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {serve} from '../tools/subscriptions.mjs'
import {cachedMarket,discoverMarket} from '../apps/web/market.js'
import {scanPackage,examples} from '../apps/web/agent-packages.js'

test('GitHub topic search follows all pages, sanitizes metadata, caches only successful snapshots',async t=>{
  let cache
  const storage={setItem(k,v){cache=v},getItem(){return cache}}
  let page=0
  t.mock.method(globalThis,'fetch',async (raw,config)=>{
    const url=new URL(raw)
    assert.equal(url.origin,'https://api.github.com')
    assert.equal(url.searchParams.get('q'),'topic:mygent fork:true')
    assert.equal(url.searchParams.get('page'),String(++page))
    assert.equal(config.credentials,'omit')
    assert.equal(config.referrerPolicy,'no-referrer')
    return Response.json({total_count:101,items:Array.from({length:page===1?100:1},(_,i)=>({
      full_name:'example/r'+page+'-'+i,description:'\u202EHello',html_url:'https://not-github.invalid/'
    }))})
  })
  const data=await discoverMarket({storage})
  assert.equal(data.items.length,101)
  assert.equal(data.partial,false)
  assert.equal(data.items[0].description,' Hello')
  assert.ok(!cache.includes('not-github'))
  assert.deepEqual(await discoverMarket({storage}),data)
  assert.equal(page,2)
  t.mock.method(globalThis,'fetch',async()=>new Response('',{status:403}))
  await assert.rejects(discoverMarket({storage,force:true}),/HTTP 403/)
  assert.deepEqual(cachedMarket(storage),data)
  t.mock.method(globalThis,'fetch',async()=>Response.json({total_count:1,items:[{full_name:'evil/..'}],incomplete_results:true}))
  const partial=await discoverMarket({storage,force:true})
  assert.equal(partial.items.length,0)
  assert.equal(partial.partial,true)
  assert.deepEqual(cachedMarket(storage),data)
})

test('Kilo Code, Roo, Continue, Cline and OpenCode templates stay text-only',async()=>{
  const files={
    '.kilocodemodes':JSON.stringify({customModes:[{slug:'reader',roleDefinition:'Read',customInstructions:'Summarize',groups:['edit']}]}),
    '.roomodes':JSON.stringify({customModes:[{name:'Notes',roleDefinition:'Discuss'}]}),
    '.kilocode/rules-reader/notes.md':'Plain text',
    '.kilo/kilo.jsonc':'{"agent":{"editor":{"prompt":"{file:./editor.md}"}},"command":{"skip":{"template":"{env:SECRET}"}}}',
    '.kilo/editor.md':'Review a draft',
    '.continue/prompts/check.prompt':'name: Check\ndescription: Check file\n---\nCheck $1',
    '.continue/checks/comments.md':'Review comments',
    '.clinerules/workflows/setup.md':'Document setup',
    '.opencode/rules/style.md':'Format',
    '.clinerules/hooks/README.md':'ignore',
    '.clinerules/hooks/setup.js':'ignore',
    'plugins/unsafe.js':'ignore',
    'plugins/example.wasm':'ignore'
  }
  const unexpectedReads=[]
  const entries=Object.entries(files).map(([path,text])=>({path,size:text.length,read:async()=>{
    if(text==='ignore')unexpectedReads.push(path)
    return new Blob([text])
  }}))
  const {items,modules}=await scanPackage({source:'Local',name:'bundle',entries})
  assert.deepEqual(unexpectedReads,[])
  assert.equal(items.length,8)
  assert.equal(items.find(item=>item.title==='Check').body,'Check $1')
  assert.equal(items.find(item=>item.title==='reader').body,'Read\n\nSummarize')
  assert.equal(items.find(item=>item.title==='editor').body,'Review a draft')
  assert.doesNotMatch(JSON.stringify(items),/SECRET|groups|unsafe\.js|example\.wasm|hooks\//)
  // Script and Wasm tools are offered for separate inspection, never as templates.
  assert.deepEqual(modules.map(entry=>entry.path).sort(),['plugins/example.wasm','plugins/unsafe.js'])
})

async function browserTest(t){
  const host=await serve({port:0})
  t.after(()=>host.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block',locale:'en-US'})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  t.after(()=>assert.deepEqual(errors,[]))
  return {page,url:'http://127.0.0.1:'+host.address().port+'/'}
}

test('Market opens on demand, reviews pinned files, installs only after consent and reuses cached search',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const {page,url}=await browserTest(t)
    const hash='c'.repeat(40),raw=await readFile('examples/upper.wasm')
    const text='Run review for $1'
    const requests=[]
    const tree=[{path:'commands/review.md',type:'blob',mode:'100644',size:text.length},{path:'upper.wasm',type:'blob',mode:'100644',size:raw.length}]
    await page.route('https://**/*',async route=>{
      const path=new URL(route.request().url()).pathname
      requests.push(path)
      if(path==='/search/repositories')return route.fulfill({json:{total_count:1,items:[{full_name:'sample/plugin',description:'<img src=bogus>'}]}})
      if(path==='/repos/sample/plugin/commits/HEAD')return route.fulfill({json:{sha:hash}})
      if(path==='/repos/sample/plugin/git/trees/'+hash)return route.fulfill({json:{tree}})
      if(path==='/sample/plugin/'+hash+'/commands/review.md')return route.fulfill({body:text})
      if(path==='/sample/plugin/'+hash+'/upper.wasm')return route.fulfill({body:raw})
      return route.abort()
    })
    const installed=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('mygent.modules.v1')||'[]'))
    await page.goto(url)
    await page.waitForFunction(()=>!!document.getElementById('plugins').onclick)
    assert.deepEqual(requests,[])
    await page.click('#plugins')
    await page.click('.market-toggle')
    const market=page.locator('.plugin-market')
    await market.getByText('sample/plugin').waitFor()
    assert.deepEqual(requests,['/search/repositories'])
    assert.equal(await market.locator('img').count(),0)
    await market.getByRole('button',{name:'Review',exact:true}).click()
    await page.getByText('Review commands/review.md').waitFor()
    assert.equal((await installed()).length,0)
    assert.ok(!requests.at(-1).endsWith('.wasm'))
    page.once('dialog',d=>d.dismiss())
    await page.getByText('Inspect upper.wasm',{exact:true}).click()
    await page.getByText(/^upper · .*SHA-256/).waitFor()
    assert.equal((await installed()).length,0)
    page.on('dialog',d=>d.accept())
    await page.getByText('Inspect upper.wasm',{exact:true}).click()
    await page.getByText('Installed. Use /run upper text').waitFor()
    await page.getByText('Select all templates',{exact:true}).click()
    await page.getByText('Install selected templates',{exact:true}).click()
    await page.getByText(/Installed 1 templates/).waitFor()
    const result=await installed()
    assert.deepEqual(result.map(p=>p.kind),['wasm','skill'])
    assert.ok(result.every(p=>p.source.includes(hash)))
    assert.equal(await page.evaluate(()=>localStorage.getItem('mygent.prompt-grants.v1')),null)
    const registry=page.locator('.module-registry')
    await registry.getByText('Check listed',{exact:true}).click()
    await registry.getByText('Checked 2 · Needs attention 0').waitFor()
    await page.evaluate(()=>localStorage.setItem('mygent.prompt-grants.v1',JSON.stringify({upper:'stale'})))
    await registry.getByText('Disable listed',{exact:true}).click()
    assert.ok((await installed()).every(item=>item.disabled))
    await registry.getByText('Disabled · 2',{exact:true}).waitFor()
    assert.equal(await page.evaluate(()=>localStorage.getItem('mygent.prompt-grants.v1')),'{}')
    const run=()=>page.evaluate(async()=>{
      const {runLocal}=await import('./local.js')
      return runLocal({text:'/run upper hello'})
    })
    await assert.rejects(run(),/Enable this plugin/)
    const card=registry.locator('[data-module=upper]')
    await card.locator('summary').click()
    await card.getByText('Enable',{exact:true}).click()
    assert.equal(await run(),'HELLO')
    await card.getByText('Review update',{exact:true}).click()
    await page.getByText('Review commands/review.md').waitFor()
    assert.equal(requests.filter(path=>path.endsWith('/commits/HEAD')).length,2)
    await card.getByText('Remove',{exact:true}).click()
    assert.equal((await installed()).length,1)
    const skill=registry.locator('[data-module="'+result[1].id+'"]')
    await skill.locator('summary').click()
    await page.evaluate(()=>{
      const key='mygent.modules.v1',items=JSON.parse(localStorage.getItem(key))
      items[0].body+='modified'
      localStorage.setItem(key,JSON.stringify(items))
    })
    await skill.getByText('Check health',{exact:true}).click()
    await registry.getByText('Error · 1',{exact:true}).waitFor()
    await skill.getByText('Skill content changed').waitFor()
    await page.reload()
    await page.waitForFunction(()=>!!document.getElementById('plugins').onclick)
    await page.click('#plugins')
    await page.click('.market-toggle')
    await market.getByText('sample/plugin').waitFor()
    assert.equal(requests.filter(path=>path==='/search/repositories').length,1)
    await page.setViewportSize({width:360,height:780})
    assert.ok(await market.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  })

test('Live upstream starter templates install, persist and fill a draft without activating grants',
  {skip:!process.env.CHROMIUM_PATH||process.env.MYGENT_LIVE_MARKET!=='1'},async t=>{
    const {page,url}=await browserTest(t)
    page.setDefaultTimeout(40000)
    page.on('dialog',d=>/^Install 1 inactive templates/.test(d.message())?d.accept():d.dismiss())
    await page.goto(url)
    for(const example of examples){
      await page.waitForFunction(()=>!!document.getElementById('plugins').onclick)
      await page.click('#plugins')
      await page.click('.market-toggle')
      const market=page.locator('.plugin-market')
      await market.locator('summary').click()
      await market.getByRole('button',{name:example.label,exact:true}).click()
      const row=page.getByText('Review '+example.entry,{exact:true})
      await row.waitFor()
      await row.locator('../..').getByRole('checkbox').check()
      await page.getByText('Install selected templates',{exact:true}).click()
      await page.getByText(/Installed 1 templates/).waitFor()
      await page.reload()
      await page.waitForFunction(()=>!!document.getElementById('plugins').onclick)
      await page.click('#plugins')
      const item=await page.evaluate(path=>JSON.parse(localStorage.getItem('mygent.modules.v1')).find(p=>p.path===path),example.entry)
      assert.ok(item.source.includes(example.url.split('/tree/')[1].slice(0,40)))
      assert.ok(item.body.length>100)
      assert.equal(await page.evaluate(()=>localStorage.getItem('mygent.prompt-grants.v1')),null)
      const summary=page.getByText(item.format+' · '+item.id,{exact:true})
      await summary.click()
      await summary.locator('..').getByText('Use once',{exact:true}).click()
      assert.ok((await page.locator('#prompt').inputValue()).includes(item.id))
      assert.equal(await page.locator('#feed article').count(),0)
      await page.fill('#prompt','')
      console.log(example.label,item.sourceHash)
      await page.reload()
    }
  })
