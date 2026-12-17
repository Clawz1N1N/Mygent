const {ipcRenderer,contextBridge}=require('electron')
contextBridge.exposeInMainWorld('tabs',{
  run:(op,arg)=>ipcRenderer.invoke('tab',op,arg),
  changed:fn=>ipcRenderer.on('tabs',(_,list)=>fn(list)),
  frame:fn=>ipcRenderer.on('frame',(_,data)=>fn(data))
})
