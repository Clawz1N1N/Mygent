const {BaseWindow,BrowserWindow,WebContentsView,ipcMain,session}=require('electron')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {randomUUID}=require('node:crypto')
const page=readFileSync(join(__dirname,'../../../tools/browser-extension/page.js'),'utf8')
const prefs={sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}
function valid(value){
  const url=new URL(value)
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if(url.username||url.password||!(url.protocol==='https:'||local&&url.protocol==='http:')||
    local&&['17347','17349'].includes(url.port))throw Error('Choose a public HTTPS site or another local development server.')
  return url
}
exports.controller=ask=>{
  const pages=session.fromPartition('persist:mygent-sites')
  pages.setPermissionRequestHandler((_w,_p,done)=>done(false))
  pages.setPermissionCheckHandler(()=>false)
  pages.on('will-download',e=>e.preventDefault())
  pages.webRequest.onBeforeRequest((req,done)=>{
    try{if(req.resourceType==='mainFrame'&&req.url!=='about:blank')valid(req.url)
      if(/^http:\/\/(127\.0\.0\.1|localhost):1734[79]\//i.test(req.url))throw Error()
      done({})}catch{done({cancel:true})}
  })
  let ready,surface,win,tabs=[],index=0,current,paused=false,origin='',token='',timer,pending=false,busy=false
  const state=()=>({open:!!tabs.length,paused,origin,granted:!!origin&&origin===site(),visible:!!win?.isVisible()&&index===0})
  function site(){try{return valid(tabs[0].webContents.getURL()).origin}catch{return ''}}
  function bounds(){
    if(!current)return
    const [width,height]=win.getContentSize()
    current.setBounds({x:0,y:84,width,height:Math.max(1,height-84)})
  }
  function draw(){
    if(!win||win.isDestroyed())return
    const list=tabs.map(({webContents:w},i)=>({
      title:w.getTitle(),url:i||paused?w.getURL():site(),back:w.navigationHistory.canGoBack(),
      forward:w.navigationHistory.canGoForward(),loading:w.isLoading()
    }))
    win.webContents.send('tabs',{list,index,paused})
    if(current)win.contentView.removeChildView(current)
    if(surface.contentView.children.includes(tabs[0]))surface.contentView.removeChildView(tabs[0])
    current=index||paused?tabs[index]:null
    if(current){win.contentView.addChildView(current);bounds()}
    if(tabs[0]&&current!==tabs[0]){
      surface.contentView.addChildView(tabs[0])
      const [width,height]=win.getContentSize()
      tabs[0].setBounds({x:0,y:0,width,height:Math.max(1,height-84)})
    }
    feed()
  }
  function feed(){
    clearTimeout(timer)
    if(!win?.isVisible()||current||pending||!tabs[0])return
    const tab=tabs[0]
    pending=true
    tab.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true}).then(frame=>{
      if(win?.isVisible()&&!current&&tab===tabs[0]&&!frame.isEmpty())
        win.webContents.send('frame','data:image/jpeg;base64,'+frame.toJPEG(67).toString('base64'))
    }).catch(()=>{}).finally(()=>{pending=false;timer=setTimeout(feed,260)})
  }
  function view(){
    const tab=new WebContentsView({webPreferences:{...prefs,session:pages,backgroundThrottling:true}})
    const w=tab.webContents
    w.setWindowOpenHandler(()=>({action:'deny'}))
    w.on('did-start-navigation',(_e,_url,_inPage,mainFrame)=>{if(mainFrame&&tab===tabs[0])token=''})
    for(const event of ['did-navigate','did-navigate-in-page','page-title-updated','did-stop-loading']){
      w.on(event,()=>{if(tabs.includes(tab))draw()})
    }
    w.on('will-navigate',(e,url)=>{try{valid(url)}catch{e.preventDefault()}})
    return tab
  }
  function create(){
    if(win)return
    surface=new BaseWindow({show:false,width:1160,height:820,backgroundColor:'#fff'})
    win=new BrowserWindow({width:1160,height:820,minWidth:450,minHeight:350,show:false,
      icon:join(__dirname,"mygent.ico"),autoHideMenuBar:true,webPreferences:{...prefs,preload:join(__dirname,'view.cjs')}})
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    win.webContents.on('will-navigate',e=>e.preventDefault())
    win.on('resize',draw)
    win.on('show',feed)
    win.on('close',e=>{if(!quitting){e.preventDefault();win.hide()}})
    ready=win.loadFile(join(__dirname,'view.html'))
  }
  let quitting=false
  require('electron').app.on('before-quit',()=>{quitting=true;clearTimeout(timer)})
  ipcMain.handle('tab',async(e,op,arg)=>{
    if(e.sender!==win?.webContents||e.senderFrame!==win.webContents.mainFrame)return
    if(!tabs.length)return
    if(op==='new'&&tabs.length<12){tabs.push(view());index=tabs.length-1}
    if(op==='select'&&Number.isInteger(arg)&&tabs[arg])index=arg
    if(op==='close'&&Number.isInteger(arg)&&arg>0&&tabs[arg]){
      const old=tabs.splice(arg,1)[0]
      index=arg<index?index-1:Math.min(index,tabs.length-1)
      draw()
      old.webContents.close()
      return
    }
    if(op==='takeover'&&!index){
      paused=true;origin=token=''
    }
    if(op==='assist'&&!index&&paused){
      const destination=site()
      if(!destination)throw Error('Open a website first.')
      origin=destination;token='';paused=false
      win.hide()
      ask()
    }
    if(index||paused){
      const w=tabs[index].webContents
      if(op==='go'){
        const input=String(arg).trim()
        if(!input||input.length>8192)throw Error('Enter a website address.')
        const url=/^https?:\/\//i.test(input)?input:
          /^(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(input)?'http://'+input:
          /\s/.test(input)||!input.includes('.')?'https://www.google.com/search?q='+encodeURIComponent(input):'https://'+input
        await w.loadURL(valid(url).href)
      }
      if(op==='back')w.navigationHistory.goBack()
      if(op==='forward')w.navigationHistory.goForward()
      if(op==='reload')w.reload()
      if(op==='stopLoading')w.stop()
    }
    draw()
  })
  async function run({action,url,target,direction,text}){
    if(action==='ping')return {version:1}
    if(action==='status')return state()
    if(action==='launch'){
      create()
      if(!tabs.length){tabs.push(view());index=0;paused=true;token=origin=''}
      await ready
      draw()
      win.show();win.focus()
      return state()
    }
    if(action==='open'||action==='navigate'){
      const dest=valid(url)
      if(action==='open'&&tabs.length||action==='navigate'&&(!tabs.length||paused))throw Error('Cannot navigate now')
      create()
      if(!tabs.length)tabs.push(view())
      origin=dest.origin;token=''
      draw()
      try{await tabs[0].webContents.loadURL(dest.href)}
      catch{throw Error('Page unavailable. Refresh the browser panel or check the address.')}
      return state()
    }
    if(!tabs.length)throw Error('Open a website first')
    if(action==='stop'){
      if(tabs.length>1)throw Error('Close personal tabs first to avoid losing unsaved work.')
      token=origin='';paused=false;index=0
      win.hide()
      if(current)win.contentView.removeChildView(current)
      current=null
      if(surface.contentView.children.includes(tabs[0]))surface.contentView.removeChildView(tabs[0])
      for(const tab of tabs)tab.webContents.close()
      tabs=[]
      return state()
    }
    if(['show','hide','pause','resume'].includes(action)){
      if(action==='pause'||action==='resume'){paused=action==='pause';token='';if(!paused)origin=site()}
      index=0
      draw()
      if(action==='hide'||action==='resume')win.hide()
      else{win.show();win.focus()}
      return state()
    }
    if(paused||!state().granted)throw Error('Review the current site in private mode, then resume.')
    if(!['snapshot','click','type','scroll'].includes(action))throw Error('Unsupported browser action')
    if(action==='type'&&(typeof text!=='string'||text.length>2000))throw Error('Invalid field value')
    if(action==='scroll'&&!['up','down'].includes(direction))throw Error('Invalid direction')
    if(['click','type'].includes(action)&&(!token||!target?.startsWith(token+'-')))throw Error('Refresh the observation first')
    token=action==='snapshot'?randomUUID():''
    const args=JSON.stringify([origin,token,{action,target,direction,text}])
    const result=await tabs[0].webContents.executeJavaScriptInIsolatedWorld(203,[{code:page+'\nmygentPage(...'+args+')'}])
    if(result?.error)throw Error(result.error)
    return action==='snapshot'?{...state(),...result}:state()
  }
  return async req=>{
    if(busy)throw Error('Browser is busy')
    busy=true
    try{return await run(req)}finally{busy=false}
  }
}
