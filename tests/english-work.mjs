import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {beginEnglish,englishHistory,finishEnglish,clearEnglish} from '../apps/web/english-work.js'

function translator(messages){
  const input=JSON.parse(messages[1].content).input
  const target=messages[0].content.match(/"target":"([^"]+)"/)[1]
  const source=/[а-яіє]/iu.test(input)?'uk':'en'
  const text=input.replace('Привіт','Hello').replace('Відповідь','Answer').replace('Правило','Rule')
    .replace('Опис','Description').replace('Final answer','Кінцева відповідь')
  return {text:JSON.stringify({source,target,text})}
}
test('Each role and live prompt is translated before work. Protocol tokens and code stay literal.',async()=>{
  const signal=new AbortController().signal
  const input='Привіт `код()` https://example.com'
  await beginEnglish(signal,input,translator)
  const history=[{role:'system',content:'Правило MYGENT_HANDOFF {"tool":"mcp"}'},{role:'assistant',content:'Відповідь'},{role:'user',content:input}]
  const work=await englishHistory(signal,history,translator)
  assert.ok(work[0].content.endsWith('Rule MYGENT_HANDOFF {"tool":"mcp"}'))
  assert.equal(work[1].content,'Answer')
  assert.equal(work[2].content,'Hello `код()` https://example.com')
  history[0].content='Опис'
  assert.ok((await englishHistory(signal,history,translator))[0].content.endsWith('Description'))
  const entries=[{item:{content:'Question'},final:false},{item:{content:'Final answer'},author:'Worker',final:true}]
  assert.equal(await finishEnglish(signal,'Question\nFinal answer',entries,'Lead',(messages,account)=>{
    assert.equal(account,'Worker')
    return translator(messages)
  }),'Question\nКінцева відповідь')
  assert.equal(entries[0].item.content,'Question')
  assert.equal(entries[1].item.content,'Кінцева відповідь')
  clearEnglish(signal)
  assert.equal(await englishHistory(signal,history,translator),history)
})

test('Broken translations never become ordinary inference requests',async()=>{
  const signal=new AbortController().signal
  for(const text of ['invalid','{"source":"uk","target":"en","text":"Привіт"}','{"source":"uk","target":"en","text":"Hello"}']){
    await assert.rejects(beginEnglish(signal,'Привіт `code`',()=>({text})),/English mode stopped/)
  }
})

test('A failed final translation preserves the complete original parallel transcript',async()=>{
  const signal=new AbortController().signal
  await beginEnglish(signal,'Привіт',translator)
  const entries=[1,2].map(author=>({author,final:true,item:{content:'Final answer'}}))
  await assert.rejects(finishEnglish(signal,'Final answer\nFinal answer',entries,null,
    (messages,author)=>author===1?translator(messages):{text:'invalid'}),/English mode stopped/)
  assert.deepEqual(entries.map(x=>x.item.content),['Final answer','Final answer'])
})

test('EN persists per chat, counts translations, sends English work requests and localizes final output',{skip:!process.env.MYGENT_TEST_URL,timeout:90000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage({serviceWorkers:'block'})
  const errors=[],work=[],translations=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('dialog',d=>d.accept())
  let broken=false
  await p.route('https://model.invalid/**',r=>{
    if(r.request().method()==='GET')return r.fulfill({json:{data:[{id:'test'}]}})
    const messages=r.request().postDataJSON().messages
    const isTranslation=messages[0].content.startsWith('Mygent translation only.')
    if(isTranslation)translations.push(messages)
    else work.push(messages)
    const content=isTranslation?(broken?'invalid':translator(messages).text):'Final answer\nMYGENT_NEXT Continue the review'
    return r.fulfill({json:{choices:[{message:{content}}],usage:{prompt_tokens:2,completion_tokens:1}}})
  })
  const ready=()=>p.waitForFunction(()=>!!document.getElementById('composer').onsubmit)
  await p.goto(process.env.MYGENT_TEST_URL)
  await ready()
  await p.click('#models')
  await p.click('[data-tab=api]')
  await p.click('#add')
  await p.selectOption('#provider','custom')
  await p.fill('#nickname','Test')
  await p.fill('#modelName','test')
  await p.fill('#base','https://model.invalid/v1')
  await p.click('#account .primary')
  await p.waitForSelector('#account',{state:'hidden'})
  await p.click('#settings [data-close]')
  const send=async text=>{
    await p.fill('#prompt',text)
    await p.click('#send')
    await p.waitForFunction(()=>!document.querySelector('#attach').disabled)
  }
  await p.click('#englishWork')
  await send('Привіт')
  assert.equal(work.length,1,await p.locator('#notice').textContent())
  assert.equal(work[0].at(-1).content,'Hello')
  assert.match(work[0][0].content,/Use English for all work/)
  assert.match(work[0][0].content,/You are Mygent/)
  assert.doesNotMatch(JSON.stringify(translations),/You are Mygent/)
  assert.doesNotMatch(JSON.stringify(translations),/MYGENT_NEXT|Continue the review/)
  assert.equal(await p.getAttribute('#prompt','placeholder'),'Continue the review')
  assert.match(await p.locator('#feed').innerText(),/Кінцева відповідь/)
  const usage=await p.evaluate(async()=>{
    const {storage,transact}=await import('./store.js')
    const rows=await transact(await storage(),s=>s.getAll(),'readonly')
    return rows.find(x=>x.englishWork).messages.at(-1).usage
  })
  assert.equal(usage.length,translations.length+1)
  await p.reload()
  await ready()
  await p.click('#history [title="Привіт"]')
  assert.equal(await p.getAttribute('#englishWork','aria-checked'),'true')
  broken=true
  await send('Опис')
  assert.equal(work.length,1)
  assert.match(await p.locator('#notice').textContent(),/English mode stopped/)
  await p.click('#fresh')
  assert.equal(await p.getAttribute('#englishWork','aria-checked'),'false')
  assert.deepEqual(errors,[])
})
