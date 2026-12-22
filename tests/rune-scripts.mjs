import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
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
      for(const c of JSON.parse(await readFile('tests/rune-script-cases.json','utf8'))){
        if(c.url&&!process.env.MYGENT_LIVE_MARKET)continue
        const source=c.url?await (await fetch(c.url,{redirect:'error',signal:AbortSignal.timeout(10000)})).text():c.source
        if(c.url)assert.equal(createHash('sha256').update(source).digest('hex'),c.sha256)
        assert.ok(await run(c.lang,source,'',true))
        const args=JSON.stringify(c.params)
        assert.equal(await run(c.lang,source,args),c.out)
        await assert.rejects(run(c.lang,source,JSON.stringify(c.bad)))
        if(c.url){
          const runtime=await page.evaluate(async ([source,name])=>{
            const {inspect}=await import('./plugins.js')
            return (await inspect(new File([source],name))).runtime
          },[source,c.file])
          assert.equal(runtime,c.lang==='js'?'QuickJS':'MicroPython')
        }
      }
      await assert.rejects(run('js','export default ()=>fetch("https://example.invalid")'))
      await assert.rejects(run('py','def main(x):\n return open("secrets").read()'))
    }finally{await browser.close()}
})
