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
  const context=await browser.newContext({viewport:{width:1440,height:940},locale:'uk-UA',colorScheme:'light'})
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
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000})
  await page.waitForSelector('#offlineState[data-ready=true]',{timeout:120000})
  const version=(await readFile('apps/web/sw.js','utf8')).match(/version=prefix\+'([a-f0-9]+)'/)[1]
  const cached=await page.evaluate(async()=>Promise.all((await caches.keys()).map(async key=>[key,(await (await caches.open(key)).keys()).length])))
  console.log(url,cached)
  assert(cached.some(([k,n])=>k.endsWith(version)&&n>30),'Published shell differs from checkout')
  assert.deepEqual(external,[])
  await photo('home')
  await page.click('#openCatalog')
  await page.getByLabel('Пошук моделі').waitFor()
  assert.equal(await page.getByLabel('Межа параметрів').inputValue(),'9')
  await photo('catalog')
  if(model){
    await page.getByLabel('Пошук моделі').fill(starters[1].id)
    await page.getByRole('button',{name:/Встановити/}).click()
    await page.getByRole('button',{name:'Використати'}).click({timeout:180000})
    await page.waitForFunction(()=>document.querySelector('#model').selectedOptions[0]?.textContent.includes('Smol'))
    console.log('Hugging Face', [...new Set(external)])
    external.length=0
  }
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
  await photo('chat')
  await page.click('#usageOpen')
  await page.waitForSelector('#usageDialog[open]')
  await photo('usage')
  await page.keyboard.press('Escape')
  await page.click('#theme')
  await page.setViewportSize({width:390,height:844})
  await page.waitForTimeout(350)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await photo('mobile')
  await page.reload()
  await page.waitForSelector('#offlineState[data-ready=true]',{state:'attached'})
  await page.setViewportSize({width:1440,height:940})
  await page.click('#devices')
  await page.waitForSelector('.hub-section')
  assert.deepEqual(external,[])
  assert.deepEqual(errors,[])
  console.log('Offline load, chat, counters, narrow viewport, restart and hub passed')
}finally{await browser?.close();server?.kill()}
