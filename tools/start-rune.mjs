// Host the signed-in service before starting the GUI. No URL, token or user input on the command line.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {dirname,resolve} from 'node:path'

async function openHost(){return (await import('./rune-subscriptions.mjs')).openHost()}

export async function runRune(binary,args=[],open=openHost){
  // This launcher is the account host. Only its GUI child needs backup access.
  const env={...process.env,MYGENT_RUNE_HOST:'parent'}
  for(const name of ['MYGENT_CLOUD_URL','MYGENT_CLOUD_TOKEN','MYGENT_CLOUD_PASSPHRASE'])delete process.env[name]
  // A broken provider store must not block offline work or user API accounts.
  // Do not silently switch to a public loopback host if startup fails.
  let service
  try{service=await open()}catch{env.MYGENT_RUNE_HOST='offline'}
  for(const name of ['NODE_OPTIONS','NODE_PATH','NODE_REPL_EXTERNAL_MODULE'])delete env[name]
  try {
    const ui=spawn(binary,args,{stdio:['pipe','inherit','inherit'],env,shell:false,windowsHide:args.length>0,
      ...(args.length?{}:{cwd:dirname(binary)})})
    ui.stdin.on('error',()=>{}).end(service?.hello??'')
    const [code]=await once(ui,'exit')
    return code??1
  }finally{service?.close()}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const binary=fileURLToPath(new URL(process.platform==='win32'?'../mygent-rune.exe':'../mygent-rune',import.meta.url))
  process.exitCode=await runRune(binary)
}
