import {actionLabels} from './action-labels.js'
import {$} from './ui.js'

const msg=(en,uk)=>document.documentElement.lang==='uk'?uk:en
const releases='https://github.com/Clawz1N1N/Mygent/releases'

const api='https://api.github.com/repos/Clawz1N1N/Mygent/releases?per_page=50'
const parseVersion=v=>typeof v==='string'&&/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(v)?v.split('.').map(Number):null
export function selectRelease(list,current,asset){
  let best=parseVersion(current),result={available:false,current,asset}
  if(!best||!Array.isArray(list))throw Error('Invalid release metadata')
  for(const row of list){
    if(row?.draft!==false||row.prerelease!==false||typeof row.tag_name!=='string'||!row.tag_name.startsWith('v')||!Array.isArray(row.assets))continue
    const version=row.tag_name.slice(1),next=parseVersion(version)
    if(!next||(next.map((n,i)=>n-best[i]).find(Boolean)??0)<=0)continue
    const matches=row.assets.filter(a=>a?.name===asset&&a.state==='uploaded')
    if(matches.length!==1)continue
    const {size,digest}=matches[0]
    if(!Number.isSafeInteger(size)||size<=0||size>(asset.endsWith('.apk')?128:512)*1048576||
      typeof digest!=='string'||!/^sha256:[0-9a-f]{64}$/.test(digest))continue
    best=next
    result={available:true,current,version,asset,size,digest:digest.slice(7),notes:typeof row.body==='string'?row.body.slice(0,8000):''}
  }
  return result
}
async function releaseFor(current,asset){
  const response=await fetch(api,{cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)})
  if(!response.ok)throw Error('GitHub Releases · HTTP '+response.status)
  const text=await response.text()
  if(text.length>4194304)throw Error('Oversized release list')
  return selectRelease(JSON.parse(text),current,asset)
}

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
  const native=(window.mygentDesktop?.update||document.documentElement.hasAttribute('data-desktop-host'))&&location.hostname==='127.0.0.1'
  const current=()=>msg('You have the current version.','Установлено актуальну версію.')
  const releasesLabel=()=>msg('Open releases','Відкрити випуски')
  const reminder=$('updateReminder'),dialog=$('releaseDialog'),install=$('releaseInstall')
  let pending,busy=false
  function announce(info){
    pending=info
    if(!reminder)return
    reminder.hidden=!info
    if(!info)return
    reminder.querySelector('span').textContent=msg('Update available','Є оновлення')+(info.version?' · '+info.version:'')
    $('releaseTitle').textContent=info.version?'Mygent '+info.version:msg('Update Mygent','Оновити Mygent')
    $('releaseChanges').textContent=msg('What’s new','Що нового')
    $('releaseFile').textContent=[info.asset,info.size&&Math.ceil(info.size/1048576)+' MiB'].filter(Boolean).join(' · ')
    $('releaseNotes').textContent=info.notes||msg('No release notes provided.','Опис випуску відсутній.')
    $('releaseProgress').textContent=''
    install.textContent=apply.textContent
    install.hidden=false
  }
  if(reminder){
    reminder.onclick=()=>{if(pending&&!busy)dialog.showModal()}
    install.onclick=()=>apply.click()
  }
  function label(){
    check.textContent=actionLabels().update
    if(pending)announce(pending)
  }
  label()
  window.addEventListener('mygent:language',label)
  async function run(fn){
    if(busy)return
    const progress=$('releaseProgress')
    if(!idle()){
      status.textContent=msg('Finish active tasks first.','Спочатку завершіть активні завдання.')
      if(dialog?.open)progress.textContent=status.textContent
      return
    }
    busy=true
    check.disabled=apply.disabled=true
    if(install)install.disabled=true
    status.textContent=msg('Checking for updates…','Перевіряю оновлення…')
    try{await fn()}catch(error){status.textContent=msg('Update unavailable. ','Оновлення недоступне. ')+error.message}
    finally{
      busy=check.disabled=apply.disabled=false
      if(install)install.disabled=false
      if(dialog?.open)progress.textContent=status.textContent
    }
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
    if(!candidate){announce(null);apply.hidden=true;status.textContent=current();return}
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
    announce({asset:'Mygent Web',notes:status.textContent})
  }
  async function discover(){
    let info
    if(android||ios){
      const version=ios?await ios.postMessage({op:'updateInfo'}):JSON.parse(window.MygentAndroid.device('{"op":"updateInfo"}'))
      info=await releaseFor(version.current,ios?'Mygent-ios-unsigned.ipa':'Mygent-android-debug.apk')
    }else{
      info=await desktop({})
      if(['Flatpak','AppImage'].includes(info.manual)){
        if(!['x86_64','aarch64'].includes(info.arch))throw Error('Unsupported architecture')
        const cpu=info.arch==='aarch64'?'arm64':'x64'
        const name='Mygent-linux-'+cpu+'.'+(info.manual==='Flatpak'?'flatpak':'AppImage')
        info={...await releaseFor(info.current,name),manual:info.manual}
      }
    }
    if(info.current&&$('appVersion'))$('appVersion').textContent='Mygent '+info.current
    if(!info.available){
      announce(null)
      apply.hidden=true
      status.textContent=msg('No newer compatible package was found.','Новішого сумісного пакета не знайдено.')
      return
    }
    const mac=info.asset.endsWith('.dmg'),msi=info.asset.endsWith('.msi')
    status.textContent=info.asset+' · '+info.version+' · SHA-256 '+info.digest
    const title=ios||info.manual?releasesLabel():mac?msg('Download DMG and show in Finder','Завантажити DMG й показати у Finder'):
      msi?msg('Download MSI and show in Explorer','Завантажити MSI й показати у Провіднику'):msg('Install update','Установити оновлення')
    offer(title,async()=>{
      save()
      if(info.manual){
        const url=releases+'/tag/v'+info.version
        if(window.mygentDesktop?.github)await window.mygentDesktop.github(url)
        else window.open(url,'_blank','noopener,noreferrer')
        status.textContent=msg('Quit Mygent and update using ','Закрийте Mygent та оновіть через ')+info.asset
        return
      }
      if(android||ios){
        const request={op:'update',version:info.version,digest:info.digest}
        const result=ios?await ios.postMessage(request):JSON.parse(window.MygentAndroid.device(JSON.stringify(request)))
        if(result?.error)throw Error(result.error)
        status.textContent=ios?msg('Sign and install using your original installation method.','Підпишіть і встановіть тим самим способом.'):msg('Follow the Android update dialog.','Дотримуйтесь підказок Android.')
        return
      }
      status.textContent=msg('Downloading and verifying…','Завантажую та перевіряю…')
      if(dialog?.open)$('releaseProgress').textContent=status.textContent
      const result=await desktop({version:info.version,digest:info.digest})
      if((mac||msi)&&result.downloaded){
        status.textContent=(msi?msg('Verified in Downloads. Quit Mygent and run the MSI wizard.','Пакет перевірено. Закрийте Mygent і запустіть MSI із Завантажень.'):
          msg('Verified in Downloads. Quit Mygent and install the DMG manually. The binary is ad-hoc signed without Apple notarization.',
          'Образ перевірено. Закрийте Mygent та встановіть DMG із Завантажень. Програма має локальний підпис без нотаризації Apple.'))+' · '+result.file
      }else{
        if(!result.installed)throw Error('Installation incomplete')
        status.textContent=msg('Restart Mygent to finish updating.','Перезапустіть Mygent, щоб завершити оновлення.')
      }
      announce(null)
      apply.hidden=true
      if(install)install.hidden=true
    })
    announce(info)
  }
  const packaged=native||android||ios
  check.onclick=()=>run(async()=>{
    if(!packaged)return shell()
    await discover()
    if(pending&&dialog)dialog.showModal()
  })
  if(!reminder)return
  // Startup only reads metadata. The local development server never phones home.
  if(android||ios||native&&(window.mygentDesktop?.update||document.documentElement.hasAttribute('data-flatpak'))){
    run(discover)
  }else if(!packaged&&navigator.serviceWorker?.controller){
    navigator.serviceWorker.getRegistration().then(reg=>{
      if(!reg||reg.scope!==new URL('./',location.href).href)return
      const notify=()=>{if(reg.waiting&&!busy)run(shell)}
      reg.addEventListener('updatefound',()=>reg.installing?.addEventListener('statechange',notify))
      notify()
    }).catch(()=>{})
  }
}
