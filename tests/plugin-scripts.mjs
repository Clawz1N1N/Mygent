import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {scanPackage,localSource} from '../apps/web/agent-packages.js'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'

test('Both interpreter assets match their runtime integrity pins and include licenses',async()=>{
  const web=new URL('../apps/web/',import.meta.url)
  const adapter=await readFile(new URL('plugin-script.js',web),'utf8')
  const licenses=await readFile(new URL('plugin-interpreters-license.txt',web),'utf8')
  for(const runtime of ['quickjs','micropython']){
    const binary=await readFile(new URL('plugin-'+runtime+'.wasm',web))
    const sha=createHash('sha256').update(binary).digest('hex')
    assert.ok(adapter.includes(sha)&&licenses.includes(runtime))
  }
})

test('Script packages expose only scoped tools and never import hooks or follow traversal',async()=>{
  const files=[
    ['.claude-plugin/plugin.json',JSON.stringify({name:'case',mygent:{abi:1,tools:[
      {id:'extract',path:'tools/run.py',sha256:'d'.repeat(64)},
      {id:'hidden',path:'../outside.js',sha256:'a'.repeat(64)}
    ]}})],
    ['tools/run.py','def transform(text): return text'],
    ['tools/other.js','never'],
    ['hooks/skip.js','never']
  ].map(([path,src])=>Object.defineProperty(new File([src],path.split('/').pop()),'webkitRelativePath',{value:'project/'+path}))
  const pack=localSource(files)
  for(const entry of pack.entries)if(!entry.path.endsWith('.json'))entry.read=()=>assert.fail('no reads during discovery')
  const scan=await scanPackage(pack)
  assert.deepEqual(scan.modules.map(v=>v.id),['ext.case.py.extract'])
  assert.deepEqual((await scanPackage(localSource(files.slice(1)))).modules.map(v=>v.path),['tools/run.py','tools/other.js'])
})

test('Mygent executes JavaScript and Python inside local disposable interpreters',{skip:!process.env.MYGENT_TEST_URL},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  await page.goto(process.env.MYGENT_TEST_URL)
  // The interpreter cold start may exceed the guest CPU deadline.
  let delayed=false
  await page.route('**/plugin-micropython.wasm',async route=>{
    delayed=true
    await new Promise(resolve=>setTimeout(resolve,2200))
    await route.continue()
  },{times:1})
  const info=await page.evaluate(async()=>{
    const {checkPackage,inspect,install,isolated,setEnabled}=await import('./plugins.js')
    const result={}
    const attempt=async fn=>{try{return await fn()}catch(e){return 'Rejected '+e.message}}
    const use=async(name,src,text)=>{
      const pkg=await inspect(new File([src],name))
      install(pkg)
      return isolated(pkg,text)
    }
    const text='Привіт! "\\\n😀'
    for(const [suffix,src] of [
      ['py','def transform(text):\n return text + " ✓"'],
      ['js','export function transform(text){ return text + " ✓" }']
    ]){
      const pkg=await inspect(new File([src],'convert'+suffix+'.'+suffix))
      result[suffix+'health']=await checkPackage(pkg)
      result[suffix+'before']=await attempt(()=>isolated(pkg,text))
      install(pkg)
      result[suffix]=await isolated(pkg,text)
      result[suffix+'sync']=await isolated(await inspect(new File([Uint8Array.from(atob(pkg.binary),b=>b.charCodeAt(0))],pkg.id+'.wasm')),text)
      setEnabled([pkg.id],false)
      result[suffix+'after']=await attempt(()=>isolated(pkg,text))
      result[suffix+'syntax']=await attempt(()=>inspect(new File(['* : )'],'bad.'+suffix)))
    }
    result.python=await use('split.py','import json\ndef run(text): return json.loads(text)["query"]','{"query":"OK"}')
    result.node=await use('hello.cjs','module.exports = x => x.toUpperCase()','ok')
    result.opencode=await use('foo.js','import {tool} from "@opencode-ai/plugin"\nexport default tool({ execute(args){return args.message} })','{"message":"OK"}')
    result.async=await use('async.mjs','export default async x => await Promise.resolve(x.toUpperCase())','ok')
    const spec='import { tool } from "@opencode-ai/plugin"\nexport default tool({args:{message:tool.schema.string().describe("Text"),mark:tool.schema.boolean().optional()},async execute(args){return String(args.message).toUpperCase()}})'
    result.schema=await use('args.js',spec,'{"message":"ok"}')
    result.wrongType=await attempt(()=>use('args.js',spec,'{"message":false}'))
    result.pending=await attempt(()=>use('pending.js','export function run(){return new Promise(()=>{})}',''))
    result.badInput=await attempt(()=>use('strict.py','def run(x): return x','x'.repeat(65537)))
    const {reviewScript}=await import('./agent-import.js')
    const panel=document.body.appendChild(document.createElement('section'))
    const sample='export default text => text + "?"'
    const tool=await inspect(new File([sample],'review.js'))
    let saved=0
    reviewScript(panel,tool,()=>saved++)
    result.preview=panel.querySelector('textarea').value===sample&&saved===0
    panel.querySelectorAll('button')[1].click()
    result.discarded=saved===0&&!panel.querySelector('[data-script-review]')
    reviewScript(panel,tool,()=>saved++)
    const previous=window.confirm
    window.confirm=()=>true
    panel.querySelector('button').click()
    window.confirm=previous
    result.approved=saved===1
    result.pythonFiles=await attempt(()=>use('fs.py','def transform(x): return open(x).read()','/etc/hosts'))
    result.pythonJs=await attempt(()=>use('js.py','import js\ndef transform(x): return str(js.document)',''))
    result.jsNetwork=await attempt(()=>use('net.js','function transform(x){return fetch(x)}','https://example.com/'))
    result.jsHost=await attempt(()=>use('host.js','function transform(x){return process.env.HOME}',''))
    result.large=await attempt(()=>use('large.js','function transform(x){return x.repeat(65537)}','x'))
    result.inspectLoop=await inspect(new File(['while(true){}'],'loop.js')).then(p=>p.runtime)
    result.timeout=await attempt(()=>use('spin.py','def transform(x):\n while True: pass',''))
    return result
  })
  for(const lang of ['py','js']){
    assert.equal(info[lang],'Привіт! "\\\n😀 ✓')
    assert.equal(info[lang+'sync'],info[lang])
    assert.match(info[lang+'health'],/syntax verified/)
    for(const key of ['before','after','syntax'])assert.match(info[lang+key],/^Rejected /)
  }
  for(const key of ['opencode','node','python','async','schema'])assert.equal(info[key],'OK')
  for(const key of ['preview','discarded','approved'])assert.equal(info[key],true)
  assert.equal(info.inspectLoop,'QuickJS')
  for(const key of ['pythonJs','pythonFiles','jsNetwork','jsHost','large','timeout','pending','badInput','wrongType'])assert.match(info[key],/^Rejected /)
  assert.equal(delayed,true)
  assert.match(info.timeout,/час плагіна/)
})
