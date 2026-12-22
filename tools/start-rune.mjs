// Start the signed-in service and GUI as siblings. No URL, token or user input on the command line.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {openHost} from './rune-subscriptions.mjs'

export async function runRune(binary,args=[]){
  // This launcher is the account host. Only its GUI child needs backup access.
  const env={...process.env,MYGENT_RUNE_HOST:'parent'}
  for(const name of ['MYGENT_CLOUD_URL','MYGENT_CLOUD_TOKEN','MYGENT_CLOUD_PASSPHRASE'])delete process.env[name]
  const {hello,close}=await openHost()
  try {
    const ui=spawn(binary,args,{stdio:['pipe','inherit','inherit'],env,shell:false,windowsHide:true})
    ui.stdin.on('error',()=>{}).end(hello)
    const [code]=await once(ui,'exit')
    return code??1
  }finally{close()}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const binary=fileURLToPath(new URL(process.platform==='win32'?'../mygent-rune.exe':'../mygent-rune',import.meta.url))
  process.exitCode=await runRune(binary)
}
