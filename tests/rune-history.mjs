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
      const {oldChats,workspacePresent}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
      if(await workspacePresent())throw Error('Empty profile must not offer migration')
      const missing=await oldChats(4096).then(()=>false,()=>true)
      const empty=(await indexedDB.databases()).length===0
      const {storage,transact}=await import('./store.js')
      const db=await storage()
      if(!await workspacePresent())throw Error('Existing workspace not detected')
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

test('Rune Web can authenticate chat archives from the existing web backup writer',
  {skip:!process.env.MYGENT_TEST_URL},async t=>{
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage()
    await page.goto(new URL('standard.json',process.env.MYGENT_TEST_URL).href)
    const code=(await readFile('apps/rune/src/cloud_transport.rs','utf8')).match(/inline_js\s*=\s*r#"([\s\S]*?)"#/)[1]
    const result=await page.evaluate(async code=>{
      const {cloudCrypt}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
      const {encrypt,un64}=await import('./backup.js')
      const pass='local test fixture'
      const data=JSON.parse(await encrypt({version:1,chats:[{title:'Test',updated:0,messages:[
        {role:'user',content:'Привіт'},{role:'assistant',content:'Hello'}
      ]}]},pass))
      const envelope=new Uint8Array([77,71,66,49,...un64(data.salt),...un64(data.iv),...un64(data.ciphertext)])
      const raw=await cloudCrypt(pass,data.format,envelope,false)
      const refused=await cloudCrypt(pass,'mygent-checkpoint-v1',envelope,false).then(()=>false,()=>true)
      const {seal,materialFor}=await import('./cloud.js')
      const profile=JSON.parse(await seal(raw,await materialFor(pass)))
      const bundle=new Uint8Array([77,71,66,49,...un64(profile.salt),...un64(profile.iv),...un64(profile.ciphertext)])
      const restored=await cloudCrypt(pass,profile.format,bundle,false)
      return [new TextDecoder().decode(restored)===new TextDecoder().decode(raw),JSON.parse(new TextDecoder().decode(raw)).chats[0].messages[0].content,refused]
    },code)
    assert.deepEqual(result,[true,'Привіт',true])
  })
