import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFile,mkdtemp,rm,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {profileStore} from '../apps/desktop/shell/profiles.mjs'
import {serve} from '../tools/subscriptions.mjs'
import {createCopilot} from '../tools/copilot/index.mjs'
import {scratchRoot} from '../tools/rune-subscriptions.mjs'

test('Windows host uses a private scratch path only when TEMP cannot work',async t=>{
 const home=await mkdtemp(join(tmpdir(),'mygent-temp-test-'))
 t.after(()=>rm(home,{recursive:true,force:true}))
 assert.equal(await scratchRoot(home,home),home)
 assert.deepEqual(await readdir(home),[])
 const fallback=await scratchRoot(join(home,'missing'),home)
 assert.equal(fallback,join(home,'.mygent','rune','scratch'))
 assert.deepEqual(await readdir(fallback),[])
})

test('Private host binds sign-in and chats to separate home directories for both providers',async t=>{
 const home=await mkdtemp(join(tmpdir(),'rune-profiles-'))
 const {profiles,agyProfiles,create}=await profileStore(home)
 const log=[]
 const actions=[]
 const plugins={
   ensure:async id=>{actions.push(id)},
   progress:()=>[{id:'codex',phase:'downloading',received:313,total:8192}],
   download:({action})=>{actions.push(action);return true}
 }
 const app=await serve({port:0,profiles,agyProfiles,rune:{token:'private-test',create,plugins},
    login:async({launch})=>{const proc=launch(process.execPath,['-p','process.env.CODEX_HOME'],{stdio:['ignore','pipe','ignore']});log.push(String((await once(proc.stdout,'data'))[0]).trim());return {login:'chatgpt'}},
    agy:async data=>{log.push(data.home);return {result:'OK'}}
 })
 t.after(async()=>{app.close();await rm(home,{recursive:true,force:true})})
 const origin='http://127.0.0.1:'+app.address().port
 const post=(op,token='private-test',data={})=>fetch(origin+'/bridge/'+op,{method:'POST',body:JSON.stringify(data),headers:{Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1','X-Mygent-Session':token}})
 assert.equal((await post('create-profile','wrong')).status,403)
 assert.equal((await post('create-profile','private-test',{home})).status,403)
 for(const prefix of ['','agy-']){
   const ids=[]
   for(let i=0;i<2;i++){
     const {profile}=await (await post(prefix+'create-profile')).json()
     ids.push(profile)
     assert.ok(profile)
     assert.equal((await post((prefix?'agy-login':'profile-login')+'/'+profile)).status,200)
     assert.equal(log.at(-1),(prefix?agyProfiles:profiles).get(profile))
     if(prefix){
       await post('agy-chat/'+profile,'private-test',[{role:'user',content:'check'}])
       assert.equal(log.at(-1),agyProfiles.get(profile))
     }
   }
   assert.notEqual(ids[0],ids[1])
   const listing=await (await post(prefix+'profiles')).json()
   assert.ok(ids.every(id=>listing.profiles.includes(id)))
 }
 assert.equal(new Set(log).size,4)
 assert.equal((await post('plugin-codex-install','wrong')).status,403)
 assert.equal((await post('plugin-codex-install','private-test',{url:'https://example.invalid'})).status,403)
 assert.equal((await post('plugin-unknown-install')).status,404)
 assert.equal((await (await post('plugin-agy-install')).json()).installed,true)
 assert.equal((await (await post('plugin-codex-progress')).json()).received,313)
 for(const action of ['pause','resume','cancel'])assert.equal((await (await post('plugin-codex-'+action)).json()).changed,true)
 assert.deepEqual(actions,['agy','pause','resume','cancel'])
 for(const id of ['claude','copilot']){
   actions.length=0
   assert.equal((await post('plugin-'+id+'-install','wrong')).status,403)
   assert.equal((await (await post('plugin-'+id+'-install')).json()).installed,true)
   assert.equal((await (await post('plugin-'+id+'-progress')).json()).phase,'idle')
   for(const action of ['pause','resume','cancel'])assert.equal((await (await post('plugin-'+id+'-'+action)).json()).changed,true)
   assert.deepEqual(actions,[id,'pause','resume','cancel'])
 }
})

test('Only the private Rune session opens verified Copilot login and receives metadata',async t=>{
 const opened=[],events=[]
 const ready=Promise.withResolvers(),release=Promise.withResolvers()
 let url='https://github.com/login/device?code=synthetic&source=test'
 const copilot=createCopilot(async()=>({
   start:async()=>{},stop:async()=>events.push('stop'),
   rpc:{accounts:{login:{
     begin:async()=>({flowId:'test',step:{kind:'open-url',url}}),
     cancel:async()=>events.push('cancel'),
     advance:async({flowId})=>{
       assert.equal(flowId,'test')
       ready.resolve()
       await release.promise
       return {kind:'completed',result:{status:'completed'}}
     }
   }},account:{getQuota:async()=>({})}},
   getAuthStatus:async()=>({authType:'user',isAuthenticated:true,login:'demo-user',secret:'excluded'})
 }))
 const host=await serve({port:0,copilot,rune:{token:'private-test',openGithub:async href=>opened.push(href)}})
 const local=await serve({port:0,copilot})
 t.after(()=>{release.resolve();host.close();local.close()})
 const post=(app=host,op='copilot-connect',body={},token='private-test')=>{
   const origin='http://127.0.0.1:'+app.address().port
   return fetch(origin+'/bridge/'+op,{method:'POST',body:JSON.stringify(body),headers:{
     Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1','X-Mygent-Session':token}})
 }
 assert.equal((await post(local)).status,404)
 assert.equal((await post(host,'copilot-connect',{},'wrong')).status,403)
 assert.equal((await post(host,'copilot-connect/other')).status,404)
 assert.equal((await post(host,'copilot-connect',{url})).status,400)
 assert.deepEqual(opened,[])
 const request=post()
 await Promise.race([ready.promise,request.then(()=>{throw Error('Login ended too early')})])
 assert.deepEqual(opened,[url])
 assert.equal((await post()).status,409)
 release.resolve()
 assert.deepEqual(await (await request).json(),{result:{login:'copilot',username:'demo-user',additional:[]}})
 assert.deepEqual(events,['stop'])
 for(url of ['http://github.com/login','https://github.com.invalid','https://demo@github.com/login','blob:https://github.com/uuid']){
   assert.ok((await (await post()).json()).error)
   assert.deepEqual(events.slice(-2),['cancel','stop'])
 }
 assert.equal(opened.length,1)
 url='https://github.com/login/device'
 const old=await (await post(local,'copilot-login')).json()
 assert.equal(old.authorize,url)
 assert.equal((await (await post(local,'copilot-finish',{ticket:old.ticket})).json()).result.login,'copilot')
 assert.equal(opened.length,1)
})

test('A disconnected Rune login cancels the outstanding SDK flow and stops the client',async()=>{
 const cancel=new AbortController(),events=[]
 const copilot=createCopilot(async()=>({
   start:async()=>{},stop:async()=>events.push('stop'),
   rpc:{accounts:{login:{
     begin:async()=>({flowId:'flow',step:{kind:'open-url',url:'https://github.com/login/device'}}),
     cancel:async({flowId})=>events.push(flowId),
     advance:()=>{cancel.abort();return new Promise(()=>{})}
   }}}
 }))
 const response=await copilot({action:'connect',signal:cancel.signal,openGithub:async()=>events.push('open')})
 assert.ok(response.error)
 assert.deepEqual(events,['open','flow','stop'])
})

test('Rune in Chromium sends API requests only to the approved base, without cookies or redirects', {timeout:30000},async t=>{
 let escaped=0
 const seen=[]
 const host=createServer(async(req,res)=>{
   if(req.url==='/'){res.writeHead(200,{'Set-Cookie':'local=private','Content-Type':'text/html'}).end('ready');return}
   if(req.url==='/escape'){escaped++;res.end();return}
   if(req.url==='/redirect/models'){res.writeHead(302,{location:'/escape'}).end();return}
   if(req.url==='/billing/chat/completions'||req.url==='/quota/chat/completions'){
     req.resume()
     res.writeHead(429,{'retry-after':'37','content-type':'application/json'})
     res.end(JSON.stringify({error:{code:req.url.startsWith('/billing')?'insufficient_credits':'rate_limit'}}))
     return
   }
   if(req.url==='/huge/models'){res.end('a'.repeat(4194305));return}
   let data=''
   for await(const chunk of req)data+=chunk
   seen.push([req.method,req.url,req.headers.authorization,req.headers.cookie,data])
   res.setHeader('Content-Type','application/json')
   res.end(JSON.stringify({data:[{id:'test'}],choices:[{message:{content:'перевірено'}}]}))
 })
 host.listen(0,'127.0.0.1')
 await once(host,'listening')
 t.after(()=>host.close())
 const url='http://127.0.0.1:'+host.address().port
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
 t.after(()=>browser.close())
 const page=await browser.newPage()
 await page.goto(url)
 const code=(await readFile('apps/rune/src/api.rs','utf8')).match(/inline_js\s*=\s*r#"([\s\S]*?)"#/)[1]
 const result=await page.evaluate(async({code,url})=>{
   const {providerRequest:send}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
   const models=JSON.parse(await send(url+'/v1','dummy',''))
   const chat=JSON.parse(await send(url+'/v1','dummy','{}'))
   const errors=await Promise.all(['http://example.invalid',url+'/redirect',url+'/huge'].map(v=>send(v,'dummy','').then(()=>false,()=>true)))
   const retries=await Promise.all(['billing','quota'].map(k=>send(url+'/'+k,'dummy','{}').catch(e=>e)))
   return [models.data[0].id,chat.choices[0].message.content,errors,retries]
 },{code,url})
 assert.deepEqual(result,['test','перевірено',[true,true,true],[402,'retry 37']])
 assert.deepEqual(seen,[['GET','/v1/models','Bearer dummy',undefined,''],['POST','/v1/chat/completions','Bearer dummy',undefined,'{}']])
 assert.equal(escaped,0)
 const format=await page.evaluate(async code=>{
   const {providerRequest:send}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
   const original=globalThis.fetch, sent=[]
   try{
     globalThis.fetch=async(url,init)=>{
       sent.push([url.href,init.headers['X-Response-Format']??null,init.redirect])
       return new Response('{}')
     }
     for(const base of ['https://api.cline.bot/api/v1','https://api.cline.bot.example/api/v1',
                         'https://opencode.ai/inference/go/openai/v1'])await send(base,'dummy','{}')
     await send('https://api.cline.bot/api/v1','dummy','')
     return sent
   }finally{globalThis.fetch=original}
 },code)
 assert.deepEqual(format,[
   ['https://api.cline.bot/api/v1/chat/completions','openai','error'],
   ['https://api.cline.bot.example/api/v1/chat/completions',null,'error'],
   ['https://opencode.ai/inference/go/openai/v1/chat/completions',null,'error'],
   ['https://api.cline.bot/api/v1/models',null,'error']
 ])
 const credentials=await page.evaluate(async code=>{
   const {providerRequest:send}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
   const original=globalThis.fetch,sent=[]
   try{
     globalThis.fetch=async(url,init)=>{
       const h=init.headers
       sent.push([url.href,h.Authorization??null,h['x-api-key']??null,h['x-goog-api-key']??null,h['anthropic-version']??null])
       return new Response('{}')
     }
     const google='https://generativelanguage.googleapis.com/v1beta', claude='https://api.anthropic.com/v1'
     await send(google,'one','')
     await send(google+'/openai','one','{}')
     await send(claude,'two','')
     await send(claude,'two','{}')
     await send('https://api.anthropic.com.example/v1','three','')
     return sent
   }finally{globalThis.fetch=original}
 },code)
 assert.deepEqual(credentials,[
   ['https://generativelanguage.googleapis.com/v1beta/models',null,null,'one',null],
   ['https://generativelanguage.googleapis.com/v1beta/openai/chat/completions','Bearer one',null,null,null],
   ['https://api.anthropic.com/v1/models',null,'two',null,'2023-06-01'],
   ['https://api.anthropic.com/v1/chat/completions','Bearer two',null,null,'2023-06-01'],
   ['https://api.anthropic.com.example/v1/models','Bearer three',null,null,null]
 ])
})
