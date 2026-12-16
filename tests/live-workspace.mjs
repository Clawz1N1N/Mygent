import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {plannerPrompt,plannerPromptFor} from '../apps/web/device-plan.js'

const url=process.env.MYGENT_TEST_URL
const shell=new URL(url||'http://127.0.0.1:19931/')
const endpoint='https://live-model.invalid/v1'
const first='Inspect the paired device and report its capabilities.'
const followup='Continue the previous report with one short summary.'
const answer='The paired device supports WebAssembly.'
const summary='The follow-up uses the same conversation.'

async function configure(page){
  await page.click('#models')
  await page.click('[data-tab=api]')
  await page.click('#add')
  await page.selectOption('#provider','custom')
  await page.fill('#base',endpoint)
  await page.fill('#modelName','live-fixture')
  await page.click('#account .primary')
  await page.click('#settings [data-close]')
  await page.selectOption('#mode','chat')
}

async function nameDevice(page,name){
  const input=page.getByLabel('Device name',{exact:true})
  await input.fill(name)
  await input.blur()
}

async function pair(a,b){
  const connection=p=>p.locator('#hub .hub-section').filter({has:p.getByRole('heading',{name:'Direct connection',exact:true})})
  const exchange=async(from,to,button)=>{
    const output=connection(from).getByLabel('Code for your other device')
    await connection(from).getByRole('button',{name:button}).click()
    await from.waitForFunction(el=>!!el.value,await output.elementHandle())
    await connection(to).getByLabel('Received code').fill(await output.inputValue())
  }
  await exchange(a,b,/Create invitation/)
  await exchange(b,a,/Answer invitation/)
  await connection(a).getByRole('button',{name:/Apply response/}).click()
  for(const p of [a,b])await connection(p).getByText('Compare both screen codes',{exact:true}).waitFor()
  const code=await connection(a).locator('strong').innerText()
  assert.match(code,/^[a-f0-9]{4}( [a-f0-9]{4}){5}$/)
  assert.equal(await connection(b).locator('strong').innerText(),code)
  for(const p of [a,b])await connection(p).getByText('Both verification codes match').click()
  for(const p of [a,b])await connection(p).getByText(/Connected · ML-KEM/).waitFor()
  const enable=p=>connection(p).getByLabel(/Enable live workspace/)
  await enable(a).check()
  assert.equal(await b.locator('#coordinator option').count(),1)
  await enable(b).check()
}

async function waitForCoordinator(page,name){
  await page.waitForFunction(value=>[...document.querySelector('#coordinator').options]
    .some(option=>option.value&&option.textContent.includes(value)),name)
}

async function completed(main,client,text){
  await main.locator('#feed .assistant .content').filter({hasText:text}).waitFor()
  await client.waitForFunction(value=>document.querySelector('#liveFeed').textContent.includes(value),text)
  for(const page of [main,client]){
    await page.waitForFunction(()=>/Completed/i.test(document.querySelector('#liveStatus').textContent))
    const status=await page.locator('#liveStatus').textContent()
    assert.match(status,page===main?/On this device/i:/On Studio/i)
  }
}

async function resumeView(main,client){
  for(const page of [main,client])await page.click('#devices')
  for(const page of [main,client])await page.getByLabel(/Enable live workspace/).uncheck()
  await client.getByLabel('Previous live conversation').waitFor()
  for(const page of [main,client])await page.getByLabel(/Enable live workspace/).check()
  await waitForCoordinator(client,'Studio')
  await client.getByLabel('Reconnected coordinator').selectOption({index:1})
  await client.getByRole('button',{name:'Resume live view'}).click()
  await client.waitForFunction(()=>document.querySelector('#liveFeed').textContent.includes('live view restored'))
  await client.waitForFunction(value=>document.querySelector('#liveFeed').textContent.split(value).length===3,answer)
  for(const page of [main,client])await page.click('#back')
}

async function sendReviewedBuild(main,client){
  const batch=Buffer.alloc(600000,213)
  const send=main.locator('.peer-files'),receive=client.locator('.peer-files')
  await send.getByLabel('File recipient').selectOption({index:1})
  await send.getByLabel('Choose files for transfer').setInputFiles([
    {name:'build.apk',mimeType:'application/octet-stream',buffer:batch},
    {name:'notes.md',mimeType:'text/plain',buffer:Buffer.from('project notes')},
    {name:'private.gguf',mimeType:'application/octet-stream',buffer:Buffer.from('local model')}
  ])
  await send.getByText(/2 selected .*1 private or generated paths skipped/).waitFor()
  await send.getByRole('button',{name:'Offer selected files'}).click()
  await receive.getByText(/offers 2 files/).waitFor()
  assert.doesNotMatch(await receive.innerText(),/private\.gguf/)
  assert.equal(await receive.getByRole('button',{name:'Download ZIP'}).count(),0)
  await receive.getByRole('button',{name:'Accept files into memory'}).click()
  await send.getByText(/verified 2 files/).waitFor()
  const [download]=await Promise.all([
    client.waitForEvent('download'),
    receive.getByRole('button',{name:'Download ZIP'}).click()
  ])
  const parts=[]
  for await(const part of await download.createReadStream())parts.push(part)
  const zip=Buffer.concat(parts)
  assert.ok(zip.includes(batch))
  assert.ok(zip.includes('project notes'))
  assert.ok(!zip.includes('private.gguf'))
  await receive.getByRole('button',{name:'Discard files'}).click()
}

async function syncReviewedCopy(main,client,approvals){
  await main.click('#devices')
  await client.click('#devices')
  await sendReviewedBuild(main,client)
  await main.keyboard.press("Escape")
  await main.click("#plugins")
  await main.getByLabel('Package file',{exact:true}).setInputFiles(fileURLToPath(new URL('../examples/upper.wasm',import.meta.url)))
  await main.getByRole('button',{name:'From file',exact:true}).click()
  await main.getByRole('button',{name:'Remove upper',exact:true}).waitFor()
  await main.keyboard.press("Escape")
  await main.click("#devices")
  // Seed the private weight store with a sentinel so exclusion is observable,
  // without downloading a model or asking an inference runtime to load it.
  const names=page=>page.evaluate(async()=>(await import('./engine.js')).localModels())
  assert.deepEqual(await names(main),[])
  await main.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('mygent-gguf')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      const tx=db.transaction('models','readwrite')
      tx.objectStore('models').put({id:'gguf:'+'1'.repeat(64),label:'Private weights',blob:new Blob(['private bytes'])})
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onabort=()=>reject(tx.error)
    }
  }))
  assert.equal((await names(main))[0].label,'Private weights')
  // Decline the first transfer, then accept a second with the same hash.
  const automatic=main.getByLabel(/Send changes to .*Notebook/)
  await automatic.click()
  await main.getByText(/declined the workspace/).waitFor()
  assert.equal(await automatic.isChecked(),false)
  assert.equal(approvals[1].some(msg=>msg.includes('Reload now?')),false)
  await main.getByRole('button',{name:/Sync with .*Notebook/}).click()
  await client.getByText(/Saved\. Reload to use imported chats/).waitFor()
  await main.getByText(/accepted the workspace/).waitFor()
  // Let delayed send callbacks run before checking the final status.
  await main.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)))
  assert.equal(await main.getByText(/accepted the workspace/).isVisible(),true)
  assert.ok(approvals[0].some(msg=>/Share chat history.*Notebook/.test(msg)))
  assert.ok(approvals[1].some(msg=>/Review changes from .*Studio/.test(msg)&&msg.includes('1 archived chats')&&msg.includes('Plugins to review · 1')))
  assert.ok(approvals[1].some(msg=>/Install upper \(wasm\).*SHA-256/s.test(msg)))
  assert.ok(approvals[1].some(msg=>msg.includes('Reload now?')))
  await client.reload()
  await client.waitForFunction(()=>!!document.querySelector('#composer').onsubmit)
  const chats=client.locator('#history .chatRow')
  assert.equal(await chats.count(),1)
  await chats.first().locator('button').first().click()
  await client.locator('#feed .assistant .content').filter({hasText:summary}).waitFor()
  await client.click('#devices')
  assert.equal(await client.getByLabel('Device name',{exact:true}).inputValue(),'Notebook')
  assert.deepEqual(await names(client),[])
  assert.equal(await client.locator('#coordinator option:not([value=""])').count(),0)
  assert.equal(await client.getByLabel(/Enable live workspace/).isChecked(),false)
  await client.keyboard.press('Escape')
  await client.click('#plugins')
  await client.getByRole('button',{name:'Remove upper',exact:true}).waitFor()
}

test('Verified WebRTC clients can continue a named coordinator chat after an approved device step',
  {skip:!url&&!process.env.CHROMIUM_PATH,timeout:75000},async t=>{
  assert.ok(['127.0.0.1','localhost'].includes(shell.hostname))
  const args=process.platform==='darwin'?['--allow-loopback-in-peer-connection','--disable-features=WebRtcHideLocalIpsWithMdns']:[]
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args})
  t.after(()=>browser.close())
  const [main,client]=await Promise.all([browser.newPage({serviceWorkers:'block'}),browser.newPage({serviceWorkers:'block'})])
  const plans=[],calls=[],unexpected=[],errors=[],approvals=[[],[]]
  for(const [i,page] of [main,client].entries()){
    page.setDefaultTimeout(15000)
    page.on('pageerror',error=>errors.push(error.message))
    page.on('dialog',async d=>{
      approvals[i].push(d.message())
      if(i===1&&d.message().startsWith('Review changes from ')&&approvals[i].filter(s=>s.startsWith('Review changes from ')).length===1)await d.dismiss()
      else if(d.type()==='confirm'&&!d.message().includes('Reload now?'))await d.accept()
      else await d.dismiss()
    })
    await page.route('**/*',route=>{
      const request=route.request(),target=new URL(request.url())
      if(target.origin===shell.origin&&request.method()==='GET'){
        if(url)return route.continue()
        const path=target.pathname==='/'?'/index.html':target.pathname
        if(/^\/[\w.-]+\.(js|css|html|wasm|svg|json|webmanifest)$/.test(path))
          return route.fulfill({path:fileURLToPath(new URL('../apps/web'+path,import.meta.url))})
      }
      if(page===main&&target.href===endpoint+'/models'&&request.method()==='GET')
        return route.fulfill({json:{data:[{id:'live-fixture'}]}})
      if(page!==main||target.href!==endpoint+'/chat/completions'||request.method()!=='POST'){
        unexpected.push([i,target.href])
        return route.abort()
      }
      const {messages,model}=request.postDataJSON()
      const planning=messages[0].content.startsWith(plannerPrompt)
      let content
      if(planning){
        const input=JSON.parse(messages.at(-1).content)
        assert.equal(messages[0].content,plannerPromptFor(input.devices))
        plans.push(input)
        content=JSON.stringify({steps:plans.length===1?[{device:1,tool:'device'}]:[]})
      }else{
        calls.push({messages,model})
        content=calls.length===1?answer:summary
      }
      return route.fulfill({json:{choices:[{message:{content}}]}})
    })
    await page.goto(shell.href)
    await page.waitForFunction(()=>!!document.querySelector('#composer').onsubmit)
    if(page===main)await configure(page)
    await page.click('#devices')
    await nameDevice(page,i?'Tablet':'Desktop')
  }
  await main.getByLabel(/Accept client prompts/).check()
  await main.getByLabel(/Use the primary model to choose/).check()
  await client.getByLabel(/Allow approved read-only steps/).check()
  await pair(main,client)
  await waitForCoordinator(client,'Desktop')
  await nameDevice(main,'Studio')
  await waitForCoordinator(client,'Studio')
  assert.doesNotMatch(await client.locator('#coordinator').textContent(),/Desktop/)
  await nameDevice(client,'Notebook')
  await main.waitForFunction(()=>document.querySelector('#liveStatus').textContent.includes('Notebook'))
  for(const p of [main,client]){
    await p.click('#back')
    // Record transient labels without delaying or modifying either application.
    await p.evaluate(()=>{
      window.locationsSeen=[]
      const observer=new MutationObserver(records=>{
        for(const record of records)for(const item of record.addedNodes)window.locationsSeen.push(item.textContent)
      })
      for(const id of ['execution','liveStatus'])observer.observe(document.getElementById(id),{childList:true})
    })
  }
  await main.fill('#prompt',first)
  await main.click('#send')
  const itinerary=main.locator('dialog.devicePlan')
  assert.match(await itinerary.innerText(),/Request device .*Notebook/i)
  await itinerary.getByText('Start steps').click()
  const approval=client.locator('dialog.stepReview')
  assert.match(await approval.innerText(),/Studio.*requests device/i)
  await approval.getByText('Allow once').click()
  await completed(main,client,answer)
  const labels=await main.evaluate(()=>window.locationsSeen.join('\n'))
  assert.match(labels,/On this device[\s\S]*On Notebook[\s\S]*On this device/i)
  assert.doesNotMatch(labels,/undefined|Tablet|Desktop/)
  assert.equal(plans.length,1)
  assert.deepEqual(plans[0].devices.map(({platform,...device})=>device),[{id:1,name:'Notebook',tools:['device']}])
  assert.equal(calls.length,1)
  assert.match(calls[0].messages.at(-1).content,/Notebook.*webAssembly/)
  await resumeView(main,client)
  assert.equal(calls.length,1)
  const coordinator=client.locator('#coordinator option').filter({hasText:'Studio'})
  await client.selectOption('#coordinator',await coordinator.getAttribute('value'))
  await client.fill('#prompt',followup)
  await client.click('#send')
  await completed(main,client,summary)
  assert.ok(approvals[0].some(message=>message.includes(followup)&&message.includes('Notebook')))
  assert.ok(approvals[1].some(message=>message.includes('Studio')&&/send this prompt/i.test(message)))
  assert.equal(plans.length,2)
  assert.equal(calls.length,2)
  assert.ok(calls.every(call=>call.model==='live-fixture'))
  assert.deepEqual(calls[1].messages.slice(1),[
    {role:'user',content:first},{role:'assistant',content:answer},{role:'user',content:followup}
  ])
  assert.equal(await client.locator('#feed .assistant').count(),0)
  await syncReviewedCopy(main,client,approvals)
  assert.deepEqual(unexpected,[])
  assert.deepEqual(errors,[])
})

test('A private project step returns only a selected and reviewed excerpt',
  {skip:!url},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage()
  const dialogs=[]
  p.on('dialog',async d=>{dialogs.push(d.message());await d.accept()})
  await p.goto(url)
  await p.waitForFunction(()=>!!document.querySelector('#composer').onsubmit)
  await p.click('#newProject')
  await p.fill('#projectName','Live files')
  await p.click('#projectForm .primary')
  await p.locator('#title').filter({hasText:'Live files'}).waitFor()
  await p.evaluate(async()=>{
    const {projectDisk,currentProjectId}=await import('./file-tools.js')
    const disk=await projectDisk(currentProjectId())
    await disk.write('readme.txt','reviewed excerpt')
    await disk.write('draft.txt','unshared draft')
    await disk.write('.env','private configuration')
    disk.db?.close()
  })
  await p.click('#devices')
  await p.getByLabel(/Allow approved read-only steps/).check()
  await p.getByRole('button',{name:'Choose private project files for remote reads'}).click()
  await p.getByLabel('readme.txt').check()
  assert.equal(await p.getByLabel('.env').count(),0)
  const step=async path=>{
    const result=p.evaluate(async query=>{
    const {attachLink}=await import('./live.js')
    const packets=[]
    const link=attachLink({name:'Test',send:async p=>packets.push(p)})
    try{
      await link.receive({v:1,type:'hello',name:'Manual',tools:[]})
      await link.receive({v:1,type:'step',tool:'projectRead',query,id:'4'.repeat(32)})
      return packets.find(p=>p.type==='result').output
    }finally{link.close()}
    },path)
    const approval=p.locator('dialog.stepReview')
    await approval.getByText('Allow once').click()
    if(path==='readme.txt'){
      await approval.getByText(/Share this excerpt/).waitFor()
      dialogs.push(await approval.innerText())
      await approval.getByText('Allow once').click()
    }
    return result
  }
  assert.equal(await step('readme.txt'),'reviewed excerpt')
  assert.ok(dialogs.some(s=>s.includes('Share this excerpt')&&s.includes('reviewed excerpt')))
  assert.equal(await step('draft.txt'),'Path not shared.')
  assert.equal(await step('../readme.txt'),'Path not shared.')
  assert.equal(await step('.env'),'Path not shared.')
  assert.ok(!dialogs.some(s=>s.includes('unshared draft')||s.includes('private configuration')))
})
