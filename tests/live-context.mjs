import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'

for(const executable of [false,true])test('a running Agent sees a newly installed '+(executable?'executable tool':'skill')+', then loses it on revocation without reload',{skip:!process.env.MYGENT_TEST_URL,timeout:50000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage({serviceWorkers:'block'})
  const replies=[{tool:'files'},executable?{tool:'plugin',name:'dynamic-tool',query:'alpha'}:{tool:'stats'},{answer:'Completed after refresh'}]
  const marker=executable?/dynamic-tool/:/LiveSkillMarker/
  const pending=[],errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('dialog',d=>d.accept())
  p.setDefaultTimeout(10000)
  await p.route('https://model.invalid/**',async r=>{
    if(r.request().method()==='GET')return r.fulfill({json:{data:[{id:'test'}]}})
    const history=r.request().postDataJSON().messages
    pending.push({system:history[0].content,last:history.at(-1).content,
      send:()=>r.fulfill({json:{choices:[{message:{content:JSON.stringify(replies.shift())}}]}})})
  })
  async function request(n){
    for(let i=0;i<100&&!pending[n];i++)await new Promise(r=>setTimeout(r,60))
    assert.ok(pending[n],errors.join('\n')||'Missing model call '+n)
    return pending[n]
  }
  await p.goto(process.env.MYGENT_TEST_URL)
  await p.waitForFunction(()=>!!document.querySelector('#composer').onsubmit)
  await p.click('#models')
  await p.click('[data-tab=api]')
  await p.click('#add')
  await p.selectOption('#provider','custom')
  await p.fill('#nickname','Local test')
  await p.fill('#modelName','test')
  await p.fill('#base','https://model.invalid/v1')
  await p.click('#account .primary')
  await p.waitForSelector('#account',{state:'hidden'})
  await p.click('#settings [data-close]')
  await p.setInputFiles('#file',{name:'test.txt',mimeType:'text/plain',buffer:Buffer.from('test data')})
  await p.fill('#prompt','/agent Check the file')
  await p.click('#send')
  const first=await request(0)
  assert.doesNotMatch(first.system,marker)
  await p.click('#plugins')
  await p.getByLabel('Package file',{exact:true}).setInputFiles(executable?{
    name:'dynamic-tool.js',mimeType:'text/javascript',
    buffer:Buffer.from('export default text => "Worker result "+text.toUpperCase()')
  }:{
    name:'SKILL.md',mimeType:'text/markdown',
    buffer:Buffer.from('---\nname: live-example\ndescription: Live instruction test\n---\nLiveSkillMarker')
  })
  await p.getByRole('button',{name:'From file',exact:true}).click()
  if(executable)await p.getByRole('button',{name:'Install dynamic-tool',exact:true}).click()
  await p.click('#liveGrants > summary')
  await p.click('#liveGrants details summary')
  const grant=p.locator('#liveGrants input[type=checkbox]')
  await grant.check()
  await first.send()
  const second=await request(1)
  assert.match(second.system,marker)
  assert.match(second.system,/Return one JSON object/)
  if(executable)await second.send()
  else {
    await grant.uncheck()
    await second.send()
  }
  const third=await request(2)
  if(executable){
    assert.match(third.last,/Worker result ALPHA/)
    await grant.uncheck()
    // Return a stale action while its grant is already revoked. No execution.
    replies.unshift({tool:'plugin',name:'dynamic-tool',query:'beta'})
    await third.send()
    const fourth=await request(3)
    assert.doesNotMatch(fourth.system,marker)
    assert.doesNotMatch(fourth.last,/Worker result BETA/)
    assert.match(fourth.last,/unavailable|revoked/i)
    await fourth.send()
  }else{
    assert.doesNotMatch(third.system,marker)
    await third.send()
  }
  await p.click('#back')
  await p.getByText(/Completed after refresh/).first().waitFor()
  assert.deepEqual(errors,[])
})
