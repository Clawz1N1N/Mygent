import {initProfile,start} from '../tools/mesh-host.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,copyFile,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import net from 'node:net'
import {existsSync} from 'node:fs'
import {chromium} from 'playwright-core'
const gitOpenSSL='C:/Program Files/Git/usr/bin/openssl.exe'
if(process.platform==='win32'&&existsSync(gitOpenSSL))process.env.MYGENT_OPENSSL=gitOpenSSL
const free=()=>new Promise(resolve=>{
 const s=net.createServer().listen(0,'127.0.0.1',()=>{
   const port=s.address().port
   s.close(()=>resolve(port))
 })
})
test('Two separate mTLS profiles pin their peer, negotiate hybrid TLS and exchange only explicit snapshots',async t=>{
 const home=await mkdtemp(join(tmpdir(),'mygent-connection-'))
 t.after(()=>rm(home,{force:true,recursive:true}))
 const clients=[]
 try {
   const ids=[await initProfile(join(home,'A')),await initProfile(join(home,'B'))]
   const ports=[await free(),await free()]
   for(const i of [0,1]){
     const {dir}=ids[i],other=ids[1-i]
     await copyFile(join(other.dir,'identity.pem'),join(dir,'peer.pem'))
     const config={port:ports[i],bind:'127.0.0.1',webPort:0,peers:[{id:'peer',host:'127.0.0.1',fingerprint:other.fingerprint,port:ports[1-i]}]}
     await writeFile(join(dir,'config.json'),JSON.stringify(config))
     clients.push(await start(dir,true))
   }
   const api=async(i,action,data,override)=>{
     const origin='http://127.0.0.1:'+clients[i].webPort
     const result=await fetch(origin+'/local-mesh',{method:'POST',headers:{Origin:override||origin,'content-type':'application/json','x-mygent-client':'mesh-v1'},body:JSON.stringify({id:'peer',action,data})})
     if(!result.ok)throw Error('Request '+result.status)
     return result.json()
   }
   await assert.rejects(api(0,'list',null,'https://untrusted.invalid'),/403/)
   assert.deepEqual(await api(0,'probe'),{revision:null,count:0})
   const data={version:1,chats:[{title:'Мій проєкт',updated:7,messages:[{role:'user',content:'abc'}]}]}
   await api(1,'publish',{...data,key:'NEVER EXPORT'})
   assert.equal((await api(0,'probe')).count,1)
   assert.deepEqual(await api(0,'pull'),data)
   if(process.env.MYGENT_TEST_URL){
     const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
     try{
       const page=await browser.newPage()
       page.on('dialog',dialog=>dialog.accept())
       page.setDefaultTimeout(12000)
       await page.goto('http://127.0.0.1:'+clients[0].webPort+'/')
       await page.waitForSelector('#directBadge')
       await page.waitForFunction(()=>!!document.querySelector('#devices').onclick)
       await page.click('#devices')
       await page.getByRole('button',{name:'Отримати зміни'}).click()
       await page.locator('#history').getByText('Мій проєкт').waitFor()
       await page.waitForSelector('#directBadge',{state:'hidden'})
       await page.getByRole('button',{name:'Отримати зміни'}).click()
       await page.locator('#hub output').filter({hasText:'Нових чатів немає'}).waitFor()
       assert.equal(await page.locator('#history button').count(),1)
     }finally{await browser.close()}
   }
   await api(1,'revoke')
   await assert.rejects(api(0,'pull'))
 }finally{clients.forEach(c=>c.close())}
})
