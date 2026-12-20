const {contextBridge,ipcRenderer}=require('electron')
ipcRenderer.on('mygent:browser-task',()=>window.dispatchEvent(new Event('mygent:browser-task')))
ipcRenderer.on('mygent:browser-library',()=>window.dispatchEvent(new Event('mygent:browser-library')))
contextBridge.exposeInMainWorld('mygentDesktop',Object.freeze(Object.fromEntries(
  ['createProfile','progress','download','plugins','managePlugin','install','browser','browserLibrary','github','update'].map(name=>[name,arg=>ipcRenderer.invoke('mygent:'+name,arg)])
)))
