import test from 'node:test'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright-core'
import {library,normalize,bookmark,valid,destination} from '../apps/desktop/shell/library.cjs'
import {blocked,parseHosts,mediaURL,collect,saveSource} from '../apps/desktop/shell/site-tools.cjs'
import {profiles} from '../apps/desktop/shell/site-profiles.cjs'

test('Test-profile IDs isolate persistent sessions, never join bookmarks and cannot alias personal tabs',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'mygent-profiles-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const db=profiles(dir)
  for(const name of ['','A\nB','../test','Default','PErsonal','A'.repeat(33),'a\u202eone'])
    assert.throws(()=>db.add(name))
  const first=db.add('QA 1'),second=db.add('Перевірка')
  const distinct=[db.partition(first),db.partition(second),db.partition('default'),'persist:mygent-sites']
  assert.equal(new Set(distinct).size,4)
  assert.throws(()=>db.add('qa 1'))
  assert.throws(()=>db.partition('../personal'))
  assert.throws(()=>db.remove('default'))
  assert.deepEqual(profiles(dir).list(),db.list())
  assert.equal(profiles(dir).partition(first),distinct[0])
  assert.ok(!JSON.stringify(library(dir)()).includes(first))
  db.remove(first)
  assert.throws(()=>db.partition(first))
  assert.notEqual(db.add('QA 1'),first)
  const file=join(dir,'browser-profiles.json')
  await writeFile(file,'[{"id":"../unsafe","name":"Bad"}]')
  const corrupt=profiles(dir)
  assert.deepEqual(corrupt.list(),[{id:'default',name:'Default'}])
  assert.throws(()=>corrupt.add('New'))
})

test('Desktop browser library survives restart, excludes callback credentials and rejects duplicate imports',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'mygent-bookmarks-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const db=library(dir)
  const first=bookmark({url:'https://example.org/guide#token=secret',title:'Manual\u202e',unexpected:'no'})
  assert.deepEqual(first,{url:'https://example.org/guide',title:'Manual'})
  const sync={bar:'always',engine:'brave',bookmarks:[first]}
  db(sync)
  assert.throws(()=>db({...sync,bookmarks:[first,first]}))
  assert.deepEqual(library(dir)(),sync)
  assert.throws(()=>normalize({...sync,engine:'constructor'}))
  for(const url of ['https://example.org/?access_token=x','https://example.org/?code=x','https://u:p@example.org/','javascript:alert(1)','file:///tmp','http://127.0.0.1:17347/','http://localhost.:17349/'])
    assert.throws(()=>bookmark({url,title:'test'}))
  assert.equal(valid('http://127.0.0.1:6100').host,'127.0.0.1:6100')
  assert.equal(destination('a b/é','brave'),'https://search.brave.com/search?q=a%20b%2F%C3%A9')
  assert.equal(destination('x.org','bing'),'https://x.org/')
  assert.throws(()=>destination('javascript:alert(1)','google'))
})

test('Host filters use label boundaries and a small non-executing import grammar',()=>{
  const rules=parseHosts('||test.invalid^\n@@||example.org^\n||bad.domain^$script\ninvalid')
  assert.equal(blocked(new URL('https://a.test.invalid/'),rules),true)
  assert.equal(blocked(new URL('https://example.org/'),rules),false)
  assert.equal(blocked(new URL('https://bad.domain/'),rules),false)
  assert.equal(blocked(new URL('https://ads.doubleclick.net/')),true)
  assert.equal(blocked(new URL('https://notdoubleclick.net/')),false)
})

test('Media picker rejects inline and protected URLs. Source saves require a new .txt file',async t=>{
  for(const value of ['blob:abc','data:text/html,test','https://192.168.0.1/','https://localhost/','https://[::1]/','https://name:p@example.org/','https://image.test/asset?token=1','https://example.org/#token','http://example.org/'])
    assert.equal(mediaURL(value),undefined)
  assert.equal(mediaURL('https://example.org/picture.jpg').hostname,'example.org')
  const dir=await mkdtemp(join(tmpdir(),'mygent-sources-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const w={getURL:()=>'https://example.org/',isDestroyed:()=>false,executeJavaScriptInIsolatedWorld:async()=>'<html>ok</html>'}
  const save=filePath=>saveSource({showSaveDialog:async()=>({filePath})},null,w)
  const dest=join(dir,'example.txt')
  await assert.rejects(save(join(dir,'example.exe')),/txt/)
  await writeFile(dest,'unchanged')
  await assert.rejects(save(dest),/EEXIST/)
  assert.equal(await readFile(dest,'utf8'),'unchanged')
  await save(join(dir,'source.txt'))
  assert.equal(await readFile(join(dir,'source.txt'),'utf8'),'<html>ok</html>')
})

test('Desktop browser toolbar, search engine, bookmarks, compact widths, locked viewer and media enumeration',{skip:!process.env.CHROMIUM_PATH},async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  page.setDefaultTimeout(12000)
  await page.addInitScript(()=>{
    window.commands=[]
    window.tabs={run:async(...args)=>{commands.push(args)},shortcut(){},found(){},frame(){},changed:fn=>window.update=fn}
  })
  await page.goto(pathToFileURL(resolve('apps/desktop/shell/view.html')).href)
  const data={list:[{title:'Home',url:''}],paused:true,index:0,library:{engine:'bing',bar:'home',bookmarks:[
    {title:'Guide',url:'https://example.org/guide'}]},panel:'',shield:true,home:true,bar:true,blockedCount:0,
    profile:'default',profiles:[{id:'default',name:'Default'},{id:'test',name:'Test account'}]}
  await page.evaluate(data=>window.update(data),data)
  assert.equal(await page.inputValue('#engine'),'bing')
  assert.ok(await page.isVisible('#profiles'))
  assert.ok(await page.isDisabled('#forgetProfile'))
  await page.fill('#profileName','Reviewer')
  await page.press('#profileName','Enter')
  await page.selectOption('#profile','test')
  assert.deepEqual(await page.evaluate(()=>commands.slice(-2)),[['addProfile','Reviewer'],['profile','test']])
  for(const width of [450,520,940]){
    await page.setViewportSize({width,height:620})
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth))
  }
  await page.click('#bar button')
  await page.fill('#search input','one question')
  await page.press('#search input','Enter')
  assert.deepEqual(await page.evaluate(()=>commands.slice(-2)),[['go','https://example.org/guide'],['go','one question']])
  await page.evaluate(data=>window.update({...data,home:false,paused:false}),data)
  assert.ok(!await page.isVisible('#profiles'))
  assert.equal(await page.isDisabled('#more'),true)
  assert.equal(await page.isDisabled('#star'),true)
  await page.click('#bar button')
  assert.deepEqual(await page.evaluate(()=>commands.at(-1)),['newBookmark','https://example.org/guide'])
  const fixture=await browser.newPage()
  await fixture.route('**/*',r=>r.abort())
  await fixture.setContent('<img src="https://images.example/photo.jpg"><video><source src="https://images.example/video.mp4"></video><audio src="https://images.example/a.mp3?token=private"></audio>')
  const media=await collect({executeJavaScriptInIsolatedWorld:async(_,items)=>fixture.evaluate(items[0].code)})
  assert.deepEqual(media,[{type:'Image',url:'https://images.example/photo.jpg'},{type:'Video',url:'https://images.example/video.mp4'}])
})
