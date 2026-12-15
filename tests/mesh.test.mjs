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
    await a.click('#devices')
    a.on('dialog',d=>d.accept())
    await a.locator('#hub input[accept=".md,.wasm"]').setInputFiles('examples/upper.wasm')
    await a.getByText('З файлу',{exact:true}).click()
    await a.getByText('Видалити upper').waitFor()
    const output=await a.evaluate(async()=> (await import('./local.js')).runLocal({text:'/run upper Mygent'}))
    assert.equal(output,'MYGENT')
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
})
