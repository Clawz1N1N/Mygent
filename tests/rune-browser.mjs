import assert from 'node:assert/strict'
import test from 'node:test'
import {chromium} from 'playwright-core'
import {readFile} from 'node:fs/promises'

test('Rune browser driver matches visible controls, refuses stale targets, and stops at login',
  {skip:!process.env.CHROMIUM_PATH,timeout:20000},async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    try{
      const page=await browser.newPage()
      await page.route('https://example.test/**',route=>route.fulfill({contentType:'text/html',
        body:'<label>Filter <input type=search value="private"></label><button>Search</button><span hidden>hidden message</span>'}))
      await page.goto('https://example.test/')
      await page.addScriptTag({content:await readFile('tools/browser-extension/page.js','utf8')})
      const driver=command=>page.evaluate(command=>mygentPage('https://example.test','n',command),command)
      const snapshot=()=>driver({action:'snapshot'})
      const first=await snapshot()
      assert.deepEqual(first.controls.map(c=>c.kind),['type','click'])
      assert.doesNotMatch(JSON.stringify(first),/private|hidden message/)
      assert.deepEqual(await driver({action:'type',target:first.controls[0].id,text:'hello'}),{})
      assert.equal(await page.locator('input').inputValue(),'hello')
      assert.match((await driver({action:'click',target:first.controls[1].id})).error,/changed/)
      const button=(await snapshot()).controls[1]
      await page.evaluate(()=>document.querySelector('button').textContent='Other')
      assert.match((await driver({action:'click',target:button.id})).error,/changed/)
      await page.evaluate(()=>document.querySelector('button').onclick=()=>document.title='clicked')
      const current=(await snapshot()).controls[1]
      assert.deepEqual(await driver({action:'click',target:current.id}),{})
      assert.equal(await page.title(),'clicked')
      await snapshot()
      await page.evaluate(()=>history.pushState({},'', '/new'))
      assert.match((await driver({action:'scroll',direction:'down'})).error,/fresh snapshot/)
      await snapshot()
      assert.deepEqual(await driver({action:'scroll',direction:'down'}),{})
      assert.match((await driver({action:'scroll',direction:'down'})).error,/fresh snapshot/)
      await page.evaluate(()=>document.querySelector('input').type='password')
      assert.match((await snapshot()).error,/manual mode/)
    }finally{await browser.close()}
  })
