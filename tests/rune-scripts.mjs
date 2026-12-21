import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const url=process.env.MYGENT_TEST_URL
test('Rune Web worker accepts the same isolated JS and Python tools as the native interpreter',
  {skip:!url,timeout:30000},async()=>{
    const code=(await readFile('apps/rune/src/scripts.rs','utf8')).match(/inline_js\s*=\s*r#"([\s\S]*?)"#/)[1]
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    try{
      const page=await browser.newPage()
      await page.goto(new URL('standard.json',url).href)
      await page.evaluate(async code=>{
        window.api=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
      },code)
      const run=(lang,source,text='',validate=false)=>page.evaluate(
        ([binary,text,validate])=>api.execute(binary,text,validate),
        [Buffer.from('Mygent.Script.1\n'+lang+'\n'+source).toString('base64'),text,validate])
      const input="ласка\n'\"👋"
      for(const [kind,src] of [['js',"module.exports=s=>s+'!'"],['py',"def transform(s):\n return s+'!'"]]){
        assert.ok(await run(kind,src,'',true))
        assert.equal(await run(kind,src,input),input+'!')
      }
      await assert.rejects(run('js','export default ()=>fetch("https://example.invalid")'))
      await assert.rejects(run('py','def main(x):\n return open("secrets").read()'))
    }finally{await browser.close()}
})
