// Windows application entry. The installed Mygent.exe hosts subscriptions
// in-process and hands one short-lived capability to its native GUI over stdin.
import {isSea} from 'node:sea'
import {dirname,join} from 'node:path'
import {createRequire} from 'node:module'

export async function startInstalled(executable){
  const root=join(dirname(executable),'runtime')
  const runRune=createRequire(executable)('./runtime/tools/rune-boot.cjs')
  return runRune(join(root,'mygent-rune.exe'))
}

if(isSea()){
  try{process.exitCode=await startInstalled(process.execPath)}
  catch{process.exitCode=1}
}
