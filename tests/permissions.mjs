import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {Disk,parseLine} from '../apps/web/file-tools.js'
import {reviewPath,reviewPipeline} from '../apps/web/permissions.js'

test('Chat permissions classify all command stages and resolve relative paths',()=>{
  const disk=new Disk(null)
  const ask=(mode,line)=>reviewPipeline(mode,disk,parseLine(line))
  assert.equal(ask('ask','pwd'),true)
  assert.equal(ask('unknown','pwd'),true)
  for(const mode of ['risky','full']){
    assert.equal(ask(mode,'cat "hello world.txt" | sort | head'),false)
    for(const line of ['echo ok | cat ".env"','rm report','mv a b','cat .ssh/id_rsa','cat a >> b','wc credentials.json','unknown'])assert.equal(ask(mode,line),true,line)
  }
  for(const line of ['mkdir demo','touch demo/a','cp a b','cat a | sort > sorted.txt']){
    assert.equal(ask('risky',line),true)
    assert.equal(ask('full',line),false)
  }
  disk.cwd='/.config'
  assert.equal(ask('full','cat account'),true)
  assert.equal(ask('full','echo hi > startup'),true)
  assert.equal(ask('full','cat ../notes.txt'),false)
  assert.equal(reviewPath('full','/package.json',true),true)
  assert.equal(reviewPath('full','/file.txt',true),false)
  assert.equal(reviewPath('risky','/file.txt',true),true)
  assert.equal(reviewPath('full','/private.key'),true)
})

test('Chat shield scopes automatic creation and still reviews existing files',{skip:!process.env.MYGENT_TEST_URL,timeout:45000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:390,height:844}})
  page.setDefaultTimeout(10000)
  page.on('dialog',d=>d.accept())
  await page.goto(process.env.MYGENT_TEST_URL)
  await page.waitForFunction(()=>!!document.querySelector('#composer').onsubmit)
  const shield=page.locator('#permissions')
  assert.equal(await shield.inputValue(),'ask')
  await shield.selectOption('full')
  await page.fill('#prompt','/help')
  await page.click('#send')
  await page.locator('.assistant .content').first().waitFor()
  await page.waitForFunction(()=>!document.querySelector('#permissions').disabled)
  await page.click('#expand')
  await page.click('#fresh')
  assert.equal(await shield.inputValue(),'ask')
  await page.click('#expand')
  await page.locator('#history .chatRow button').first().click()
  assert.equal(await shield.inputValue(),'full')
  await page.evaluate(async()=>{
    const {initFiles}=await import('./file-tools.js')
    const access=initFiles({project:()=>'',approval:()=>document.querySelector('#permissions').value})
    await access.enable()
    window.toolsForTest=access()
  })
  const write=content=>page.evaluate(value=>window.toolsForTest({tool:'write',path:'/test.txt',content:value}),content)
  assert.match(await write('first'),/Saved/)
  const edit=write('second')
  await page.waitForSelector('#editReview[open]')
  await page.keyboard.press('Escape')
  assert.equal(await edit,'Declined')
  assert.equal(await page.evaluate(()=>window.toolsForTest({tool:'terminal',command:'cat test.txt | head'})),'first')
})
