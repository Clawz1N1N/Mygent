import assert from 'node:assert/strict'
import test from 'node:test'
import {chromium} from 'playwright-core'
import {folder,pack,unpack,folderOptions} from '../apps/web/chat-cloud.js'
import {materialFor} from '../apps/web/cloud.js'
import {review} from '../apps/web/chat-backup.js'

const password='fictional-demo-passphrase',id='a'.repeat(32)
const sample={id,version:1,chat:{title:'Sensitive',updated:1,messages:[{role:'user',content:'sample'}]},project:'Demo',time:1,events:[{content:'A'.repeat(30000)}],files:[{path:'/test.txt',text:'a'}],phase:'complete'}
test('Encrypted GZIP chat backups bound the scope and reject modified files and paths',async()=>{
  const key=await materialFor(password)
  const raw=await pack(sample,key)
  assert.ok(raw.length<2000)
  assert.doesNotMatch(raw,/Sensitive|sample|Demo/)
  const doc=await unpack(raw,key)
  assert.deepEqual(doc,sample)
  assert.equal(review(doc,id).chat.restored,true)
  assert.throws(()=>review(doc,id+'b'))
  assert.throws(()=>review({...doc,files:[{path:'/../outside',text:'x'}]},id))
  await assert.rejects(unpack(raw,await materialFor('wrong-password')))
  assert.throws(()=>folderOptions({target:'custom',url:'https://test.invalid/private.json'}))
  assert.throws(()=>folderOptions({target:'s3',url:'https://test.invalid/'}))
  assert.throws(()=>folderOptions({target:'google',url:'',token:'demo\r\nSecret'}),/^Error: Invalid access token\.$/)
})
test('Drive, Graph and Dropbox folder creation and fixed nested uploads',async t=>{
  const raw=await pack(sample,await materialFor(password))
  for(const target of ['google','onedrive','dropbox']){
    const responses=target==='google'?[Response.json({files:[]}),Response.json({id:'folder'}),Response.json({files:[]}),new Response('',{headers:{location:'https://www.googleapis.com/upload/drive/v3/files?token=opaque'}}),Response.json({id:'item'})]:
      target==='onedrive'?[new Response('',{status:404}),Response.json({}),new Response('')]:[new Response('',{status:409}),Response.json({}),Response.json({entries:[]}),new Response('')]
    const mock=t.mock.method(globalThis,'fetch',async url=>/storageQuota|select=quota|get_space_usage/.test(url)?Response.json({}):responses.shift())
    const dir=await folder({target,url:'',token:'credential',password})
    await dir.request(id,raw)
    const calls=mock.mock.calls.map(c=>c.arguments)
    mock.mock.restore()
    assert.equal(calls.at(-1)[1].body,raw)
    assert.match(JSON.stringify(calls),/Mygent/)
    if(target==='google')assert.deepEqual(JSON.parse(calls.at(-2)[1].body).parents,['folder'])
    else if(target==='onedrive')assert.ok(calls.at(-1)[0].includes('/Mygent/chat-'))
    else assert.ok(calls.at(-1)[1].headers['Dropbox-API-Arg'].includes('/Mygent/chat-'))
    assert.ok(calls.every(([,opts])=>opts.redirect==='error'&&opts.credentials==='omit'))
  }
})
test('Real chat toggle saves progress, checks at startup and restores a separate reviewed chat from WebDAV', {skip:!process.env.MYGENT_TEST_URL,timeout:70000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  const errors=[],requests=[],writes=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  page.setDefaultTimeout(12000)
  let exists=false
  const root='https://storage.invalid/base/Mygent/'
  const files=new Map()
  const headers=()=>({etag:'"'+writes.length+'"','access-control-expose-headers':'ETag'})
  await page.route(root+'**',async route=>{
    const req=route.request(),method=req.method(),name=req.url().slice(root.length)
    requests.push(method)
    if(method==='MKCOL'){exists=true;return route.fulfill({body:''})}
    if(method==='PROPFIND')return route.fulfill({status:exists?207:404,body:'<multistatus xmlns="DAV:">'+[...files.keys()].map(k=>'<response><href>/base/Mygent/'+k+'</href></response>').join('')+'</multistatus>'})
    if(method==='PUT'){
      assert.equal(req.headers()[files.has(name)?'if-match':'if-none-match'],files.has(name)?'"'+writes.length+'"':'*')
      files.set(name,req.postData())
      writes.push(req.postData())
      return route.fulfill({headers:headers(),body:''})
    }
    if(method==='GET')return route.fulfill({headers:headers(),body:files.get(name)})
    return route.abort()
  })
  await page.route('https://model.invalid/**',r=>r.fulfill({json:{choices:[{message:{content:'A private answer'}}]}}))
  await page.goto(process.env.MYGENT_TEST_URL)
  await page.waitForFunction(()=>!!document.getElementById('composer').onsubmit)
  await page.click('#models')
  await page.click('[data-tab=api]')
  await page.click('#add')
  await page.selectOption('#provider','custom')
  await page.fill('#nickname','Model')
  await page.fill('#modelName','model')
  await page.fill('#base','https://model.invalid/v1')
  await page.click('#account .primary')
  await page.waitForSelector('#account',{state:'hidden'})
  await page.click('#settings [data-close]')
  await page.click('#backups')
  const box=page.locator('[data-hub=backups]')
  await page.locator('#cloudChats summary').click()
  await box.getByRole('combobox',{name:'Service',exact:true}).selectOption('webdav')
  await box.getByLabel('File URL or ID').fill('https://storage.invalid/base/')
  await box.getByLabel('Archive password').fill(password)
  await box.getByLabel(/Remember access/).check()
  await box.getByText('Connect folder',{exact:true}).click()
  await page.waitForFunction(()=>document.querySelector('#cloudChats output').textContent.includes('no changes'))
  assert.deepEqual(requests,['PROPFIND','MKCOL','PROPFIND'])
  await page.click('#back')
  await page.click('#chatCheckpoint')
  await page.fill('#prompt','Secret user text')
  await page.click('#send')
  await page.waitForFunction(()=>document.querySelector('.cloudProgress').textContent.endsWith('complete'))
  assert.equal(writes.length,2)
  assert.equal(files.size,1)
  assert.doesNotMatch(writes.join(''),/Secret|private|fictional/)
  const key=await materialFor(password)
  const final=await unpack(writes.at(-1),key)
  assert.equal(final.phase,'complete')
  assert.equal(final.chat.messages.at(-1).content,'A private answer')
  assert.ok(final.events.some(e=>e.type==='prompt'&&e.content.some(x=>x.role==='system')))
  assert.equal((await unpack(writes[0],key)).phase,'running')
  await page.reload()
  await page.waitForFunction(()=>document.querySelector('.cloudProgress')?.textContent.includes('no changes'))
  await page.getByText('Secret user text',{exact:true}).first().click()
  await page.waitForSelector('#chatCheckpoint[aria-checked=true]')
  await page.fill('#prompt','Second request')
  await page.click('#send')
  await page.waitForFunction(()=>document.querySelector('.cloudProgress').textContent.endsWith('complete'))
  const continued=await unpack(writes.at(-1),key)
  assert.equal(continued.id,final.id)
  assert.deepEqual(continued.events.slice(0,final.events.length),final.events)
  assert.equal(continued.events.filter(e=>e.type==='prompt').length,2)
  assert.equal(continued.chat.messages.at(-2).content,'Second request')
  assert.equal(files.size,1)
  assert.equal(writes.length,4)
  // The remote file changes after the startup scan. A stale writer must stop.
  let conflicts=0
  await page.route(root+'chat-'+continued.id+'.json',async route=>{
    if(route.request().method()!=='PUT')return route.fallback()
    assert.equal(route.request().headers()['if-match'],'"4"')
    conflicts++
    return route.fulfill({status:412,body:''})
  })
  await page.fill('#prompt','Must not overwrite')
  await page.click('#send')
  await page.waitForFunction(()=>document.querySelector('.cloudProgress').textContent.includes('Cloud changed'))
  assert.equal(conflicts,1)
  assert.equal(writes.length,4)
  await page.click('#chatCheckpoint')
  files.set('chat-'+id+'.json',await pack(sample,key))
  await page.reload()
  await page.waitForFunction(()=>document.querySelector('.cloudProgress')?.textContent.includes('cloud changes'))
  await page.click('.cloudProgress')
  await page.getByRole('button',{name:'Review aaaaaaaa'}).click()
  await page.waitForFunction(()=>document.querySelector('#cloudChats output').textContent.includes('Restored'))
  const result=await page.evaluate(async()=>{
    const {storage,transact}=await import('./store.js'),db=await storage()
    const incoming=(await transact(db,s=>s.getAll(),'readonly')).find(v=>v.restored)
    const {projectDisk}=await import('./file-tools.js')
    return [incoming.title,await(await projectDisk(incoming.projectId)).read('/test.txt')]
  })
  assert.deepEqual(result,['Sensitive','a'])
  assert.deepEqual(errors,[])
})

test('Capacity is provider-specific. Unknown is distinct from exhausted.',async t=>{
  const {spaceLeft,checkSpace}=await import('../apps/web/chat-cloud.js')
  const {retryDelay}=await import('../apps/web/cloud.js')
  assert.equal(spaceLeft('google',{storageQuota:{usage:'3',limit:'17'}}),14)
  assert.equal(spaceLeft('google',{storageQuota:{usage:'3'}}),null)
  assert.equal(spaceLeft('onedrive',{quota:{remaining:0}}),0)
  assert.equal(spaceLeft('dropbox',{used:5,allocation:{'.tag':'team',used:85,allocated:100}}),15)
  assert.equal(spaceLeft('dropbox',{used:22,allocation:{'.tag':'individual',allocated:100}}),78)
  assert.equal(spaceLeft('webdav','-1'),null)
  assert.throws(()=>checkSpace(1,2),{status:507})
  checkSpace(null,123)
  assert.equal(retryDelay('15'),15000)
  assert.equal(retryDelay('Wed, 21 Oct 2015 07:28:00 GMT',Date.parse('Wed, 21 Oct 2015 07:27:00 GMT')),60000)
  for(const target of ['google','onedrive','dropbox']){
    const raw=await pack(sample,await materialFor(password))
    const mock=t.mock.method(globalThis,'fetch',async url=>{
      if(/storageQuota|select=quota|get_space_usage/.test(url))
        return Response.json({storageQuota:{usage:'5',limit:'6'},quota:{remaining:1},used:3,allocation:{allocated:4}})
      return Response.json({files:[{name:'Mygent',id:'folder'}],entries:[],value:[]})
    })
    const dir=await folder({target,url:'',token:'example',password})
    await assert.rejects(dir.request(id,raw),{status:507})
    await assert.rejects(dir.request(id,raw),{status:507})
    assert.equal(mock.mock.calls.filter(c=>/storageQuota|select=quota|get_space_usage/.test(c.arguments[0])).length,1)
    assert.ok(!mock.mock.calls.some(c=>c.arguments[1].method==='PUT'||c.arguments[0].includes('upload')))
    mock.mock.restore()
  }
})

test('Drive rechecks the version before replacing an encrypted object',async t=>{
  const raw=await pack(sample,await materialFor(password))
  const responses=[
    Response.json({files:[{id:'folder'}]}),
    Response.json({files:[{id:'file',version:'1',name:'chat-'+id+'.json'}]}),
    Response.json({storageQuota:{limit:'100000',usage:'1'}}),
    Response.json({version:'2'})
  ]
  const mock=t.mock.method(globalThis,'fetch',async()=>responses.shift())
  const dir=await folder({target:'google',url:'',token:'example',password})
  await assert.rejects(dir.request(id,raw),{status:412})
  assert.equal(mock.mock.calls.length,4)
  assert.ok(mock.mock.calls.every(c=>c.arguments[1].method==='GET'))
})
