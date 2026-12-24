import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

test('Rune migration reads legacy IndexedDB without creating, changing or forwarding account and tool data',
  {skip:!process.env.MYGENT_TEST_URL},async t=>{
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage()
    await page.goto(new URL('standard.json',process.env.MYGENT_TEST_URL).href)
    const code=(await readFile('apps/rune/src/history_import.rs','utf8')).match(/inline_js\s*=\s*r#"([\s\S]*?)"#/)[1]
    const result=await page.evaluate(async code=>{
      const {oldChats}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
      const missing=await oldChats(4096).then(()=>false,()=>true)
      const empty=(await indexedDB.databases()).length===0
      const {storage,transact}=await import('./store.js')
      const db=await storage()
      await transact(db,store=>{
        store.put({kind:'project',id:'p',name:'Робота'},'p')
        store.put({id:'a',title:'One',projectId:'p',updated:42,provider:'private',instructions:'private',
          messages:[{role:'user',content:'hello',usage:['private']},{role:'assistant',content:'world',actions:'private'}]},'a')
        store.put({kind:'secret',value:'private'},'secret')
      })
      const before=await transact(db,s=>s.getAll(),'readonly')
      const read=JSON.parse(await oldChats(4096))
      const oversized=await oldChats(8).then(()=>false,()=>true)
      const after=await transact(db,s=>s.getAll(),'readonly')
      db.close()
      return {missing,empty,read,oversized,unchanged:JSON.stringify(before)===JSON.stringify(after)}
    },code)
    assert.deepEqual(result,{missing:true,empty:true,oversized:true,unchanged:true,
      read:{version:1,chats:[{title:'One',project:'Робота',updated:42,messages:[
        {role:'user',content:'hello'},{role:'assistant',content:'world'}]}]}})
  })
