import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {serve} from '../tools/subscriptions.mjs'
import {receiveKeyShare,registerKeyShare} from '../apps/web/key-share.js'

const profile={provider:'openai',model:'demo-model',baseUrl:'https://api.openai.com/v1',label:'Demo'}
const packet={...profile,key:'synthetic-test-string',nonce:'0'.repeat(32)}

test('Key imports reject local, OAuth, unmatched, duplicate and already active profiles before confirmation',()=>{
  let rows=[{...profile,id:'x',enabled:false}]
  registerKeyShare({list:()=>rows,accept:()=>assert.fail('unexpected import')})
  for(const change of [
    {provider:'codex'},{provider:'ollama'},{provider:'browser'},{provider:'local-hf'},
    {oauth:true},{cliProfile:'user'},{provider:'custom',baseUrl:'http://localhost/v1'},
    {provider:'custom',baseUrl:'https://192.168.1.1/v1'},{provider:'custom',baseUrl:'https://test.local/v1'},
    {provider:'custom',baseUrl:'https://example.test/token/opaque'},
    {model:'gguf:abc'},{model:'bad\nname'},{baseUrl:'https://evil.invalid/v1'},{key:'bad\r\nkey'},
    {nonce:123},{key:''},{url:'https://other.example/'}
  ]){
    rows=[{...profile,...change,id:'x',enabled:false}]
    assert.equal(receiveKeyShare('Test device',{...packet,...change}),false)
  }
  rows=[{...profile,id:'x',enabled:false}]
  for(const change of [{label:'Other'},{model:'other'},{baseUrl:profile.baseUrl+'/'},{provider:'custom'}]){
    assert.equal(receiveKeyShare('Test device',{...packet,...change}),false)
  }
  rows.push({...rows[0],id:'y'})
  assert.equal(receiveKeyShare('Test device',packet),false)
  rows=[{...profile,id:'x',enabled:true}]
  assert.equal(receiveKeyShare('Test device',packet),false)
})

test('Only one manually entered key crosses a synthetic link with both approvals and no automatic activation',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const app=await serve({port:0,invoke(){throw Error('CLI unavailable in fixture')}})
    t.after(()=>app.close())
    const origin='http://127.0.0.1:'+app.address().port
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const errors=[],external=[],questions=[]
    const setup=async(synthetic)=>{
      const page=await browser.newPage({serviceWorkers:'block'})
      page.setDefaultTimeout(10000)
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*',r=>{
        if(new URL(r.request().url()).origin===origin)return r.continue()
        external.push(r.request().url())
        return r.abort()
      })
      await page.goto(origin)
      await page.waitForFunction(()=>!!document.querySelector('#models')?.onclick)
      await page.click('#models')
      await page.click('#add')
      await page.selectOption('#provider','openai')
      await page.fill('#nickname','Demo')
      await page.fill('#modelName','demo-model')
      await page.fill('#secret',synthetic)
      await page.uncheck('#enabled')
      await page.click('#account .primary')
      await page.click('#settings [data-close]')
      await page.evaluate(async()=>{
        const {mountKeyShare}=await import('./key-share.js')
        const fixture=document.createElement('dialog')
        fixture.id='linkFixture'
        document.body.append(fixture)
        window.sent=[]
        mountKeyShare(fixture,()=>[{id:'abc',label:'Test peer',send:async body=>window.sent.push(body)}])
        fixture.showModal()
      })
      return page
    }
    const source=await setup(packet.key),destination=await setup('existing-test-string')
    const confirm=(page,allow)=>page.once('dialog',d=>{
      questions.push(d.message())
      return allow?d.accept():d.dismiss()
    })
    await source.getByLabel('API key profile').selectOption({index:1})
    await source.getByLabel('Receiving device').selectOption('abc')
    confirm(source,false)
    await source.getByText('Review key transfer').click()
    assert.equal(await source.evaluate(()=>window.sent.length),0)
    confirm(source,true)
    await source.getByText('Review key transfer').click()
    const [copy]=await source.evaluate(()=>window.sent)
    assert.equal(copy.key,packet.key)
    const receive=()=>destination.evaluate(async p=>(await import('./key-share.js')).receiveKeyShare('Test sender',p),copy)
    confirm(destination,false)
    assert.equal(await receive(),false)
    confirm(destination,true)
    assert.equal(await receive(),true)
    assert.equal(await receive(),false)
    assert.equal(questions.length,4)
    assert.ok(questions[2].includes('REPLACE'))
    assert.ok(questions.every(q=>q.includes(profile.model)&&q.includes(profile.baseUrl)&&!q.includes(packet.key)))
    assert.equal(await destination.locator('#linkFixture select').first().locator('option').count(),1)
    await destination.evaluate(()=>document.querySelector('#linkFixture').close())
    await destination.click('#models')
    await destination.locator('#accounts strong').filter({hasText:'Demo'}).click()
    assert.equal(await destination.isChecked('#enabled'),false)
    assert.equal(await destination.inputValue('#secret'),'')
    await destination.click('#account .primary')
    assert.match(await destination.innerText('#accounts'),/key in memory/)
    const serialized=await destination.evaluate(async()=>{
      const {storage,transact}=await import('./store.js')
      const saved=await transact(await storage(),store=>store.get('accounts'),'readonly')
      return JSON.stringify({saved,local:localStorage,session:sessionStorage,html:document.body.innerHTML})
    })
    assert.ok(!serialized.includes(packet.key)&&!serialized.includes('existing-test-string'))
    await destination.reload()
    await destination.waitForFunction(()=>!!document.querySelector('#models')?.onclick)
    await destination.click('#models')
    assert.doesNotMatch(await destination.innerText('#accounts'),/key in memory/)
    assert.deepEqual(errors,[])
    assert.deepEqual(external,[])
  })
