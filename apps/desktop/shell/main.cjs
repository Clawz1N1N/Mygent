const {app,BrowserWindow,ipcMain,shell,dialog,session}=require('electron')
const {join}=require('node:path')
const {execFile}=require('node:child_process')
const home=process.env.MYGENT_DATA||join(app.getPath('appData'),'Mygent')
app.setName('Mygent')
app.setPath('userData',home)
if(process.platform==='linux'&&process.env.CI)app.disableHardwareAcceleration()
app.enableSandbox()
const base='http://127.0.0.1:17347'
let main,host
if(!app.requestSingleInstanceLock())app.quit()
else{
  app.on('second-instance',()=>{main?.restore();main?.show()})
  app.whenReady().then(start).catch(err=>{
    console.error(err.message)
    dialog.showErrorBox('Mygent',err.code==='EADDRINUSE'?'Close the other local Mygent host on port 17347.':err.message)
    app.quit()
  })
}
async function start(){
  const {serve}=await import('../../../tools/subscriptions.mjs')
  const {manager,existingCodex}=await import('./packages.mjs')
  const {mkdir}=require('node:fs/promises')
  const privateTemp=join(home,'tmp')
  const profile=join(home,'profiles','codex')
  for(const dir of [privateTemp,profile])await mkdir(dir,{recursive:true,mode:0o700})
  process.env.TMPDIR=process.env.TEMP=process.env.TMP=privateTemp
  const plugins=manager(home)
  await plugins.list()
  const profiles=new Map([['',undefined],['Mygent',profile]])
  host=await serve({port:17347,profiles,systemCodex:await existingCodex()})
  app.on('before-quit',()=>host.close())
  const {controller}=require('./tabs.cjs')
  const browser=controller()
  main=new BrowserWindow({width:1360,height:900,minWidth:390,minHeight:540,show:false,
    autoHideMenuBar:true,title:'Mygent',backgroundColor:'#1b1b1a',
    webPreferences:{preload:join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}})
  main.on('closed',()=>{main=null;app.quit()})
  main.once('ready-to-show',()=>main.show())
  const trusted=url=>{try{return new URL(url).origin===base}catch{return false}}
  session.defaultSession.setPermissionRequestHandler((wc,name,cb,details)=>{
    cb(wc===main?.webContents&&trusted(wc.getURL())&&
      (name==='notifications'||name==='media'&&details.mediaTypes?.every(v=>v==='audio')))
  })
  const external=raw=>{
    const url=new URL(raw)
    if(url.protocol==='https:'&&!url.username&&!url.password)shell.openExternal(url.href)
  }
  main.webContents.setWindowOpenHandler(({url})=>{external(url);return {action:'deny'}})
  main.webContents.on('will-navigate',(e,url)=>{
    if(!trusted(url)){
      e.preventDefault()
      // OAuth redirects must return to this origin with its sessionStorage.
      if(['https://openrouter.ai','https://huggingface.co'].includes(new URL(url).origin)){
        const auth=new BrowserWindow({parent:main,width:620,height:810,autoHideMenuBar:true,
          webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
        auth.webContents.setWindowOpenHandler(()=>({action:'deny'}))
        const callback=(event,next)=>{
          const u=new URL(next)
          if(trusted(next)){
            event.preventDefault()
            if(u.pathname==='/'&&(u.searchParams.has('state')||u.searchParams.has('mygent_login')))main.loadURL(u.href)
            auth.close()
          }else if(u.protocol!=='https:')event.preventDefault()
        }
        auth.webContents.on('will-redirect',callback)
        auth.webContents.on('will-navigate',callback)
        auth.loadURL(url)
      }else external(url)
    }
  })
  function expose(name,fn){
    ipcMain.handle('mygent:'+name,(e,arg)=>{
      if(e.sender!==main?.webContents||e.senderFrame!==main.webContents.mainFrame||!trusted(e.senderFrame.url))
        throw Error('Unauthorized desktop caller')
      return fn(arg)
    })
  }
  expose('browser',browser)
  expose('plugins',()=>plugins.list())
  expose('install',id=>plugins.ensure(id))
  expose('github',url=>{if(new URL(url).origin==='https://github.com')external(url)})
  expose('update',body=>new Promise((resolve,reject)=>{
    if(!process.env.MYGENT_LAUNCHER)return reject(Error('Start the packaged application to update.'))
    const child=execFile(process.env.MYGENT_LAUNCHER,['desktop-update'],{windowsHide:true,timeout:200000},(err,text)=>{
      if(err)return reject(Error('Update failed'))
      try{resolve(JSON.parse(text))}catch{reject(Error('Invalid update response'))}
    })
    child.stdin.on('error',reject)
    child.stdin.end(JSON.stringify(body))
  }))
  await main.loadURL(base+'/')
}
