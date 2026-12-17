import {actionLabels} from './action-labels.js'
import {$} from './ui.js'

const msg=(en,uk)=>document.documentElement.lang==='uk'?uk:en
const releases='https://github.com/Clawz1N1N/Mygent/releases/latest'

async function desktop(body){
  if(window.mygentDesktop){
    const result=await window.mygentDesktop.update(body)
    if(result.error)throw Error(result.error)
    return result
  }
  const response=await fetch('/update',{method:'POST',redirect:'error',credentials:'omit',
    cache:'no-store',headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(180000)})
  const result=await response.json()
  if(!response.ok||result.error)throw Error(result.error||'Update unavailable')
  return result
}

export function waitForWorker(worker,states,ms=90000){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>done(false),ms)
    function done(ok){
      clearTimeout(timer)
      worker.removeEventListener('statechange',changed)
      if(ok)resolve(worker)
      else reject(Error(msg('Update did not finish. Try again.','Оновлення не завершилось. Повторіть спробу.')))
    }
    function changed(){
      if(states.includes(worker.state))done(true)
      else if(worker.state==='redundant')done(false)
    }
    worker.addEventListener('statechange',changed)
    changed()
  })
}

export function initUpdates({idle,save}){
  const check=$('checkUpdate'),apply=$('applyUpdate'),status=$('updateStatus')
  const android=location.hostname==='appassets.androidplatform.net'&&window.MygentAndroid?.device
  const ios=location.protocol==='mygent:'&&window.webkit?.messageHandlers?.mygentDevice
  const native=document.documentElement.hasAttribute('data-desktop-host')&&location.hostname==='127.0.0.1'
  const current=()=>msg('You have the current version.','Установлено актуальну версію.')
  const releasesLabel=()=>msg('Open releases','Відкрити випуски')
  function label(){
    check.textContent=ios?releasesLabel():actionLabels().update
  }
  label()
  window.addEventListener('mygent:language',label)
  async function run(fn){
    if(!idle()){status.textContent=msg('Finish active tasks first.','Спочатку завершіть активні завдання.');return}
    check.disabled=apply.disabled=true
    apply.hidden=true
    status.textContent=msg('Checking for updates…','Перевіряю оновлення…')
    try{await fn()}catch(error){status.textContent=msg('Update unavailable. ','Оновлення недоступне. ')+error.message}
    finally{check.disabled=apply.disabled=false}
  }
  function offer(text,action){
    apply.textContent=text
    apply.hidden=false
    apply.onclick=()=>run(action)
  }
  async function shell(){
    const sw=navigator.serviceWorker
    const reg=await sw?.getRegistration()
    if(!reg||reg.scope!==new URL('./',location.href).href){
      status.textContent=msg('This host is updated separately.','Цей клієнт оновлюється окремо.')
      offer(releasesLabel(),()=>{window.open(releases,'_blank','noopener,noreferrer');status.textContent='GitHub Releases'})
      return
    }
    if(!reg.waiting)await reg.update()
    const candidate=reg.waiting||reg.installing
    if(!candidate){status.textContent=current();return}
    status.textContent=msg('Preparing offline files…','Готую офлайн-файли…')
    await waitForWorker(candidate,['installed','activating','activated'])
    status.textContent=msg('Update ready. Reloading ends live connections and clears temporary keys.','Оновлення готове. Перезавантаження закриє підключення й очистить тимчасові ключі.')
    offer(msg('Update and reload','Оновити й перезавантажити'),async()=>{
      save()
      status.textContent=msg('Applying update…','Застосовую оновлення…')
      if(candidate.state==='installed')candidate.postMessage({type:'mygent-activate-update'})
      await waitForWorker(candidate,['activated'],15000)
      location.reload()
    })
  }
  check.onclick=()=>run(async()=>{
    if(android||ios){
      const result=ios?await ios.postMessage({op:'update'}):JSON.parse(window.MygentAndroid.device('{"op":"update"}'))
      if(result?.error)throw Error(result.error)
      status.textContent=ios?msg('Install signed builds using your original installation method.','Встановіть підписану збірку тим самим способом, що й попередню.'):msg('Follow the Android update dialog.','Дотримуйтесь підказок Android.')
      return
    }
    if(!native)return shell()
    const info=await desktop({})
    if(['Flatpak','AppImage'].includes(info.manual)){
      const cpu=info.arch==='aarch64'?'arm64':'x64'
      const name='Mygent-linux-'+cpu+'.'+(info.manual==='Flatpak'?'flatpak':'AppImage')
      const hint=info.manual==='Flatpak'?
        msg('Quit Mygent and install the new bundle with Flatpak.','Закрийте Mygent та встановіть новий пакет через Flatpak.'):
        msg('Quit Mygent, replace the AppImage and restore its execute permission.','Закрийте Mygent, замініть AppImage й поверніть дозвіл на виконання.')
      const message=info.current+' · '+name+' · '+hint
      status.textContent=message
      offer(releasesLabel(),()=>{window.open(releases,'_blank','noopener,noreferrer');status.textContent=message})
      return
    }
    if(!info.available){status.textContent=current();return}
    const mac=info.asset.endsWith('.dmg')
    status.textContent=info.asset+' · '+info.version+' · SHA-256 '+info.digest
    offer(mac?msg('Download DMG and show in Finder','Завантажити DMG й показати у Finder'):msg('Install update','Установити оновлення'),async()=>{
      save()
      status.textContent=msg('Downloading and verifying…','Завантажую та перевіряю…')
      const result=await desktop({version:info.version,digest:info.digest})
      if(mac&&result.downloaded){
        status.textContent=msg('Verified in Downloads. Quit Mygent, open the DMG and copy the Mygent folder manually. The binary is ad-hoc signed and lacks Apple notarization.',
          'Образ перевірено й збережено в Завантаженнях. Закрийте Mygent, відкрийте DMG та вручну скопіюйте папку Mygent. Програма має локальний підпис без нотаризації Apple.')+' · '+result.file
        return
      }
      if(!result.installed)throw Error('Installation incomplete')
      status.textContent=msg('Restart Mygent to finish updating.','Перезапустіть Mygent, щоб завершити оновлення.')
    })
  })
}
