import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const url=process.env.MYGENT_TEST_URL
test('Rune web bridge pairs two isolated clients and transfers a chat only after mutual approval',{skip:!url,timeout:45000},async()=>{
  const code=(await readFile('apps/rune/src/peer_web.rs','utf8')).match(/inline_js\s*=\s*r#"([\s\S]*?)"#/)[1]
  const args=process.platform==='darwin'?['--allow-loopback-in-peer-connection','--disable-features=WebRtcHideLocalIpsWithMdns']:[]
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args})
  try{
    const [a,b]=await Promise.all([browser.newPage(),browser.newPage()])
    for(const page of [a,b]){
      page.setDefaultTimeout(10000)
      await page.goto(new URL('standard.json',url).href)
      await page.evaluate(async code=>{
        // Keep the real connection and channel. Exercise both connectivity
        // notifications without dropping the local network or disabling ICE.
        const Native=RTCPeerConnection
        window.RTCPeerConnection=class extends Native{
          constructor(...args){super(...args);window.connection=this}
        }
        window.api=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
        window.events={}
        window.collect=(key,value)=>events[key]=value
      },code)
    }
    const offer=await a.evaluate(async()=>{await api.launch('offer','',collect);return events.offer})
    assert.ok(offer)
    const answer=await b.evaluate(async text=>{await api.launch('answer',text,collect);return events.offer},offer)
    assert.ok(answer)
    await a.evaluate(text=>api.launch('finish',text,collect),answer)
    for(const p of [a,b])await p.waitForFunction(()=>events.compare)
    assert.equal(await a.evaluate(()=>events.compare),await b.evaluate(()=>events.compare))
    await a.evaluate(()=>api.transmit(''))
    assert.equal(await a.evaluate(()=>'ready' in events),false)
    await b.evaluate(()=>api.transmit(''))
    for(const p of [a,b])await p.waitForFunction(()=>'ready' in events)
    await a.evaluate(()=>api.transmit('', 'Studio'))
    await b.waitForFunction(()=>events.name==='Studio')
    await b.evaluate(()=>api.transmit('', 'Phone'))
    await a.waitForFunction(()=>events.name==='Phone')
    await b.evaluate(()=>api.transmit('', 'Tablet'))
    await a.waitForFunction(()=>events.name==='Tablet')
    assert.equal(await a.evaluate(()=>'in' in events),false)
    for(const p of [a,b])await p.waitForFunction(()=>'sync-support' in events)
    for(const p of [a,b])assert.equal(await p.evaluate(()=>events['sync-support']),'portable')
    const activity={op:'Changes',from:1,to:1,seq:1,chats:[],browser:null,
      activity:{turns:2,reviewing:1,running:4,finished:2,total:6}}
    await a.evaluate(data=>api.synchronize(JSON.stringify(data)),activity)
    await b.waitForFunction(()=>events.sync)
    assert.deepEqual(await b.evaluate(()=>JSON.parse(events.sync)),activity)
    await b.evaluate(()=>{delete events.sync})
    const offerText={op:'Changes',from:1,to:1,seq:2,chats:[],browser:null,
      components:[{path:'skills/review/SKILL.md',text:'Перевір зміни.'}]}
    await a.evaluate(data=>api.synchronize(JSON.stringify(data)),offerText)
    await b.waitForFunction(()=>events.sync)
    assert.deepEqual(await b.evaluate(()=>JSON.parse(events.sync)),offerText)
    await b.evaluate(()=>{delete events.sync})
    const stop={op:'Task',from:1,to:1,request:{kind:'Stop',ticket:{chat:2,id:9}}}
    await b.evaluate(data=>api.synchronize(JSON.stringify(data)),stop)
    await a.waitForFunction(()=>events.sync)
    assert.deepEqual(await a.evaluate(()=>JSON.parse(events.sync)),stop)
    await a.evaluate(()=>{delete events.sync})
    const notices=await a.evaluate(()=>{
      Object.defineProperty(connection,'connectionState',{value:'disconnected',configurable:true})
      connection.onconnectionstatechange()
      const down=events.notice
      delete connection.connectionState
      connection.onconnectionstatechange()
      return [down,events.notice]
    })
    assert.deepEqual(await a.evaluate(()=>['suspend-controls','resume-controls'].map(key=>key in events)),[true,true])
    assert.match(notices[0],/interrupted/)
    assert.match(notices[1],/Reconnected/)
    const deltas=[{data:'α'.repeat(512000)},{data:'β'.repeat(1024000)}]
    await Promise.all([a,b].map((p,i)=>p.evaluate(data=>api.synchronize(JSON.stringify(data)),deltas[i])))
    for(const [p,delta] of [[b,deltas[0]],[a,deltas[1]]]){
      await p.waitForFunction(()=>events.sync)
      assert.equal(await p.evaluate(data=>JSON.parse(events.sync).data===data,delta.data),true)
      assert.equal(await p.evaluate(()=>'in' in events),false)
    }
    const archive={version:1,chats:[{title:'Note',updated:1,messages:[{role:'user',content:'Зразок'.repeat(8000)}]}]}
    await b.evaluate(()=>{delete events.sync})
    await a.evaluate(data=>Promise.all([
      api.transmit(JSON.stringify(data)), api.synchronize('{"ack":7}'), api.transmit('', 'Desktop')
    ]),archive)
    await b.waitForFunction(()=>events.name==='Desktop' && events.sync)
    assert.deepEqual(await b.evaluate(()=>JSON.parse(events.sync)),{ack:7})
    assert.equal(await b.evaluate(()=>'closed' in events),false)
    await b.waitForFunction(()=>events.in)
    assert.deepEqual(await b.evaluate(()=>JSON.parse(events.in)),archive)
    for(const p of [a,b])await p.evaluate(()=>api.disconnect())
  }finally{await browser.close()}
})
