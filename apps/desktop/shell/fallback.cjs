// Private loopback host for the native WebView2 window.
const {join}=require('node:path')
const {mkdir}=require('node:fs/promises')
const {promisify}=require('node:util')
const {execFile}=require('node:child_process')
async function start(){
  const {serve}=await import('../../../tools/subscriptions.mjs')
  const {profileStore}=await import('./profiles.mjs')
  const {manager,existingCodex,existingAntigravity}=await import('./packages.mjs')
  const home=process.env.MYGENT_DATA,token=process.argv.includes('--start-view')?require('node:crypto').randomBytes(32).toString('hex'):process.env.MYGENT_NATIVE_TOKEN
  delete process.env.MYGENT_NATIVE_TOKEN
  if(!home||!/^[0-9a-f]{64}$/.test(token||''))throw Error()
  const tmp=join(home,'tmp')
  await mkdir(tmp,{recursive:true})
  process.env.TMPDIR=process.env.TEMP=process.env.TMP=tmp
  const {profiles,agyProfiles,create}=await profileStore(home)
  const plugins=manager(home)
  const systemCodex=await existingCodex()
  const systemAgy=await existingAntigravity()
  if(systemAgy)process.env.MYGENT_AGY_BIN??=systemAgy
  const listPlugins=async()=>{
    const list=await plugins.list()
    list.codex.system=Boolean(systemCodex)
    list.agy.system=Boolean(systemAgy)
    return list
  }
  await plugins.list()
  const methods={
    browserLibrary:require('./library.cjs').library(home),
    createProfile:create,plugins:listPlugins,managePlugin:plugins.configure,progress:()=>plugins.progress(),
    install:id=>plugins.ensure(id),download:arg=>plugins.download(arg),
    async github(raw){
      const url=new URL(raw)
      if(url.origin!=='https://github.com'||url.username||url.password)throw Error()
      await promisify(execFile)(join(process.env.SystemRoot,'explorer.exe'),[url.href],{windowsHide:true})
      return true
    },
    update:arg=>new Promise((resolve,reject)=>{
      const child=execFile(process.env.MYGENT_LAUNCHER,['desktop-update'],{windowsHide:true,timeout:390000},(err,text)=>{
        if(err)return reject(err)
        try{resolve(JSON.parse(text))}catch{reject(Error())}
      })
      child.stdin.on('error',reject)
      child.stdin.end(JSON.stringify(arg))
    })
  }
  await serve({port:17347,profiles,agyProfiles,providerAllowed:plugins.allowed,systemCodex,native:{token,methods}})
  if(process.argv.includes('--start-view')){
    const view=process.argv.includes('--source')?join(__dirname,'../../../target/windows-fallback/MygentView.exe'):
      join(__dirname,'../../../native/MygentView.exe')
    const window=require('node:child_process').spawn(view,
      process.env.MYGENT_WEBVIEW_TEST?['--self-test']:[],{stdio:['pipe','inherit','inherit'],windowsHide:!!process.env.MYGENT_WEBVIEW_TEST,
        env:{...process.env,MYGENT_READY_TOKEN:token,MYGENT_READY_PID:String(process.pid)}})
    window.once('error',()=>process.exit(1))
    window.once('exit',code=>process.exit(code??1))
  }else console.log('READY')
}
start().catch(()=>{console.error('Local service unavailable');process.exitCode=1})
