// Development-only Cargo runner. Keep out of the desktop package.
// Cargo supplies the trusted local Mygent executable and its test arguments.
import {resolve,basename} from 'node:path'
import {spawnSync} from 'node:child_process'
import {runRune} from './start-rune.mjs'
const [file,...args]=process.argv.slice(2)
if(!file)throw Error('Missing Cargo executable')
const name=basename(file)
const desktop=/^mygent-rune(\.exe)?$/i.test(name)
if(!desktop&&!/^mygent_(ui|rune)-[0-9a-f]+(\.exe)?$/i.test(name))throw Error('Expected Mygent Rune executable')
const probe=/^mygent_ui-/i.test(name)&&args.includes('--ignored')
if((desktop||probe)&&!process.env.MYGENT_RUNE_HOST){
  process.exitCode=await runRune(resolve(file),args)
}else{
  // Ordinary tests must stay offline and must not receive a host token.
  const result=spawnSync(resolve(file),args,{stdio:'inherit',shell:false,windowsHide:true})
  if(result.error)throw result.error
  process.exitCode=result.status??1
}
