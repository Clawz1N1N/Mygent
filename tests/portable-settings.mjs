import assert from 'node:assert/strict'
import test from 'node:test'
import {chromium} from 'playwright-core'
import {reviewSettings} from '../apps/web/profiles.js'
import {pack,unpack} from '../apps/web/chat-cloud.js'
import {materialFor} from '../apps/web/cloud.js'

const settings={version:1,kind:'mygent-settings',dark:true,agents:[{name:'Reporter',prompt:'Only report facts'}]}
const password='fictional-demo-passphrase'
test('Settings reject duplicates, malformed types and oversized prompts and strip extra keys',()=>{
  assert.deepEqual(reviewSettings({...settings,credentials:'private'}),settings)
  assert.throws(()=>reviewSettings({...settings,dark:1}))
  assert.throws(()=>reviewSettings({...settings,agents:[...settings.agents,...settings.agents]}))
  assert.throws(()=>reviewSettings({...settings,agents:[{name:'Reporter',prompt:'x'.repeat(32769)}]}))
})
test('Opt-in settings backup and startup review stage prompts without enabling them',{skip:!process.env.MYGENT_TEST_URL,timeout:90000},async t=>{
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
  await page.goto(process.env.MYGENT_TEST_URL)
  await page.waitForFunction(()=>!!document.getElementById('composer').onsubmit)
  await page.evaluate(agents=>{
    localStorage.setItem('mygent.roles.v1',JSON.stringify({agents:[{...agents[0],id:'r',cloud:true},{name:'Local',prompt:'never share',id:'l'}],chats:{}}))
    if(document.documentElement.dataset.theme!=='dark')document.querySelector('#theme').click()
  },settings.agents)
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
  await page.click('#saveCloudSettings')
  await page.waitForFunction(()=>document.querySelector('#cloudChats output').textContent.includes('Settings backed up'))
  const key=await materialFor(password)
  assert.deepEqual(await unpack(files.get('settings.json'),key),settings)
  assert.doesNotMatch(writes.join(''),/report facts|never share/)
  await page.click('#saveCloudSettings')
  await page.waitForFunction(()=>document.querySelector('#cloudChats output').textContent.includes('already backed up'))
  assert.equal(writes.length,1)
  const changed={...settings,dark:false,agents:[{name:'Reporter',prompt:'new guidance'}]}
  files.set('settings.json',await pack(changed,key))
  await page.reload()
  await page.waitForFunction(()=>document.querySelector('.cloudProgress')?.textContent.includes('cloud changes'))
  await page.click('.cloudProgress')
  assert.equal(await page.isDisabled('#saveCloudSettings'),true)
  await page.click('#reviewCloudSettings')
  await page.waitForFunction(()=>document.querySelector('#cloudChats output').textContent.includes('Theme applied'))
  const roles=await page.evaluate(()=>JSON.parse(localStorage.getItem('mygent.roles.v1')))
  assert.equal(roles.agents[0].prompt,'Only report facts')
  assert.deepEqual(roles.waiting,changed.agents)
  assert.equal(await page.getAttribute('html','data-theme'),'light')
  assert.deepEqual(errors,[])
})

test('Agent backup review uses a byte budget instead of a profile count',()=>{
  const agents=Array.from({length:100},(_,i)=>({name:'Agent '+i,prompt:'Check claims'}))
  assert.equal(reviewSettings({...settings,agents}).agents.length,100)
  assert.throws(()=>reviewSettings({...settings,agents:agents.map(a=>({...a,prompt:'A'.repeat(32768)}))}))
})
