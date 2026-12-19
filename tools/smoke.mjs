// Run from repository root. A fresh context never reads a real user profile.
import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {starters} from '../apps/web/catalog-data.js'
let server,browser
const photos=process.argv.includes('--screens')
const model=process.argv.includes('--model')
try{
  let url=process.env.MYGENT_SITE
  if(!url){
    server=spawn('./target/release/mygent'+(process.platform==='win32'?'.exe':''),['serve','0'])
    const [line]=await once(server.stdout,'data')
    url=line.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0]
  }
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  const context=await browser.newContext({viewport:{width:1440,height:940},locale:'en-US',colorScheme:'light'})
  const errors=[],external=[]
  const page=await context.newPage()
  const origin=new URL(url).origin
  context.on('request',r=>{
    if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==origin)external.push(new URL(r.url()).hostname)
  })
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,160))})
  const photo=async name=>{
    if(photos){
      await mkdir('media',{recursive:true})
      await page.screenshot({path:'media/'+name+'.png',animations:'disabled'})
    }
  }
  page.setDefaultTimeout(20000)
  // Distinguish a browser navigation stall from an offline installation error.
  // Log only static asset paths, never provider URLs, headers or query strings.
  const pending=new Set()
  const track=r=>{
    const asset=new URL(r.url())
    if(asset.origin===origin)pending.add(r)
  }
  const finish=r=>pending.delete(r)
  context.on('request',track)
  context.on('requestfinished',finish)
  context.on('requestfailed',finish)
  try{
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000})
    await page.waitForSelector('#offlineState[data-ready=true]',{timeout:120000})
  }catch(error){
    console.error('Pending shell requests',Array.from(pending,r=>new URL(r.url()).pathname))
    console.error('Shell state',await page.evaluate(()=>[document.readyState,document.querySelector('#offlineState')?.textContent]).catch(()=>'unavailable'))
    throw error
  }finally{
    context.off('request',track)
    context.off('requestfinished',finish)
    context.off('requestfailed',finish)
  }
  const version=(await readFile('apps/web/sw.js','utf8')).match(/version=prefix\+'([a-f0-9]+)'/)[1]
  const cached=await page.evaluate(async()=>Promise.all((await caches.keys()).map(async key=>[key,(await (await caches.open(key)).keys()).length])))
  console.log(url,cached)
  assert(cached.some(([k,n])=>k.endsWith(version)&&n>30),'Published shell differs from checkout')
  assert.deepEqual(external,[])
  if(photos){
    if(!url.startsWith('http://127.0.0.1:'))throw Error('Use a local test origin for sample screenshots')
    await page.route('**/bridge/**',r=>{
      const n=r.request().url().includes('agy-')?2:r.request().url().includes('studio')?1:0
      return r.fulfill({json:{result:{login:n===2?'antigravity':'chatgpt',ordinaryUsageAllowed:true,
        primary:{usedPercent:[34,63,27][n],windowDurationMins:300},secondary:{usedPercent:[52,16,44][n],windowDurationMins:10080}}}})
    })
    await page.evaluate(async()=>{
      const {storage,transact,uid}=await import('./store.js')
      const db=await storage()
      const projects=['Atlas','Reading notes','Studio'].map(name=>({id:uid(),name,kind:'project'}))
      // Fictional demo data for documentation only, confined to the disposable context.
      const sample=['Prepare the release checklist','Review interface translations','Plan the field study','Collect reading references','Outline the workshop','Draft a style guide','Test offline mode']
      const messages=sample.map((title,i)=>{
        const time=Date.now()-((6-i)*86400000+7200000)
        const input=[6100,8500,3900,14300,9100,17200,11200][i]
        const usage=[{accountId:'sample',model:'Example model',provider:'custom',input,output:Math.floor(input*.38),cached:Math.floor(input*.3),estimated:[],complete:true,elapsed:1560}]
        return {id:uid(),title,projectId:projects[Math.floor(i/2)]?.id||'',updated:time,messages:[{role:'user',content:title,time:time-1560},{role:'assistant',content:'Sample data for the documentation.',time,usage,elapsed:1560}]}
      })
      const accounts=['alex@example.com','studio@example.org','Research'].map((label,i)=>({
        label,provider:i===2?'antigravity':'codex',enabled:true,fallback:false,id:uid(),cliProfile:i===1?'studio':'',
        model:['gpt-5.4','gpt-5.3-codex','gemini-3-pro'][i],baseUrl:''
      }))
      await transact(db,s=>{for(const row of [...projects,...messages,{id:'accounts',accounts,selected:accounts[0].id}])s.put(row,row.id)})
      db.close()
    })
    await page.reload()
    await page.waitForSelector('.folderRow')
    await page.waitForFunction(()=>document.querySelector('[data-panel="plugins"] .panelCount')?.textContent!=='?')
    await page.locator('.providerChip').first().waitFor()
    await page.waitForFunction(()=>document.querySelector('#providerStrip').textContent.includes('66%'))
    await page.locator('.providerChip').first().hover()
    await photo('providers')
    await page.mouse.move(450,80)
  }
  await photo('home')
  await page.click('#models')
  await page.click('[data-tab=oauth]')
  await photo('oauth')
  await page.click('[data-tab=local]')
  if(!photos&&!model)await context.setOffline(true)
  await page.click('#openCatalog')
  await page.getByLabel('Search models').waitFor()
  assert.equal(await page.getByLabel('Maximum parameters').inputValue(),'9')
  if(photos){
    await page.locator('.cat-card').first().waitFor()
    await page.getByRole('button',{name:/Scan next/}).waitFor({timeout:35000})
  }
  await photo('catalog')
  if(model||photos)assert(external.every(host=>host==='huggingface.co'))
  external.length=0
  if(model){
    await page.getByRole('button',{name:'Offline examples'}).click()
    await page.getByLabel('Search models').fill(starters[1].id)
    await page.getByRole('button',{name:/Install ·/}).click()
    await page.getByRole('button',{name:'Use in chat'}).click({timeout:180000})
    await page.waitForFunction(()=>document.querySelector('#model').selectedOptions[0]?.textContent.includes('Smol'))
    console.log('Hugging Face', [...new Set(external)])
    external.length=0
  }
  await page.keyboard.press('Escape')
  if(photos&&!model){assert(external.every(host=>host==='huggingface.co'));external.length=0}
  await context.setOffline(true)
  await page.goto('about:blank')
  await page.goto(url)
  await page.waitForSelector('#offlineState[data-ready=true]')
  await page.waitForFunction(()=>document.querySelector('#composer').onsubmit !== null)
  await page.fill('#prompt',model?'What is 2 + 2? Answer with only the number.':'/help')
  await page.click('#send')
  await page.waitForSelector('article.assistant summary',{timeout:140000}).catch(async err=>{
    console.log((await page.locator('body').innerText()).slice(-480))
    throw err
  })
  const answer=await page.locator('article.assistant').first().innerText()
  console.log('Offline answer:',answer.slice(0,120))
  assert.ok(answer.length>5)
  if(model)assert.ok((await page.locator('article.assistant .turn-info').innerText()).includes('Smol'))
  if(photos)await page.evaluate(()=>document.getElementById('feed').scrollTop=0)
  await photo('chat')
  if(photos){
    await page.locator('article.assistant .content').first().evaluate(el=>{
      const range=document.createRange()
      range.setStart(el.firstChild,0)
      range.setEnd(el.firstChild,Math.min(el.firstChild.length,178))
      getSelection().removeAllRanges()
      getSelection().addRange(range)
    })
    await page.waitForSelector('#quoteActions:visible')
    await photo('quotes')
    await page.evaluate(()=>getSelection().removeAllRanges())
  }
  await page.click('#usageOpen')
  await page.waitForSelector('#usageDialog[open]')
  await photo('usage')
  await page.keyboard.press('Escape')
  await page.click('#theme')
  await page.setViewportSize({width:390,height:844})
  await page.waitForTimeout(350)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  if(photos)await page.evaluate(()=>document.getElementById('feed').scrollTop=0)
  await photo('mobile')
  await page.reload()
  await page.waitForSelector('#offlineState[data-ready=true]',{state:'attached'})
  await page.setViewportSize({width:1440,height:940})
  await page.click('#devices')
  await page.waitForSelector('.hub-section')
  if(photos){
    await page.click('#plugins')
    await page.waitForSelector('.module-registry')
    await photo('plugins')
  }
  assert.deepEqual(external,[])
  assert.deepEqual(errors,[])
  console.log('Offline load, chat, counters, narrow viewport, restart and hub passed')
}finally{await browser?.close();server?.kill()}
