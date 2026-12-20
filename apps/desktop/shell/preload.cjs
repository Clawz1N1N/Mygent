const {contextBridge,ipcRenderer}=require('electron')
ipcRenderer.on('mygent:browser-task',()=>window.dispatchEvent(new Event('mygent:browser-task')))
contextBridge.exposeInMainWorld('mygentDesktop',Object.freeze(Object.fromEntries(
  ['createProfile','progress','download','plugins','managePlugin','install','browser','github','update'].map(name=>[name,arg=>ipcRenderer.invoke('mygent:'+name,arg)])
)))
