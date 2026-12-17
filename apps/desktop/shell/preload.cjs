const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('mygentDesktop',Object.freeze(Object.fromEntries(
  ['plugins','install','browser','github','update'].map(name=>[name,arg=>ipcRenderer.invoke('mygent:'+name,arg)])
)))
