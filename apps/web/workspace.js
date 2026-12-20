import {$} from './ui.js'
if(document.documentElement.hasAttribute('data-direct'))import('./direct.js').then(m=>m.discover()).catch(()=>{})

const dialog=$('catalogDialog')
let catalog
$('openCatalog').onclick=async()=>{
  document.body.classList.remove('open')
  if(!dialog.open)dialog.showModal()
  if(catalog)return
  const root=$('catalogRoot')
  root.textContent='Opening catalog…'
  try{
    const {mountCatalog}=await import('./catalog.js')
    root.replaceChildren()
    await mountCatalog(root)
    catalog=true
  }catch(error){root.textContent='Catalog unavailable. '+error.message}
}
for(const evt of ['mygent:model-installed','mygent:dispatcher-model'])addEventListener(evt,()=>{dialog.close();$('settings').close()})
const offline=$('offlineState')
function offlineReady(){
  offline.dataset.ready='true'
  offline.textContent=document.documentElement.lang==='uk'?(navigator.onLine?'Доступно офлайн':'Без мережі'):(navigator.onLine?'Ready offline':'Offline')
}
if(/Mygent(Android|IOS)/.test(navigator.userAgent)){
  offlineReady()
}else if('serviceWorker' in navigator){
  offline.textContent=document.documentElement.lang==='uk'?'Підготовка офлайн-доступу…':'Preparing offline access…'
  navigator.serviceWorker.ready.then(offlineReady)
}
for(const event of ['online','offline'])addEventListener(event,()=>{
  if(offline.dataset.ready==='true')offlineReady()
})
addEventListener('mygent:language',()=>{
  if(offline.dataset.ready==='true')offlineReady()
  else if('serviceWorker' in navigator)offline.textContent=document.documentElement.lang==='uk'?'Підготовка офлайн-доступу…':'Preparing offline access…'
})
