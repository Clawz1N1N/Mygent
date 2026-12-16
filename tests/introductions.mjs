import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'

const url=process.env.MYGENT_TEST_URL
test('three clients verify private routed and direct links, with no inherited permissions',{skip:!url,timeout:100000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,
    args:['--allow-loopback-in-peer-connection','--disable-features=WebRtcHideLocalIpsWithMdns']})
  t.after(()=>browser.close())
  const pages=await Promise.all([0,1,2].map(()=>browser.newPage()))
  const [bridge,left,right]=pages
  const frames=[],errors=[]
  await Promise.all(pages.map(async(p,index)=>{
    p.setDefaultTimeout(20000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.exposeFunction('sendTo',async(i,body)=>{
      if(body.kind==='route'&&body.op==='frame')frames.push(body.value)
      // The two existing verified links deliver asynchronously like WebRTC.
      await pages[i].evaluate(([from,packet])=>{window.links[from]?.receive(packet)},[index,body])
    })
    await p.goto(url)
    await p.waitForFunction(()=>!!document.querySelector('#devices').onclick)
    await p.click('#devices')
    await p.locator('.introductions').waitFor()
    await p.getByLabel('Device name',{exact:true}).fill(['Bridge','West','East'][index])
    await p.getByLabel('Device name',{exact:true}).blur()
    await p.evaluate(()=>{window.links={}})
  }))
  const create=(p,id)=>p.evaluate(async i=>{
    const {attachLink}=await import('./live.js')
    window.links[i]=attachLink({name:'paired '+i,send:packet=>sendTo(i,packet)})
  },id)
  await create(bridge,1);await create(bridge,2)
  await create(left,0);await create(right,0)
  const btn=(p,name)=>p.locator('.introductions').getByRole('button',{name,exact:true})
  const count=p=>p.evaluate(async()=>(await import('./introductions.js')).introducedPeers().length)
  for(const method of ['relay','direct']){
    await bridge.getByLabel('First device',{exact:true}).selectOption({index:1})
    await bridge.getByLabel('Second device',{exact:true}).selectOption({index:2})
    await bridge.getByLabel('Connection method',{exact:true}).selectOption(method)
    await btn(bridge,'Introduce devices').click()
    for(const p of [left,right])await btn(p,'Accept introduction').click()
    for(const p of [left,right])await btn(p,'Codes match · enable live workspace').waitFor()
    assert.equal(await left.locator('.route-card strong').textContent(),await right.locator('.route-card strong').textContent())
    await btn(left,'Codes match · enable live workspace').click()
    assert.equal(await count(left),0)
    await btn(right,'Codes match · enable live workspace').click()
    for(const [p,remote] of [[left,'East'],[right,'West']]){
      await p.waitForFunction(name=>[...document.querySelectorAll('#hub button')].some(el=>el.textContent.startsWith('Sync with ')&&el.textContent.includes(name)),remote)
      assert.equal(await count(p),1)
      assert.equal(await p.locator('#coordinator option').count(),1)
    }
    if(method==='relay'){
      assert.ok(frames.length>=4)
      assert.ok(frames.every(d=>!Buffer.from(d,'base64').toString().includes('West')))
      await btn(bridge,'End introduction').click()
      for(const p of [left,right])await p.locator('.route-card').waitFor({state:'detached'})
    }else{
      await bridge.locator('.route-card').waitFor({state:'detached'})
      for(const p of [left,right])await p.evaluate(()=>window.links[0].close())
      assert.equal(await count(left),1)
      await btn(left,'Disconnect route').click()
      await right.locator('.route-card').waitFor({state:'detached'})
    }
  }
  assert.deepEqual(errors,[])
})
