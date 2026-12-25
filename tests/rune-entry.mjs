import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFile,access,mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {portableRoot,startInstalled} from '../tools/windows/rune-entry.mjs'
import {runRune} from '../tools/start-rune.mjs'

test('Windows entry locates one native GUI relative to the host, independent of working directory',async t=>{
  const root=await mkdtemp(join(tmpdir(),'Rune app with spaces #'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const modules=join(root,'runtime','tools')
  await mkdir(modules,{recursive:true})
  await writeFile(join(modules,'rune-boot.cjs'),await readFile('tools/rune-boot.cjs'))
  await writeFile(join(modules,'start-rune.mjs'),'await Promise.resolve();export const runRune=(...args)=>args')
  assert.deepEqual(await startInstalled(join(root,'Mygent.exe')),[join(root,'runtime','mygent-rune.exe'),[]])
})

test('portable entry publishes complete versions atomically, checks cached files and ignores neighboring scripts',async t=>{
  const home=await mkdtemp(join(tmpdir(),'Rune portable #'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const files=new Map([
    ['mygent-rune.exe',Buffer.from('inert fixture')],
    ['tools/rune-boot.cjs',await readFile('tools/rune-boot.cjs')],
    ['tools/start-rune.mjs',Buffer.from('export const runRune=file=>file')]
  ])
  const unpack=()=>portableRoot(join(home,'portable'),[...files.keys()],name=>files.get(name))
  await assert.rejects(portableRoot(home,['../neighbor'],()=>null),/Unexpected Rune asset/)
  await assert.rejects(portableRoot(home,[],()=>null),/Incomplete Rune assets/)
  const [first,other]=await Promise.all([unpack(),unpack()])
  assert.equal(first,other)
  assert.equal(await unpack(),first)
  assert.equal(await startInstalled(join(home,'Mygent.exe'),first),join(first,'mygent-rune.exe'))
  await writeFile(join(first,'tools','rune-boot.cjs'),'tampered')
  await assert.rejects(unpack(),/Modified portable runtime/)
  files.set('mygent-rune.exe',Buffer.from('new inert fixture'))
  assert.notEqual(await unpack(),first)
})

test('every local launcher import is on the installer allowlist and no user data is staged',async()=>{
  const files=JSON.parse(await readFile('tools/windows/rune-files.json'))
  const paths=new Set(files.map(f=>resolve(f)))
  assert.equal(paths.size,files.length)
  for(const path of files){
    assert.match(path,/^(apps\/desktop\/shell|tools(\/copilot)?)\/[a-z0-9-]+\.(cjs|mjs|json)$/)
    await access(path)
    if(path.endsWith('.json'))continue
    const source=await readFile(path,'utf8')
    for(const [,relative] of source.matchAll(/(?:from |import\()['"](\.[^'"]+\.mjs)['"]/g)){
      assert.ok(paths.has(fileURLToPath(new URL(relative,new URL('../'+path,import.meta.url)))),relative)
    }
  }
  assert.deepEqual(files.filter(p=>p.endsWith('.json')).sort(),
    ['apps/desktop/shell/providers.json','tools/copilot/package-lock.json'])
})

test('Windows launch transfers the session only through stdin, closes on exit and supports offline use',async()=>{
  let closed=0
  const session='1234 '+'ab'.repeat(32)+'\n'
  const script=String.raw`
    const input=require('node:fs').readFileSync(0,'utf8')
    const ok=process.env.MYGENT_RUNE_HOST==='parent' && /^1234 [a-f0-9]{64}\n$/.test(input)
    const exposed=[...Object.values(process.env),...process.argv].some(s=>s.includes(input.trim().slice(5)))
    process.exit(ok&&!exposed?17:1)
  `
  assert.equal(await runRune(process.execPath,['-e',script],async()=>({hello:session,close(){closed++}})),17)
  assert.equal(closed,1)
  const offline="process.exit(process.env.MYGENT_RUNE_HOST==='offline'&&!require('node:fs').readFileSync(0,'utf8')?0:1)"
  assert.equal(await runRune(process.execPath,['-e',offline],async()=>{throw Error('read only')}),0)
  await assert.rejects(runRune(resolve('missing-rune-gui.exe'),[],async()=>({hello:session,close(){closed++}})))
  assert.equal(closed,2)
})

test('installed scripts alone open both private profile stores without web assets or global Node modules',async t=>{
  const root=await mkdtemp(join(tmpdir(),'Rune clean home #'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const runtime=join(root,'runtime')
  for(const name of JSON.parse(await readFile('tools/windows/rune-files.json'))){
    const path=join(runtime,name)
    await mkdir(dirname(path),{recursive:true})
    await writeFile(path,await readFile(name))
  }
  const probe=`
    const [port,session]=require('node:fs').readFileSync(0,'utf8').trim().split(' ')
    if(!session || process.env.MYGENT_RUNE_HOST!=='parent')process.exit(2)
    const origin='http://127.0.0.1:'+port
    const check=async()=>{
      for(const name of ['profiles','agy-profiles']){
        const response=await fetch(origin+'/bridge/'+name,{method:'POST',body:'{}',
          headers:{Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1','X-Mygent-Session':session}})
        if(!response.ok||!Array.isArray((await response.json()).profiles))process.exit(3)
      }
    }
    check().catch(()=>process.exit(4))`
  const boot="require('./tools/rune-boot.cjs')(process.execPath,['-e',process.argv[1]]).then(code=>process.exitCode=code)"
  await promisify(execFile)(process.execPath,['-e',boot,probe],{cwd:runtime,windowsHide:true,timeout:15000,
    env:{HOME:root,USERPROFILE:root,TMPDIR:root,TEMP:root,TMP:root,PATH:runtime,SystemRoot:process.env.SystemRoot}})
})
