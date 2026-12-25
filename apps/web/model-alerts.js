const labels={
  en:['Model switched','Play a sound when the model changes'],
  uk:['Модель змінено','Звук під час зміни моделі'],
  es:['Modelo cambiado','Sonido al cambiar de modelo'],
  fr:['Modèle changé','Son au changement de modèle'],
  de:['Modell gewechselt','Ton bei Modellwechsel'],
  it:['Modello cambiato','Suono al cambio di modello'],
  pt:['Modelo alterado','Som ao trocar de modelo'],
  pl:['Zmieniono model','Dźwięk przy zmianie modelu'],
  nl:['Model gewijzigd','Geluid bij modelwijziging'],
  tr:['Model değişti','Model değiştiğinde ses çal'],
  ru:['Модель изменена','Звук при смене модели'],
  zh:['已切换模型','切换模型时播放提示音'],
  yue:['已切換模型','切換模型時播放提示音'],
  wuu:['已切换模型','切换模型时播放提示音'],
  ja:['モデルを切り替えました','モデルの切り替え時に音を鳴らす'],
  ko:['모델 변경됨','모델 변경 시 소리 재생'],
  ar:['تم تغيير النموذج','تشغيل صوت عند تغيير النموذج'],
  hi:['मॉडल बदल गया','मॉडल बदलने पर ध्वनि बजाएँ'],
  bn:['মডেল পরিবর্তিত হয়েছে','মডেল পরিবর্তনে শব্দ বাজান'],
  id:['Model berubah','Putar suara saat model berubah'],
  vi:['Đã đổi mô hình','Phát âm thanh khi đổi mô hình'],
  fa:['مدل تغییر کرد','پخش صدا هنگام تغییر مدل'],
  he:['המודל הוחלף','השמעת צליל בעת החלפת מודל'],
  pa:['ਮਾਡਲ ਬਦਲਿਆ ਗਿਆ','ਮਾਡਲ ਬਦਲਣ ’ਤੇ ਆਵਾਜ਼ ਚਲਾਓ'],
  mr:['मॉडेल बदलले','मॉडेल बदलल्यावर आवाज वाजवा'],
  te:['మోడల్ మారింది','మోడల్ మారినప్పుడు శబ్దం చేయి'],
  ta:['மாதிரி மாற்றப்பட்டது','மாதிரி மாறும்போது ஒலி எழுப்பு'],
  ur:['ماڈل تبدیل ہو گیا','ماڈل بدلنے پر آواز چلائیں'],
  jv:['Modhèl diganti','Unèkaké swara nalika modhèl ganti']
}
const strings=()=>labels[document.documentElement.lang]||labels.en
const soundKey='mygent.modelSound'

function soundSettings(toggle){
  const panel=document.createElement('details'),summary=document.createElement('summary')
  const uk=document.documentElement.lang==='uk'
  summary.textContent=uk?'Звуки чату':'Chat sounds'
  panel.append(summary)
  const controls={}
  function field(row,key,type,label,min,max,value){
    const wrap=document.createElement('label'),input=document.createElement('input')
    wrap.className='row'
    Object.assign(input,{type,min,max,value,checked:true,id:key})
    try{
      const v=localStorage.getItem('mygent.'+key)
      if(type==='checkbox')input.checked=v!=='off'
      else if(v!==null&&Number(v)>=min&&Number(v)<=max)input.value=v
    }catch{}
    wrap.append(input,label)
    input.onchange=()=>{
      if(type!=='checkbox'&&!input.checkValidity())input.value=value
      try{localStorage.setItem('mygent.'+key,type==='checkbox'?input.checked?'on':'off':input.value)}catch{}
      window.dispatchEvent(new Event('mygent:interval'))
    }
    row.append(wrap)
    return input
  }
  for(const [kind,name,ua] of [['question','Question','Запитання'],['final','Completed','Завершено'],['error','Error','Помилка'],['switch','Model change','Зміна моделі']]){
    const row=document.createElement('div')
    const enabled=kind==='switch'?toggle:field(row,kind+'Sound','checkbox',uk?ua:name)
    if(kind==='switch')row.append(toggle.parentElement)
    const volume=field(row,kind+'Volume','range',uk?'Гучність':'Volume',0,100,55)
    const interval=field(row,kind+'Interval','number',kind==='question'?(uk?'Повтор, сек (0 — один раз)':'Repeat seconds (0 once)'):(uk?'Мін. пауза, сек':'Min. gap in seconds'),0,86400,kind==='question'?10:0)
    panel.append(row)
    controls[kind]={enabled,volume,interval}
  }
  document.getElementById('draftSettings')?.before(panel)
  return controls
}

function chime(toggle){
  const settings=soundSettings(toggle)
  const last={}
  let context,idle
  function release(){
    clearTimeout(idle)
    context?.close().catch(()=>{})
    context=undefined
  }
  function activate(){
    if(document.getElementById("muteChat")?.checked)return
    try{
      const Audio=window.AudioContext||window.webkitAudioContext
      if(!Audio)return
      context??=new Audio()
      if(context.state!=='running')context.resume().catch(()=>{})
      clearTimeout(idle)
      idle=setTimeout(()=>context?.suspend().catch(()=>{}),700)
      return context
    }catch{} // A restricted WebView can still show the visual alert.
  }
  // Browsers can require activation during a gesture, before the network
  // request. Keep a single suspended context for later automatic handoffs.
  function prime(event){
    if(event.isTrusted&&event.target.closest?.('#composer,#workboard,#settings,#account')&&
       (!context||context.state==='interrupted'))activate()
  }
  for(const event of ['pointerup','keydown'])document.addEventListener(event,prime,true)
  window.addEventListener('pagehide',release)
  toggle.onchange=()=>{
    try{localStorage.setItem(soundKey,toggle.checked?'on':'off')}catch{}
    if(!toggle.checked)release()
  }
  return (kind='switch')=>{
    if(!Object.hasOwn(settings,kind))return
    const {enabled,volume,interval}=settings[kind]
    if(!enabled.checked||!Number(volume.value))return
    const now=performance.now()
    if(now-last[kind]<Math.max(350,kind==='question'?0:Number(interval.value)*1000))return
    const audio=activate()
    if(!audio||audio.state==='closed')return
    last[kind]=now
    const start=audio.currentTime
    const tones={switch:[587.33,880],question:[523.25,659.25],error:[392,293.66],final:[523.25,659.25,783.99]}
    for(const [i,frequency] of tones[kind].entries()){
      const offset=i*.085
      const tone=audio.createOscillator(),gain=audio.createGain(),at=start+offset
      tone.frequency.value=frequency
      gain.gain.setValueAtTime(0,at)
      gain.gain.linearRampToValueAtTime(.0008*volume.value,at+.012)
      gain.gain.exponentialRampToValueAtTime(.0001,at+.19)
      tone.connect(gain).connect(audio.destination)
      tone.start(at)
      tone.stop(at+.2)
    }
  }
}

export function mountModelAlerts(profiles){
  const styles=document.createElement('link')
  styles.rel='stylesheet'
  styles.href='./model-alerts.css'
  document.head.append(styles)
  const label=document.createElement('label'),toggle=document.createElement('input'),caption=document.createElement('span')
  label.className='row'
  toggle.id='modelSound'
  toggle.type='checkbox'
  toggle.checked=true
  try{toggle.checked=localStorage.getItem(soundKey)!=='off'}catch{}
  const translate=()=>{caption.textContent=strings()[1]}
  translate()
  window.addEventListener('mygent:language',translate)
  label.append(toggle,caption)
  document.getElementById('draftSettings')?.before(label)
  const play=chime(toggle)
  window.addEventListener("mygent:tone",e=>play(e.detail))
  const list=document.createElement('div')
  list.id='modelAlerts'
  list.setAttribute('role','status')
  list.setAttribute('aria-atomic','false')
  if(list.showPopover)list.popover='manual'
  document.body.append(list)
  function announce(previous,next,worker){
    if(!previous||!next||previous.key===next.key)return
    const notice=document.createElement('div'),title=document.createElement('strong'),route=document.createElement('span')
    title.textContent=strings()[0]+(worker?' · #'+worker.number:'')
    route.dir='ltr'
    route.textContent=previous.name+' → '+next.name
    notice.append(title,route)
    if(list.childElementCount>=3)list.firstChild.remove()
    list.append(notice)
    if(list.showPopover&&!list.matches(':popover-open'))list.showPopover()
    setTimeout(()=>{
      notice.remove()
      if(!list.childElementCount)list.hidePopover?.()
    },3800)
    play()
  }

  // Snapshot only identifiers and the display model. A profile can be
  // edited in place and its nickname can contain a private email address.
  function snapshot(account){
    if(!account)return
    const number=profiles().findIndex(a=>a.id===account.id)+1
    return {key:JSON.stringify([account.id,account.provider,account.model]),
      name:'#'+number+' '+(account.modelLabel||account.model||account.provider)}
  }
  const lanes=new WeakMap()
  let selected,active
  const byId=id=>snapshot(profiles().find(a=>a.id===id))
  window.addEventListener('mygent:model-in-use',({detail:{id,worker}})=>{
    const next=byId(id)
    if(!next)return
    const previous=worker?lanes.get(worker)||byId(worker.initial):active
    if(worker)lanes.set(worker,next)
    else active=next
    announce(previous,next,worker)
  })
  return account=>{
    const next=snapshot(account)
    if(selected?.key===next?.key)return
    const previous=selected
    selected=active=next
    announce(previous,next)
  }
}
