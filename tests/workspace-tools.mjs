import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resolvePath,parseLine} from '../apps/web/file-tools.js'
import {compact} from '../apps/web/prompt-context.js'
import {parallel} from '../apps/web/parallel.js'
import {chromium} from 'playwright-core'

test('Terminal paths, pipelines and invalid syntax',()=>{
  assert.equal(resolvePath('/demo','../ok'),'/ok')
  for(const invalid of ['../../../secret','C:\\Users','file:bad','a\0b'])assert.throws(()=>resolvePath('/demo',invalid))
  assert.deepEqual(parseLine('echo "a|b" | sort >> out'),{pipeline:[['echo','a|b'],['sort']],redirect:{file:'out',append:true}})
  for(const invalid of ['cd / && pwd','cat |','echo a > x > y','cat "test','rm file; next'])assert.throws(()=>parseLine(invalid))
})

test('Compaction keeps trusted prefix, keeps recent messages and marks old data as untrusted',()=>{
  const messages=[{role:'system',content:'system rule'}]
  for(let i=0;i<60;i++)messages.push({role:i%2?'assistant':'user',content:'decision '+i+' '+('old '.repeat(60))})
  messages.push({role:'user',content:'final request'})
  const count=compact(messages,[{maxInput:1100}])
  assert.ok(count>0&&count<60)
  assert.equal(messages[0].content,'system rule')
  assert.equal(messages[1].role,'user')
  assert.match(messages[1].content,/untrusted/)
  assert.match(messages.at(-2).content,/decision 59/)
  assert.equal(messages.at(-1).content,'final request')
  assert.throws(()=>compact(messages,[{maxInput:1}]),/budget/)
})

test('Parallel models overlap and only see requested peer messages, never local account labels',async()=>{
  const accounts=[1,2].map(id=>({id,provider:'custom',model:'model-'+id,label:'private-'+id}))
  let n=0,seen=0
  const trace=[]
  const result=await parallel({accounts,messages:[{role:'system',content:'test'},{role:'user',content:'goal'}],onExchange:v=>trace.push(v),
    invoke:async({accounts:[a],messages})=>{
      assert.doesNotMatch(JSON.stringify(messages),/private-/)
      n++;seen=Math.max(seen,n)
      await new Promise(r=>setTimeout(r,10));n--
      const question=messages.at(-1).content.includes('Direct message')
      const final=messages.at(-1).content.includes('Participant exchange')
      if(final)assert.match(messages.at(-1).content,/answer for A/)
      assert.doesNotMatch(JSON.stringify(messages),/independent response/)
      return {text:a.id===1?final?'done':'{"ask":2,"message":"verify?"}':question?'answer for A':'independent response'}
    }})
  assert.equal(seen,2)
  assert.equal(trace.length,4)
  assert.match(trace.find(x=>x.content==='verify?').to,/private-2/)
  assert.match(result.text,/done/)
  assert.doesNotMatch(result.text,/private-/)
})

test('Real OPFS editor, local commands, conflict check and confirmed agent write', {skip:!process.env.MYGENT_TEST_URL,timeout:50000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:390,height:844}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  page.setDefaultTimeout(9000)
  await page.goto(process.env.MYGENT_TEST_URL)
  await page.waitForFunction(()=>document.getElementById('openFiles').onclick!==null)
  await page.click('#attach')
  await page.click('#openFiles')
  await page.getByText('Private project files · /',{exact:true}).waitFor()
  await page.fill('#filePath','notes.txt')
  await page.fill('#fileText','bravo\nalpha')
  await page.click('#saveText')
  await page.getByText('notes.txt',{exact:true}).waitFor()
  const run=async(cmd,expect)=>{
    await page.fill('#terminalCommand',cmd)
    await page.press('#terminalCommand','Enter')
    await page.locator('#terminalLog').filter({hasText:expect}).waitFor()
  }
  await run('cat notes.txt | sort > ordered.txt','Saved /ordered.txt')
  await run('cat ordered.txt',/alpha\nbravo/)
  await run('echo more >> notes.txt','Saved /notes.txt · 16')
  await page.fill('#fileText','stale')
  await page.click('#saveText')
  await page.locator('#terminalLog').filter({hasText:'File changed'}).waitFor()
  await page.check('#agentFiles')
  await page.keyboard.press('Escape')
  await page.click('#expand')
  await page.click('#models')
  await page.click('#add')
  await page.selectOption('#provider','custom')
  await page.fill('#base','https://files.invalid/v1')
  await page.fill('#modelName','demo')
  await page.click('#account .primary')
  await page.click('#settings [data-close]')
  const requests=[]
  await page.route('https://files.invalid/**',r=>{
    if(r.request().method()!=='POST')return r.fulfill({json:{data:[]}})
    requests.push(r.request().postDataJSON())
    return r.fulfill({json:{choices:[{message:{content:JSON.stringify(requests.length===1?{tool:'write',path:'/output.txt',content:'written'}:{answer:'complete'})}}]}})
  })
  await page.selectOption('#mode','agent')
  await page.fill('#prompt','Write the file')
  await page.click('#send')
  await page.waitForSelector('#editReview[open]')
  assert.equal(await page.textContent('#afterText'),'written')
  await page.click('#applyEdit')
  await page.locator('.assistant .content').filter({hasText:'complete'}).waitFor()
  assert.equal(requests.length,2)
  assert.match(requests[1].messages.at(-1).content,/Saved/)
  await page.click('#attach')
  await page.click('#openFiles')
  await page.getByText('output.txt',{exact:true}).click()
  await page.waitForFunction(()=>document.querySelector('#fileText').value==='written')
  assert.deepEqual(errors,[])
})
