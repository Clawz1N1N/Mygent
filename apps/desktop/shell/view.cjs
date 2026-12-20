const {ipcRenderer,contextBridge}=require('electron')
contextBridge.exposeInMainWorld('tabs',{
  run:(op,arg)=>ipcRenderer.invoke('tab',op,arg),
  changed:fn=>ipcRenderer.on('tabs',(_,list)=>fn(list)),
  found:fn=>ipcRenderer.on('found',(_,text)=>fn(text)),
  shortcut:fn=>ipcRenderer.on('shortcut',(_,key)=>fn(key)),
  frame:fn=>ipcRenderer.on('frame',(_,data)=>fn(data))
})
