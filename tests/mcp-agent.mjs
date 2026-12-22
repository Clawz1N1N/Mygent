import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'

const base=process.env.MYGENT_TEST_URL
const call={tool:'mcp',id:'t1',arguments:{topic:'release notes'}}

async function setup(t){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(10000)
  const endpoint='https://mcp-example.invalid/fixture'
  const calls=[]
  await page.route(endpoint,async route=>{
    const request=route.request()
    const headers={'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'Mcp-Session-Id','Mcp-Session-Id':'private-server-identifier'}
    assert.equal(request.headers().authorization,'Bearer private-authorization')
    const {method,id,params}=request.postDataJSON()
    if(method==='notifications/initialized')return route.fulfill({headers,status:202})
    if(method==='tools/call')calls.push(params)
    const result=method==='initialize'?{protocolVersion:'2025-06-18'}:method==='tools/list'?{tools:[
      {name:'find',description:'Find project notes',inputSchema:{type:'object',required:['topic'],properties:{topic:{type:'string'}}}}
    ]}:{content:[{type:'text',text:'<b>Untrusted notes</b>'},{type:'image',data:'binary-payload'}],_meta:{trace:'server-only'}}
    await route.fulfill({headers,json:{id,jsonrpc:'2.0',result}})
  })
  await page.goto(base)
  await page.waitForFunction(()=>!!document.querySelector('#mcp')?.onclick)
  await page.click('#mcp')
  const button=name=>page.getByRole('button',{name,exact:true}).click()
  const grant=async()=>{
    await button('Offer to Agent')
    await button('Offer for 15 minutes')
    await page.getByRole('button',{name:'Revoke Agent access'}).waitFor()
  }
  await page.getByLabel('Server URL').fill(endpoint)
  await page.getByLabel('Bearer token (optional)').fill('private-authorization')
  await button('Connect')
  await page.getByRole('button',{name:'Offer to Agent'}).waitFor()
  const snapshot=()=>page.evaluate(async()=>{
    const {agentMcp}=await import('./mcp-client.js')
    window.offered=agentMcp()
    return window.offered?.instructions??null
  })
  const request=action=>page.evaluate(action=>window.offered.invoke(action),action)
  return {page,button,grant,snapshot,request,calls}
}

test('Agent MCP uses per-tab grants and distinct approvals for side effects and disclosure',{skip:!base},async t=>{
  const {page,button,grant,snapshot,request,calls}=await setup(t)
  assert.equal(await snapshot(),null)
  await grant()
  const meta=await snapshot()
  assert.equal(JSON.parse(meta)[0].name,'find')
  assert.doesNotMatch(meta,/private-|mcp-example/)
  assert.match(await request({...call,arguments:{}}),/missing/)
  const denied=request(call)
  await button('Decline')
  assert.match(await denied,/declined/)
  assert.equal(calls.length,0)
  assert.match(await request(call),/unavailable/)

  await snapshot()
  const withheld=request(call)
  await button('Run once')
  const preview=page.getByRole('dialog',{name:'Share this result with the model?'}).locator('pre')
  await preview.waitFor()
  assert.equal(await preview.innerText(),'<b>Untrusted notes</b>')
  assert.equal(await preview.locator('b').count(),0)
  await button('Decline')
  assert.match(await withheld,/withheld/)
  assert.deepEqual(calls,[{name:'find',arguments:call.arguments}])
  await snapshot()
  const accepted=request(call)
  await button('Run once')
  await button('Share once')
  assert.equal(await accepted,'<b>Untrusted notes</b>')
  assert.equal(calls.length,2)
  await button('Revoke Agent access')
  assert.match(await request(call),/unavailable/)
  assert.equal(await snapshot(),null)
})

test('Refresh, timeout and disconnect invalidate old MCP aliases without replay',{skip:!base},async t=>{
  const {page,button,grant,snapshot,request,calls}=await setup(t)
  await grant()
  await snapshot()
  await button('Refresh')
  await grant()
  assert.match(await request(call),/unavailable/)
  await snapshot()
  await page.evaluate(()=>{
    const original=Date.now
    Date.now=()=>original()+901000
  })
  assert.match(await request(call),/unavailable/)
  assert.equal(await snapshot(),null)
  await button('Disconnect')
  assert.equal(await snapshot(),null)
  assert.equal(calls.length,0)
})

test('MCP manager tracks failures, restores a fresh session and removes it without leaking grants',{skip:!base},async t=>{
  const {page,button,grant,snapshot}=await setup(t)
  const card=page.locator('#mcpManager .serverCard')
  const state=async name=>card.locator('.serverHealth').getByText(name,{exact:true}).waitFor()
  await state('Connected')
  await grant()
  await page.route('https://mcp-example.invalid/fixture',r=>r.fulfill({status:503,headers:{'Access-Control-Allow-Origin':'*'}}),{times:1})
  await button('Refresh')
  await state('Needs attention')
  assert.match(await card.innerText(),/503/)
  assert.equal(await snapshot(),null)
  await button('Edit connection')
  assert.equal(await page.getByLabel('Bearer token (optional)').inputValue(),'')
  await page.getByLabel('Bearer token (optional)').fill('private-authorization')
  await button('Retry')
  await state('Connected')
  assert.equal(await snapshot(),null)
  await button('Disconnect')
  await state('Disabled')
  page.once('dialog',dialog=>dialog.accept())
  await card.getByRole('button',{name:'Remove',exact:true}).click()
  assert.equal(await card.count(),0)
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/private-authorization/)
})

test('MCP keeps management visible across multiple servers without carrying arguments between tools',{skip:!base},async t=>{
  const {page,button}=await setup(t)
  const manager=page.locator('#mcpManager')
  const cards=manager.locator('.serverCard')
  await page.getByLabel('JSON arguments').fill('{"topic":"first"}')
  await manager.locator('.serverSetup summary').click()
  const other='https://mcp-example.invalid/other'
  await page.route(other,async route=>{
    const request=route.request()
    const {method,id}=request.postDataJSON()
    assert.equal(request.headers().authorization,undefined)
    const headers={'Access-Control-Allow-Origin':'*'}
    if(method==='notifications/initialized')return route.fulfill({headers,status:202})
    const result=method==='initialize'?{protocolVersion:'2025-06-18',serverInfo:{name:'Calendar',version:'1'}}:
      {tools:[{name:'schedule',inputSchema:{type:'object'}}]}
    await route.fulfill({headers,json:{id,jsonrpc:'2.0',result}})
  })
  await page.getByLabel('Server URL').fill(other)
  await button('Connect')
  await manager.getByText('Connected · 2').waitFor()
  assert.equal(await cards.count(),2)
  assert.equal(await manager.locator('.serverTools[open]').count(),0)
  const search=manager.getByRole('searchbox')
  await search.fill('schedule')
  assert.equal(await cards.first().isVisible(),false)
  await cards.last().locator('summary').click()
  assert.equal(await cards.last().locator('textarea').inputValue(),'{}')
  await cards.last().getByRole('button',{name:'Disconnect'}).click()
  await search.fill('')
  assert.equal(await cards.first().locator('textarea').inputValue(),'{"topic":"first"}')
  await manager.getByText('Disabled · 1').waitFor()
})

test('active Agent turns detect new grants without ever recycling revoked MCP IDs',{skip:!base},async t=>{
  const {page,button,grant,request}=await setup(t)
  await page.evaluate(async()=>{window.offered=(await import('./mcp-client.js')).agentMcp({live:true})})
  const refresh=()=>page.evaluate(()=>window.offered.refresh())
  assert.equal(await refresh(),'')
  page.on('dialog',dialog=>dialog.accept())
  await grant()
  assert.match(await refresh(),/"id":"t1"/)
  await button('Revoke Agent access')
  assert.equal(await refresh(),'')
  await grant()
  const current=await refresh()
  assert.match(current,/"id":"t2"/)
  assert.doesNotMatch(current,/private-|mcp-example|"id":"t1"/)
  assert.match(await request({tool:'mcp',id:'t1',arguments:{topic:'notes'}}),/unavailable/)
})
