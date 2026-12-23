import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import {extname} from 'node:path'

test('Rune host opens offline at a subpath, with a web fallback for missing or failed runtimes',
  {skip:!process.env.CHROMIUM_PATH,timeout:30000},async t=>{
    const files=['rune.html','rune.css','rune-entry.js','mark.svg']
    const worker=await readFile('tools/service-worker.js','utf8')
    const server=createServer(async(req,res)=>{
      const [,mode,name]=new URL(req.url,'http://localhost').pathname.split('/')
      const shell=mode==='missing'?files:[...files,'mygent_ui.js']
      res.setHeader('Content-Type',({'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml'})[extname(name)]||'text/plain')
      if(name==='sw.js')return res.end(worker.replace('/* SHELL */',JSON.stringify(shell)))
      if(!shell.includes(name))return res.writeHead(404).end()
      if(name==='mygent_ui.js')return res.end(mode==='failed'?
        'export default async function(){throw Error("invalid runtime")}':
        'export default async function(){document.body.append(document.createElement("canvas"))}')
      res.end(await readFile('apps/web/'+name))
    })
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>server.close())
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    for(const mode of ['missing','failed','ready']){
      const page=await browser.newPage()
      const base='http://127.0.0.1:'+server.address().port+'/'+mode+'/'
      for(const offline of [false,true]){
        await page.context().setOffline(offline)
        await page.goto(base+'rune.html?offline='+offline)
        if(mode==='ready'){
          await page.waitForSelector('canvas',{timeout:2500})
          assert.equal(await page.locator('#startup').count(),0)
        }else{
          await page.getByText(/Rune could not start/).waitFor({timeout:2500})
          assert.equal(await page.locator('a').evaluate(a=>a.href),base)
        }
        await page.evaluate(async()=>{await navigator.serviceWorker.ready})
      }
      await page.close()
    }
  })
