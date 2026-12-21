const {BaseWindow,BrowserWindow,WebContentsView,ipcMain,session,dialog}=require('electron')
const {stat,readFile}=require('node:fs/promises')
const {library,bookmark,valid,destination}=require('./library.cjs')
const {profiles}=require('./site-profiles.cjs')
const {blocked,parseHosts,collect,saveMedia,saveSource}=require('./site-tools.cjs')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {randomUUID}=require('node:crypto')
const page=readFileSync(join(__dirname,'../../../tools/browser-extension/page.js'),'utf8')
const prefs={sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}
exports.controller=(ask,home,notify)=>{
  const store=library(home)
  const accounts=profiles(home),configured=new WeakSet()
  let profile='default',switching=false
  let hosts,shield=true,blockedCount=0,panel='',media=[],mediaPage='',picker=''
  const editable=()=>index!==0||paused
  const blank=w=>!w.getURL()||w.getURL()==='about:blank'
  const start=()=>editable()&&blank(tabs[index].webContents)
  const bar=()=>store().bar==='always'||store().bar==='home'&&start()
  const offset=()=>84+(bar()?36:0)+(panel?44:0)
  function updateLibrary(value){
    const result=store(value)
    if(value!==undefined){
      draw()
      notify()
    }
    return result
  }
  function pagesFor(partition){
    const pages=session.fromPartition(partition)
    if(configured.has(pages))return pages
    configured.add(pages)
    pages.setPermissionRequestHandler((_w,_p,done)=>done(false))
    pages.setPermissionCheckHandler(()=>false)
    pages.on('will-download',e=>e.preventDefault())
    pages.webRequest.onBeforeRequest((req,done)=>{
      try{if(req.resourceType==='mainFrame'&&req.url!=='about:blank')valid(req.url)
        if(/^http:\/\/(127\.0\.0\.1|localhost):1734[79]\//i.test(req.url))throw Error()
        if(shield&&req.resourceType!=='mainFrame'&&/^https?:/.test(req.url)&&blocked(new URL(req.url),hosts)){
          blockedCount++
          return done({cancel:true})
        }
        done({})}catch{done({cancel:true})}
    })
    return pages
  }
  let ready,surface,win,tabs=[],index=0,current,paused=false,origin='',token='',timer,pending=false,busy=false
  const state=()=>({open:!!tabs.length,paused,origin,granted:!!origin&&origin===site(),visible:!!win?.isVisible()&&index===0})
  function site(){try{return valid(tabs[0].webContents.getURL()).origin}catch{return ''}}
  function bounds(){
    if(!current)return
    const [width,height]=win.getContentSize()
    const y=offset()
    current.setBounds({x:0,y,width,height:Math.max(1,height-y)})
  }
  function draw(){
    if(!win||win.isDestroyed())return
    const list=tabs.map(({webContents:w},i)=>({
      title:blank(w)?'Home':w.getTitle(),url:blank(w)?'':i||paused?w.getURL():site(),back:w.navigationHistory.canGoBack(),
      forward:w.navigationHistory.canGoForward(),loading:w.isLoading()
    }))
    if(!list.length)return
    if(!editable()){panel='';if(tabs[0].webContents.isDevToolsOpened())tabs[0].webContents.closeDevTools()}
    const choices=panel==='media'?media.map(item=>item.type+' · '+item.url.slice(8,132)):[]
    win.webContents.send('tabs',{list,index,paused,library:store(),bar:bar(),panel,shield,blockedCount,home:start(),choices,
      profiles:accounts.list(),profile,switching})
    if(current)win.contentView.removeChildView(current)
    if(surface.contentView.children.includes(tabs[0]))surface.contentView.removeChildView(tabs[0])
    current=editable()&&!start()?tabs[index]:null
    if(current){win.contentView.addChildView(current);bounds()}
    if(tabs[0]&&current!==tabs[0]&&!blank(tabs[0].webContents)){
      surface.contentView.addChildView(tabs[0])
      const [width,height]=win.getContentSize()
      tabs[0].setBounds({x:0,y:0,width,height:Math.max(1,height-offset())})
    }
    feed()
  }
  function feed(){
    clearTimeout(timer)
    if(!win?.isVisible()||editable()||pending||!tabs[0])return
    const tab=tabs[0]
    pending=true
    tab.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true}).then(frame=>{
      if(win?.isVisible()&&!editable()&&tab===tabs[0]&&!frame.isEmpty())
        win.webContents.send('frame','data:image/jpeg;base64,'+frame.toJPEG(67).toString('base64'))
    }).catch(()=>{}).finally(()=>{pending=false;timer=setTimeout(feed,260)})
  }
  function view(agentProfile){
    // Keep pre-upgrade site data in personal tabs. No agent ever receives that partition.
    const pages=pagesFor(agentProfile?accounts.partition(agentProfile):'persist:mygent-sites')
    const tab=new WebContentsView({webPreferences:{...prefs,session:pages,backgroundThrottling:true}})
    const w=tab.webContents
    w.setWindowOpenHandler(()=>({action:'deny'}))
    w.on('did-start-navigation',(_e,_url,_inPage,mainFrame)=>{
      if(mainFrame&&tab===tabs[0])token=''
      if(mainFrame&&tab===tabs[index]){panel='';media=[]}
    })
    w.on('found-in-page',(_e,result)=>{
      if(tab===tabs[index]&&panel==='find')win.webContents.send('found',result.activeMatchOrdinal+' / '+result.matches)
    })
    w.on('before-input-event',(event,input)=>{
      if(tab!==current||input.type!=='keyDown'||!(input.control||input.meta)||input.alt)return
      const key=input.key.toLowerCase()
      if(!['f','l','t','w','d','s'].includes(key))return
      event.preventDefault()
      win.webContents.send('shortcut',key)
    })
    for(const event of ['did-navigate','did-navigate-in-page','page-title-updated','did-stop-loading']){
      w.on(event,()=>{
        if(!tabs.includes(tab))return
        if(tabs[0]===tab&&profile!=='default'&&!paused&&origin&&site()!==origin){
          paused=true
          origin=token=picker=''
        }
        draw()
      })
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
    if(!tabs.length||switching)return
    if(['profile','addProfile','forgetProfile'].includes(op)){
      if(index||!paused||!start()||busy||tabs[0].webContents.isLoading())throw Error('Return to the manual agent home page first.')
      if(op==='profile'&&arg===profile)return
      const previous=profile
      const old=tabs[0]
      switching=true
      try{
        if(op==='forgetProfile'){
          if(profile==='default'||arg!==profile)return
          const {response}=await dialog.showMessageBox(win,{type:'question',title:'Remove test profile',
            message:'Remove '+accounts.list().find(row=>row.id===profile).name+'?',
            detail:'This signs out all sites in this test profile and clears its local browser data.',
            buttons:['Cancel','Remove profile'],defaultId:0,cancelId:0})
          if(response!==1)return
        }
        const next=op==='addProfile'?accounts.add(arg):op==='forgetProfile'?'default':arg
        accounts.partition(next)
        const replacement=view(next)
        profile=next
        origin=token=picker=panel=mediaPage=''
        media=[]
        tabs[0]=replacement
        old.webContents.close()
        if(op==='forgetProfile'){
          const prior=pagesFor(accounts.partition(previous))
          await prior.clearData()
          accounts.remove(previous)
        }
      }finally{switching=false;draw()}
      return
    }
    if(['new','close','select','home','go','assist'].includes(op)){
      if(panel==='find')tabs[index].webContents.stopFindInPage('clearSelection')
      panel='';media=[]
    }
    if((op==='new'||op==='newBookmark')&&tabs.length>=12)throw Error('Close a tab first.')
    if(op==='new'||op==='newBookmark'){
      if(op==='newBookmark'&&!store().bookmarks.some(b=>b.url===arg))return
      tabs.push(view());index=tabs.length-1
      if(op==='newBookmark')op='go'
    }
    if(op==='select'&&Number.isInteger(arg)&&tabs[arg])index=arg
    if(op==='close'&&Number.isInteger(arg)&&arg>0&&tabs[arg]){
      const old=tabs.splice(arg,1)[0]
      index=arg<index?index-1:Math.min(index,tabs.length-1)
      draw()
      old.webContents.close()
      return
    }
    if(op==='takeover'&&!index){
      paused=true;origin=token=picker=''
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
      const prefs=store()
      if(op==='engine'||op==='bar')return updateLibrary({...prefs,[op]:arg})
      if(op==='forget')return updateLibrary({...prefs,bookmarks:prefs.bookmarks.filter(b=>b.url!==arg)})
      if(op==='bookmark'&&!blank(w)){
        const item=bookmark({url:w.getURL(),title:w.getTitle()})
        const items=prefs.bookmarks.filter(b=>b.url!==item.url)
        if(items.length===prefs.bookmarks.length)items.push(item)
        return updateLibrary({...prefs,bookmarks:items})
      }
      if(op==='home')await w.loadURL('about:blank')
      if(op==='panel'&&['','tools','find','media'].includes(arg)){
        if(panel==='find')w.stopFindInPage('clearSelection')
        panel=arg
        if(panel==='media'){
          media=[]
          mediaPage=w.getURL()
          const results=await collect(w)
          if(w.isDestroyed()||w!==tabs[index]?.webContents||w.getURL()!==mediaPage||panel!=='media')return []
          media=results
          draw()
          return
        }
      }
      if(op==='media'&&panel==='media'&&Number.isInteger(arg)&&w.getURL()===mediaPage)
        return saveMedia(dialog,win,media[arg])
      if(op==='source'&&!blank(w))return saveSource(dialog,win,w)
      if(op==='site'&&!blank(w)){
        const site=valid(w.getURL())
        const {response}=await dialog.showMessageBox(win,{
          title:'Site data',type:'question',message:site.hostname,
          detail:'Clear this site’s cookies, including related subdomains? This can sign you out in the current browser profile.',
          buttons:['Keep cookies','Clear cookies'],defaultId:0,cancelId:0
        })
        if(response===1&&w===tabs[index]?.webContents&&editable()&&w.getURL()===site.href)
          await w.session.clearData({dataTypes:['cookies'],origins:[site.origin]})
      }
      if(op==='devtools'&&!blank(w))w.openDevTools({mode:'detach'})
      if(op==='shield')shield=!shield
      if(op==='rules'){
        const result=await dialog.showOpenDialog(win,{title:'Import domain rules for this session',properties:['openFile'],
          filters:[{name:'uBlock / EasyList domains or static rules',extensions:['txt','json']}]})
        if(result.canceled)return
        const file=result.filePaths[0],info=await stat(file)
        if(!info.isFile()||info.size>8000000)throw Error('Choose a list below 8 MB.')
        hosts=parseHosts(await readFile(file,'utf8'))
        return hosts.size
      }
      if(op==='find'&&panel==='find'&&typeof arg?.text==='string'){
        if(!arg.text)return w.stopFindInPage('clearSelection')
        return w.findInPage(arg.text.slice(0,256),{forward:!arg.reverse,findNext:!arg.step})
      }
      if(op==='go'){
        await w.loadURL(destination(arg,prefs.engine))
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
      if(!tabs.length){tabs.push(view(profile));index=0;paused=true;token=origin=''}
      await ready
      draw()
      win.show();win.focus()
      return state()
    }
    if(action==='open'||action==='navigate'){
      const dest=valid(url)
      if(action==='open'&&tabs.length||action==='navigate'&&(!tabs.length||paused))throw Error('Cannot navigate now')
      create()
      if(profile!=='default'&&dest.origin!==origin)throw Error('Open the site in your test profile and choose Ask Mygent.')
      if(!tabs.length)tabs.push(view(profile))
      origin=dest.origin;token=''
      draw()
      try{await tabs[0].webContents.loadURL(dest.href)}
      catch{throw Error('Page unavailable. Refresh the browser panel or check the address.')}
      return state()
    }
    if(!tabs.length)throw Error('Open a website first')
    if(action==='stop'){
      if(tabs.length>1)throw Error('Close personal tabs first to avoid losing unsaved work.')
      token=origin=picker='';paused=false;index=0;profile='default'
      win.hide()
      if(current)win.contentView.removeChildView(current)
      current=null
      if(surface.contentView.children.includes(tabs[0]))surface.contentView.removeChildView(tabs[0])
      for(const tab of tabs)tab.webContents.close()
      tabs=[]
      return state()
    }
    if(['show','hide','pause','resume'].includes(action)){
      if(action==='resume'&&profile!=='default')throw Error('Choose Ask Mygent on the test profile tab.')
      if(action==='pause'||action==='resume'){paused=action==='pause';token=picker='';origin=paused?'':site()}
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
    if(action==='click'&&picker&&target===picker){
      const w=tabs[0].webContents
      const url=w.getURL()
      const grant=token
      picker=''
      const choices=await collect(w)
      if(w.isDestroyed()||w.getURL()!==url||paused||token!==grant||!state().granted)throw Error('The tab changed.')
      origin=token=''
      paused=true
      index=0
      media=choices
      mediaPage=url
      panel='media'
      await ready
      draw()
      win.show();win.focus()
      return state()
    }
    picker=''
    token=action==='snapshot'?randomUUID():''
    const args=JSON.stringify([origin,token,{action,target,direction,text}])
    const result=await tabs[0].webContents.executeJavaScriptInIsolatedWorld(203,[{code:page+'\nmygentPage(...'+args+')'}])
    if(paused||!state().granted)throw Error('The site changed. Check the current profile.')
    if(result?.error)throw Error(result.error)
    if(action==='snapshot'&&token&&!paused&&state().granted){
      picker=token+'-media'
      result.controls.push({id:picker,kind:'click',label:'Open public media picker for user review. Pauses automation.'})
    }
    return action==='snapshot'?{...state(),...result}:state()
  }
  const browser=async req=>{
    if(busy||switching)throw Error('Browser is busy')
    busy=true
    try{return await run(req)}finally{busy=false}
  }
  browser.library=updateLibrary
  return browser
}
