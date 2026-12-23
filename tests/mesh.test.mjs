import {chromium} from 'playwright-core'
import test from 'node:test'
import assert from 'node:assert/strict'
const url=process.env.MYGENT_TEST_URL
test('Two independent profiles: WebRTC without STUN/TURN and a real Wasm plugin',{skip:!url,timeout:45000},async()=>{
  // Isolated browser only. Hosted macOS does not route multicast DNS between
  // contexts. Let Chromium use loopback for this same-machine network test.
  const args=process.platform==='darwin'?['--allow-loopback-in-peer-connection','--disable-features=WebRtcHideLocalIpsWithMdns']:[]
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args})
  try{
    const [a,b]=await Promise.all([browser.newPage(),browser.newPage()])
    const errors=[]
    for(const p of [a,b]){
      p.on('pageerror',e=>errors.push(e.message))
      p.setDefaultTimeout(12000)
      await p.goto(url)
      await p.waitForFunction(()=>document.querySelector('#devices').onclick)
      await p.evaluate(async()=>{
        const {Peer}=await import('./mesh.js')
        window.peer=new Peer({status:text=>window.statusText=text,compare:code=>window.code=code,receive:data=>window.data=data})
      })
    }
    const offer=await a.evaluate(()=>peer.offer())
    const answer=await b.evaluate(offer=>peer.answer(offer),offer)
    await a.evaluate(answer=>peer.finish(answer),answer)
    for(const p of [a,b])await p.waitForFunction(()=>peer.dc.readyState==='open')
    assert.equal(await a.evaluate(()=>code),await b.evaluate(()=>code))
    await a.evaluate(()=>peer.confirm())
    await assert.rejects(a.evaluate(()=>peer.send({version:1,chats:[]})))
    await b.evaluate(()=>peer.confirm())
    for(const p of [a,b])await p.waitForFunction(()=>peer.ready)
    const content='Перевірка'.repeat(10000)
    await a.evaluate(async content=>peer.send({version:1,chats:[{title:'Тест',messages:[{role:'assistant',content}],updated:2}],key:'sensitive'}),content)
    await b.waitForFunction(()=>window.data)
    const result=await b.evaluate(()=>window.data)
    assert.equal(result.chats[0].messages[0].content,content)
    assert.ok(!result.key)
    await b.evaluate(()=>{peer.receiveFile=async(name,blob)=>{window.received=[name,blob.size,new Uint8Array(await blob.arrayBuffer())[50000]]}})
    await a.evaluate(()=>peer.sendFile(new File([new Uint8Array(50001).fill(237)],'проєкт.bin')))
    await b.waitForFunction(()=>window.received)
    assert.deepEqual(await b.evaluate(()=>window.received),['проєкт.bin',50001,237])
    await assert.rejects(a.evaluate(()=>peer.sendFile(new File([new Uint8Array(5242881)],'big'))))
    await a.click('#plugins')
    a.on('dialog',d=>d.accept())
    await a.getByLabel('Package file',{exact:true}).setInputFiles('examples/upper.wasm')
    await a.getByText('From file',{exact:true}).click()
    await a.getByText('Remove upper').waitFor()
    const output=await a.evaluate(async()=> (await import('./local.js')).runLocal({text:'/run upper Mygent'}))
    assert.equal(output,'MYGENT')
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
})

test('Rune browser bridge exchanges binary files with the web workspace over WebRTC',{skip:!url,timeout:45000},async()=>{
  const {readFile}=await import('node:fs/promises')
  const rust=await readFile('apps/rune/src/peer_web.rs','utf8')
  const source=rust.split('inline_js = r#"')[1].split('"#)]')[0]
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--allow-loopback-in-peer-connection']})
  try{
    const [a,b]=await Promise.all([browser.newPage(),browser.newPage()])
    await Promise.all([a.goto(url),b.goto(url)])
    await a.route('**/rune-peer-source.js',route=>route.fulfill({contentType:'text/javascript',body:source}))
    await a.evaluate(async()=>{
      window.events={}
      window.bridge=await import('./rune-peer-source.js')
      await bridge.launch('offer','',(k,v)=>events[k]=v)
    })
    const offer=await a.evaluate(()=>events.offer)
    assert.ok(offer)
    const answer=await b.evaluate(async offer=>{
      const {Peer}=await import('./mesh.js')
      window.peer=new Peer({status:()=>{},compare:code=>window.code=code,receiveFile:async(name,blob)=>{
        window.received=[name,blob.size,new Uint8Array(await blob.arrayBuffer())[50000]]
      }})
      return peer.answer(offer)
    },offer)
    await a.evaluate(answer=>bridge.launch('finish',answer,null),answer)
    await a.waitForFunction(()=>events.compare)
    await b.waitForFunction(()=>window.code)
    assert.equal(await a.evaluate(()=>events.compare),await b.evaluate(()=>code))
    await a.evaluate(()=>bridge.transmit('',''))
    await b.evaluate(()=>peer.confirm())
    await a.waitForFunction(()=>Object.hasOwn(events,'ready'))
    await b.waitForFunction(()=>peer.ready)
    await Promise.all([
      a.evaluate(()=>bridge.sendfile('тест.zip',new Uint8Array(50001).fill(241))),
      b.evaluate(()=>peer.sendFile(new File([new Uint8Array(51000).fill(123)],'data.bin')))
    ])
    await a.waitForFunction(()=>events.file)
    await b.waitForFunction(()=>window.received)
    assert.deepEqual(await b.evaluate(()=>received),['тест.zip',50001,241])
    assert.equal(await a.evaluate(()=>events.file),'data.bin:'+Buffer.alloc(51000,123).toString('base64'))
    await a.evaluate(()=>bridge.disconnect())
  }finally{await browser.close()}
})
