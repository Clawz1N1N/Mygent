import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import test from 'node:test'
import {encrypt} from '../apps/web/backup.js'
const url=process.env.MYGENT_TEST_URL
test('Restore into an isolated chat and explicitly pass the archive only with /resume',{skip:!url},async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
 try {
   const p=await browser.newPage()
   p.setDefaultTimeout(5000)
   await p.goto(url)
   await p.waitForFunction(()=>document.querySelector('#models').onclick)
   p.on('dialog',d=>d.accept())
   const pass='archive-password'
   const content='archive-only-sentinel'
   const exported=await encrypt({version:1,chats:[{title:'Перенесений чат',updated:3,messages:[{role:'user',content}]}]},pass)
   await p.click('#backups')
   await p.getByLabel('Archive password').fill(pass)
   await p.getByLabel('Restore from file').setInputFiles({name:'mygent.json',buffer:Buffer.from(exported),mimeType:'application/json'})
   await p.getByText('Open archive',{exact:true}).click()
   await p.getByText('Перенесений чат',{exact:true}).first().click()
   await p.click('#models')
   await p.click('#add')
   await p.selectOption('#provider','custom')
   await p.fill('#modelName','fixture')
   await p.fill('#base','https://fixture.invalid/v1')
   await p.click('#account .primary')
   await p.click('#settings [data-close]')
   const requests=[]
   await p.route('https://fixture.invalid/**',r=>{
     requests.push(r.request().postData())
     return r.fulfill({json:{choices:[{message:{content:'reply'+requests.length}}]}})
   })
   for(const [i,text] of ['привіт','/resume підсумуй'].entries()){
     await p.fill('#prompt',text)
     await p.click('#send')
     await p.getByText('reply'+(i+1),{exact:true}).waitFor()
   }
   assert.equal(requests[0].includes(content),false)
   assert.equal(requests[1].includes(content),true)
 }finally{await browser.close()}
})
