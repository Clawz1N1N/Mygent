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
   const open=async i=>{
     const {fingerprint:self,pins}=await api(i,'list')
     return api(i,'live-open',{self,fp:pins.peer})
   }
   await t.test('Live pull needs two opted-in pinned sessions and never replays after close',async sub=>{
     await assert.rejects(api(0,'live-open',{fp:ids[0].fingerprint,self:ids[0].fingerprint}),/409/)
     const a=await open(0)
     const poll=(i,key)=>api(i,'live-poll',key)
     const packet={v:1,type:'progress',text:'local fixture'}
     assert.deepEqual(await poll(0,a),{session:null,packets:[]})
     await assert.rejects(api(0,'live-send',{...a,packet}),/409/)
     const b=await open(1)
     const sendA={...a,session:(await poll(0,a)).session}
     const sendB={...b,session:(await poll(1,b)).session}
     assert.ok(sendA.session&&sendB.session)
     await assert.rejects(api(0,'live-send',{...sendA,packet:{v:1,type:'command'}}),/400/)
     await assert.rejects(api(0,'live-send',{...sendA,packet:{...packet,text:'ї'.repeat(16384)}}),/400/)
     await api(0,'live-send',{...sendA,packet})
     assert.deepEqual((await poll(1,b)).packets,[packet])
     assert.deepEqual((await poll(1,b)).packets,[])
     await api(0,'live-send',{...sendA,packet})
     await api(1,'live-send',{...sendB,packet})
     await api(1,'live-close',b)
     await assert.rejects(poll(1,b),/409/)
     const renewed=await open(1)
     assert.deepEqual((await poll(1,renewed)).packets,[])
     const after=await poll(0,a)
     assert.deepEqual(after.packets,[])
     assert.notEqual(after.session,sendA.session)
     await assert.rejects(api(0,'live-send',{...sendA,packet}),/409/)
     const sync={v:1,type:'sync',chunk:'x'.repeat(16384)}
     await api(0,'live-send',{...a,session:after.session,packet:sync})
     assert.deepEqual((await poll(1,renewed)).packets,[sync])
     for(let n=0;n<128;n++)await api(0,'live-send',{...a,session:after.session,packet})
     await assert.rejects(api(0,'live-send',{...a,session:after.session,packet}),/429/)
     await api(1,'live-close',renewed)
     assert.deepEqual(await poll(0,a),{session:null,packets:[]})
     const now=Date.now()
     sub.mock.method(Date,'now',()=>now+21000)
     await assert.rejects(poll(0,a),/409/)
   })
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
       await page.getByRole('button',{name:'Get updates'}).click()
       await page.locator('#history').getByText('Мій проєкт').waitFor()
       await page.waitForSelector('#directBadge',{state:'hidden'})
       await page.getByRole('button',{name:'Get updates'}).click()
       await page.locator('#hub output').filter({hasText:'No new chats'}).waitFor()
       assert.equal(await page.locator('#history .chatRow').count(),1)
       const other=await browser.newPage()
       other.setDefaultTimeout(12000)
       await other.goto('http://127.0.0.1:'+clients[1].webPort+'/')
       await other.waitForFunction(()=>!!document.querySelector('#devices').onclick)
       await other.click('#devices')
       const toggle=p=>p.getByLabel(/Enable live tasks and progress/)
       await toggle(page).check()
       await page.getByText(/Waiting for the other device/).waitFor()
       await other.getByLabel('Accept client prompts after confirmation').check()
       await toggle(other).check()
       await page.waitForFunction(()=>document.querySelector('#coordinator').options.length===2)
       await other.waitForFunction(()=>document.querySelector('#liveStatus').textContent.startsWith('Live ·'))
       await other.evaluate(async()=>{
         const live=await import('./live.js')
         live.beginTurn(live.liveAudience(),{id:'fixture'},'live progress fixture')
         live.finishTurn(true,'completed fixture')
       })
       await page.waitForFunction(()=>document.querySelector('#liveFeed').textContent.includes('completed fixture'))
       await toggle(other).uncheck()
       await page.waitForFunction(()=>document.querySelector('#coordinator').options.length===1)
       await toggle(page).uncheck()
     }finally{await browser.close()}
   }
   await api(1,'revoke')
   await assert.rejects(api(0,'pull'))
 }finally{clients.forEach(c=>c.close())}
})
