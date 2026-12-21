import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {serve} from '../tools/subscriptions.mjs'
import {manifestPlugins,pluginPage,remoteServers,mcpPage,documentationServers,inspectServerProject} from '../apps/web/market-sources.js'

test('Official marketplaces resolve local plugin folders and pinned GitHub sources only',()=>{
  const sha='b'.repeat(40)
  const sources=['./plugins/review',{source:'local',path:'./plugins/notes'},
    {source:'url',url:'https://github.com/example/notes.git',sha},
    {source:'git-subdir',url:'https://github.com/example/macros',sha,path:'commands/rules'},
    './plugins/../../escape','./plugins/%2e%2e','file:///C:/foo',
    {source:'url',url:'https://github.com/example/unsigned'},
    {source:'url',url:'https://github.com@other.invalid/test',sha}]
  const rows=manifestPlugins('example/official',{plugins:sources.map((source,i)=>({source,name:'test'+i}))})
  assert.deepEqual(rows.map(r=>r.link),[
    'https://github.com/example/official/tree/HEAD/plugins/review',
    'https://github.com/example/official/tree/HEAD/plugins/notes',
    'https://github.com/example/notes/tree/'+sha,
    'https://github.com/example/macros/tree/'+sha+'/commands/rules'
  ])
})

test('Pi, Kiro and Amazon Q discovery scopes GitHub and npm to matching package topics',async t=>{
  let expected
  t.mock.method(globalThis,'fetch',async raw=>{
    const url=new URL(raw)
    if(url.hostname==='registry.npmjs.org'){
      assert.equal(url.searchParams.get('text').trim(),'keywords:'+expected)
      return Response.json({total:0,objects:[]})
    }
    assert.equal(url.searchParams.get('q').trim(),'topic:'+expected+' archived:false')
    return Response.json({total_count:0,items:[]})
  })
  for(const [id,topic] of Object.entries({pi:'pi-package',kiro:'kiro-cli',amazonq:'amazon-q-cli'})){
    expected=topic
    assert.deepEqual((await pluginPage(id)).errors,[])
  }
})

test('GitHub discovery survives partial aggregator failure and does not fetch package code',async t=>{
  const requests=[]
  t.mock.method(globalThis,'fetch',async(raw,opts)=>{
    const url=new URL(raw)
    requests.push(url.hostname)
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.redirect,'error')
    if(url.hostname==='registry.npmjs.org')return new Response('',{status:503})
    assert.match(url.searchParams.get('q'),/^topic:opencode-plugin archived:false /)
    return Response.json({total_count:1,items:[{full_name:'example/tools',description:'Sample'}]})
  })
  const data=await pluginPage('opencode',{query:'spellcheck'})
  assert.deepEqual(data.errors,['npm HTTP 503'])
  assert.equal(data.items[0].link,'https://github.com/example/tools')
  assert.deepEqual(requests.sort(),['api.github.com','registry.npmjs.org'])
})

test('MCP directory filters unsupported transports, private endpoints and credentials',async t=>{
  const urls=['https://tools.example.org/mcp','http://127.0.0.1/mcp','https://127.0.0.1/mcp','https://server.local/s',
    'https://user:pass@tools.example.org','https://tools.example.org/token/secret',
    'https://tools.example.org/{AUTH}','https://tools.example.org?key=secret','https://tools.example.org/x#secret']
  const server={name:'test',remotes:[...urls.map(url=>({url,type:'streamable-http'})),{url:urls[0],type:'sse'},
    {url:urls[0],type:'streamable-http',headers:[{name:'X-API-KEY',isRequired:true}]}]}
  assert.deepEqual(remoteServers(server).map(row=>row.link),[urls[0]])
  const sha='2'.repeat(40)
  t.mock.method(globalThis,'fetch',async raw=>{
    const url=new URL(raw)
    if(url.hostname==='api.github.com')return Response.json({sha})
    if(url.hostname==='raw.githubusercontent.com'){
      assert.equal(url.pathname,'/example/repo/'+sha+'/server.json')
      return Response.json(server)
    }
    assert.equal(url.hostname,'registry.modelcontextprotocol.io')
    assert.equal(url.searchParams.get('cursor'),'repo/name:1.2')
    return Response.json({servers:[{server},{server:{name:'local',packages:[{command:'untrusted'}]}}],
      metadata:{nextCursor:'repo/name:1.3'}})
  })
  const page=await mcpPage({cursor:'repo/name:1.2'})
  assert.equal(page.omitted,1)
  assert.equal(page.more,'repo/name:1.3')
  assert.equal((await inspectServerProject('https://github.com/example/repo'))[0].link,urls[0])
  await assert.rejects(inspectServerProject('https://other.invalid/example/repo'),/Invalid repository/)
})

async function launch(t){
  const host=await serve({port:0})
  t.after(()=>host.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1120,height:840},locale:'en-US'})
  page.setDefaultTimeout(20000)
  await page.goto('http://127.0.0.1:'+host.address().port)
  await page.waitForFunction(()=>!!document.getElementById('mcp').onclick)
  return page
}

test('MCP Market saves only an approved endpoint and makes no connection on discovery',{skip:!process.env.CHROMIUM_PATH},async t=>{
  const page=await launch(t)
  const network=[]
  await page.route('https://**/*',async route=>{
    const url=new URL(route.request().url())
    network.push(url.hostname)
    if(url.hostname!=='registry.modelcontextprotocol.io')return route.abort()
    await route.fulfill({json:{servers:[{server:{name:'Notes',description:'<img src=x>',
      remotes:[{type:'streamable-http',url:'https://tools.example.org/mcp',headers:[{name:'Authorization',value:'secret'}]}]}}]}})
  })
  await page.click('#mcp')
  await page.setViewportSize({width:360,height:800})
  const directory=page.locator('#mcpManager .agent-directory')
  await directory.getByText('MCP Market',{exact:true}).click()
  assert.deepEqual(network,[])
  await directory.getByLabel('Catalog',{exact:true}).selectOption('registry')
  await directory.getByText('Notes',{exact:true}).first().waitFor()
  assert.equal(await directory.locator('img').count(),0)
  assert.ok(await directory.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('mygent.mcp.servers.v1')||'[]'))
  const add=directory.getByRole('button',{name:'Add to Mygent'})
  page.once('dialog',d=>d.dismiss())
  await add.click()
  assert.deepEqual(await read(),[])
  page.once('dialog',d=>d.accept())
  await add.click()
  await page.locator('.serverCard[data-state=disabled]').waitFor()
  assert.deepEqual(await read(),['https://tools.example.org/mcp'])
  assert.deepEqual(network,['registry.modelcontextprotocol.io'])
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/secret/)
})

test('Live MCP directory and read-only tool discovery across independent servers',
  {skip:process.env.MYGENT_LIVE_MARKET!=='1'||!process.env.CHROMIUM_PATH},async t=>{
    const page=await launch(t)
    const result=await page.evaluate(async servers=>{
      const {connectMcp}=await import('./mcp-client.js')
      const {mcpPage}=await import('./market-sources.js')
      const registry=await mcpPage({query:'cloudflare'})
      const services=await Promise.all(servers.map(async ({link,name})=>{
        try{
          const client=await connectMcp(link,'')
          const count=client.tools.length
          client.close()
          return {name,count}
        }catch(error){return {name,error:error.message}}
      }))
      return {registry:registry.items.length,services}
    },documentationServers)
    console.log(result)
    assert.ok(result.registry>0)
    assert.ok(result.services.filter(s=>s.count>0).length>=2)
  })
