import {readdir,readFile,writeFile,copyFile,mkdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join,resolve,dirname} from 'node:path'
import {runeModules,runeIndex} from './rune-web-assets.mjs'
const src=resolve('apps/web')
const native=process.argv.includes('--rune')
const shell=(await readdir(src,{withFileTypes:true})).filter(p=>p.isFile()&&p.name!=='sw.js'&&
  /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(js|css|json|html|webmanifest|svg|wasm|txt|png|woff2)$/.test(p.name)).map(p=>p.name).sort()
// A web-target wasm-bindgen runtime needs its inline JS modules too.
if(shell.includes('mygent_ui.js')!==shell.includes('mygent_ui_bg.wasm'))throw Error('Incomplete Rune runtime')
if(native&&(!process.argv.includes('--pages')||!shell.includes('mygent_ui.js')))throw Error('Rune Pages requires the web runtime')
if(shell.includes('mygent_ui.js')){
  const glue=await readFile(join(src,'mygent_ui.js'),'utf8')
  shell.push(...runeModules(glue))
  shell.sort()
}
const template=(await readFile('tools/service-worker.js','utf8')).replaceAll('\r\n','\n')
const hash=createHash('sha256').update(template)
const index=native?runeIndex(await readFile(join(src,'index.html'),'utf8')):null
for(const file of shell){
  const data=index&&file==='index.html'?index:await readFile(join(src,file))
  hash.update(file+'\0').update(/\.(wasm|png|woff2)$/.test(file)?data:data.toString().replaceAll('\r\n','\n'))
}
const version=hash.digest('hex').slice(0,20)
const sw=template.replace('__VERSION__',version).replace('/* SHELL */',JSON.stringify(shell))
if(!native)await writeFile(join(src,'sw.js'),sw)
if(process.argv.includes('--pages')){
  // Only public, static application resources belong in the Pages artifact.
  const dir=resolve('target/pages-'+version)
  await mkdir(dir,{recursive:true})
  await writeFile(join(dir,'sw.js'),sw)
  for(const name of shell){
    if(index&&name==='index.html'){await writeFile(join(dir,name),index);continue}
    if(name.includes('/'))await mkdir(dirname(join(dir,name)),{recursive:true})
    await copyFile(join(src,name),join(dir,name))
  }
  await writeFile(join(dir,'.nojekyll'),'')
  if(process.env.GITHUB_OUTPUT)await writeFile(process.env.GITHUB_OUTPUT,'path='+dir+'\n',{flag:'a'})
  console.log(dir)
}
console.log('Offline shell',version,shell.length,'assets')
