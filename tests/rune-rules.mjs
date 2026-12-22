import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const url=process.env.MYGENT_TEST_URL
test('Rune reads only requested directory instructions with browser file handles',
  {skip:!url,timeout:30000},async()=>{
    const code=(await readFile('apps/rune/src/profiles.rs','utf8')).match(/inline_js\s*=\s*r#"([\s\S]*?)"#/)[1]
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    try{
      const page=await browser.newPage()
      await page.goto(new URL('standard.json',url).href)
      const result=await page.evaluate(async code=>{
        const {pickRules}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
        const root=await navigator.storage.getDirectory()
        window.showDirectoryPicker=async options=>{
          if(options.mode!=='read') throw Error('Read-only expected')
          return root
        }
        async function write(folder,file,data){
          const handle=await folder.getFileHandle(file,{create:true})
          const stream=await handle.createWritable()
          await stream.write(data)
          await stream.close()
        }
        const src=await root.getDirectoryHandle('src',{create:true})
        const other=await root.getDirectoryHandle('other',{create:true})
        await write(root,'agents.md','root')
        await write(src,'OPENCODE.md','nested')
        await write(other,'OPENCODE.md','private')
        const picked=JSON.parse(await pickRules(JSON.stringify(['.github/copilot-instructions.md','AGENTS.md','src/OPENCODE.md','src/CLAUDE.md'])))
        await write(root,'CLAUDE.md','x'.repeat(32769))
        const tooLarge=await pickRules('["CLAUDE.md"]').then(()=>false,()=>true)
        return {picked,tooLarge}
      },code)
      assert.deepEqual(result,{picked:[['AGENTS.md','root'],['src/OPENCODE.md','nested']],tooLarge:true})
    }finally{await browser.close()}
  })


test('Composer scopes approved role and nested instruction files to one conversation',{skip:!url,timeout:65000},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1200,height:800},serviceWorkers:'block'})
  const errors=[],requests=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  page.setDefaultTimeout(11000)
  await page.route('https://profiles.invalid/**',r=>{
    if(r.request().method()!=='POST')return r.fulfill({json:{data:[]}})
    requests.push(r.request().postDataJSON().messages[0].content)
    return r.fulfill({json:{choices:[{message:{content:'Done '+requests.length}}]}})
  })
  await page.goto(url)
  await page.waitForFunction(()=>!!document.getElementById('composer').onsubmit)
  await page.click('#models')
  await page.click('[data-tab=api]')
  await page.click('#add')
  await page.selectOption('#provider','custom')
  await page.fill('#base','https://profiles.invalid/v1')
  await page.fill('#modelName','test')
  await page.click('#account .primary')
  await page.click('#settings [data-close]')
  const panel=async()=>{
    await page.click('#attach')
    await page.click('#profileMenu')
    await page.waitForSelector('#profileDialog[open]')
  }
  const send=async text=>{
    await page.selectOption('#mode','chat')
    await page.fill('#prompt',text)
    await page.click('#send')
    await page.locator('.assistant .content').filter({hasText:'Done '+(text==='@Docs first'?1:2)}).waitFor()
  }
  await panel()
  await page.click('#agentNew')
  await page.fill('#agentName','Docs')
  await page.fill('#agentPrompt','Preserve headings exactly.')
  await page.click('#agentSave')
  await panel()
  await page.fill('#ruleScope','src')
  await page.evaluate(()=>{
    const input=document.getElementById('rulesFolder'),data=new DataTransfer()
    for(const [path,text] of Object.entries({'agents.md':'root instruction','src/CODEX.md':'child instruction','src/AGENTS.override.md':'overriding rule','src/AGENTS.md':'overridden rule','other/OPENCODE.md':'private sibling','.env':'private account'})){
      const f=new File([text],path.split('/').pop())
      Object.defineProperty(f,'webkitRelativePath',{value:'workspace/'+path})
      data.items.add(f)
    }
    Object.defineProperty(input,'files',{value:data.files})
    input.dispatchEvent(new Event('change'))
  })
  await page.waitForSelector('#rulesApply')
  assert.equal(await page.locator('#profileDialog section textarea').count(),3)
  await page.click('#rulesApply')
  await send('@Docs first')
  assert.match(requests[0],/Preserve headings exactly\./)
  assert.match(requests[0],/root instruction.*overriding rule.*child instruction/s)
  assert.doesNotMatch(requests[0],/overridden rule|private sibling|private account/)
  await page.click('#fresh')
  await send('second')
  assert.doesNotMatch(requests[1],/Preserve headings|child instruction/)
  await page.setViewportSize({width:375,height:700})
  await panel()
  await page.selectOption('#agentProfile',{label:'Docs'})
  await page.click('#profileDialog summary')
  await page.fill('#agentPrompt','Use short headings.')
  await page.click('#agentSave')
  await panel()
  await page.click('#agentDelete')
  await panel()
  assert.equal(await page.locator('#agentProfile option').count(),1)
  assert.deepEqual(errors,[])
})
