import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {splitSuggestion,proseStream,nextRule} from '../apps/web/suggestions.js'

test('suggestions only come from ordinary final prose',()=>{
  const hint='Поясни зміни у форматі таблиці'
  assert.deepEqual(splitSuggestion('Done.\r\nMYGENT_NEXT '+hint+'\r\n'),['Done.',hint])
  for(const text of ['MYGENT_NEXT hint','MYGENT_TOOL {}\nMYGENT_NEXT next','\x60\x60\x60\nMYGENT_NEXT example','~~~\nMYGENT_NEXT example']){
    assert.deepEqual(splitSuggestion(text),[text])
  }
  for(const invalid of ['/run example','@role go','the\u202eend','MYGENT_HANDOFF {}','a'.repeat(181)]){
    assert.deepEqual(splitSuggestion('Done.\nMYGENT_NEXT '+invalid),['Done.'])
  }
  let preview=''
  const stream=proseStream(chunk=>preview+=chunk)
  for(const c of 'First\nMaybe\nMYGENT_NEXT '+hint)stream(c)
  assert.equal(preview,'First\nMaybe')
})

test('Tab and touch accept a chat-specific draft without submitting',{skip:!process.env.MYGENT_TEST_URL,timeout:90000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage({serviceWorkers:'block'})
  const errors=[],work=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('dialog',d=>d.accept())
  const hint='Review the changes and suggest a follow-up test.'
  await p.route('https://model.invalid/**',r=>{
    if(r.request().method()==='GET')return r.fulfill({json:{data:[{id:'test'}]}})
    work.push(r.request().postDataJSON().messages)
    return r.fulfill({json:{choices:[{message:{content:'Done.\nMYGENT_NEXT '+hint}}],usage:{prompt_tokens:2,completion_tokens:1}}})
  })
  await p.goto(process.env.MYGENT_TEST_URL)
  await p.waitForFunction(()=>!!document.getElementById('composer').onsubmit)
  await p.click('#models')
  await p.click('[data-tab=api]')
  await p.click('#add')
  await p.selectOption('#provider','custom')
  await p.fill('#nickname','Test')
  await p.fill('#modelName','test')
  await p.fill('#base','https://model.invalid/v1')
  await p.click('#account .primary')
  await p.waitForSelector('#account',{state:'hidden'})
  await p.click('#settings [data-close]')
  const field=p.locator('#prompt'),button=p.locator('#acceptSuggestion')
  async function send(text){
    await field.fill(text)
    await p.click('#send')
    await p.waitForFunction(()=>!document.querySelector('#attach').disabled)
    assert.equal(await field.getAttribute('placeholder'),hint,await p.locator('#notice').textContent())
    assert.equal(await field.inputValue(),'')
    assert.doesNotMatch(await p.locator('#feed').innerText(),/MYGENT_NEXT|Review the changes/)
  }
  await send('Check this')
  assert.ok(work[0][0].content.includes(nextRule))
  await p.click('#fresh')
  assert.equal(await button.isVisible(),false)
  await p.click('#history [title="Check this"]')
  await field.fill('mine')
  assert.equal(await button.isVisible(),false)
  await field.fill('')
  await field.press('Shift+Tab')
  assert.equal(await field.inputValue(),'')
  await field.press('Tab')
  assert.equal(await field.inputValue(),hint)
  assert.equal(await button.isVisible(),false)
  assert.equal(work.length,1)
  await send('Ask again')
  assert.doesNotMatch(JSON.stringify(work[1].slice(1)),/MYGENT_NEXT|Review the changes/)
  await p.setViewportSize({width:390,height:810})
  await button.click()
  assert.equal(await field.inputValue(),hint)
  assert.equal(work.length,2)
  await send('Final question')
  await field.press('Escape')
  assert.equal(await field.inputValue(),'')
  assert.equal(await button.isVisible(),false)
  assert.deepEqual(errors,[])
})
