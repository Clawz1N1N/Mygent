import {$} from './ui.js'
if(document.documentElement.hasAttribute('data-direct'))import('./direct.js').then(m=>m.discover()).catch(()=>{})

const dialog=$('catalogDialog')
let catalog
$('openCatalog').onclick=async()=>{
  document.body.classList.remove('open')
  if(!dialog.open)dialog.showModal()
  if(catalog)return
  const root=$('catalogRoot')
  root.textContent='Відкриваємо локальний каталог…'
  try{
    const {mountCatalog}=await import('./catalog.js')
    root.replaceChildren()
    await mountCatalog(root)
    catalog=true
  }catch(error){root.textContent='Каталог недоступний. '+error.message}
}
window.addEventListener('mygent:model-installed',()=>dialog.close())
const offline=$('offlineState')
function offlineReady(){
  offline.dataset.ready='true'
  offline.textContent=navigator.onLine?'Застосунок доступний офлайн':'Автономний режим'
}
if(/Mygent(Android|IOS)/.test(navigator.userAgent)){
  offlineReady()
}else if('serviceWorker' in navigator){
  offline.textContent='Підготовка офлайн…'
  navigator.serviceWorker.ready.then(offlineReady)
}
for(const event of ['online','offline'])addEventListener(event,()=>{
  if(offline.dataset.ready==='true')offlineReady()
})
