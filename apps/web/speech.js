import {$,node,icon} from './ui.js'
import {installed,installModel,modelBytes,removeModel,starter,searchSpeech,speechDetails,modelList} from './speech-model.js'

const duration=30

async function decode(blob){
  if(!blob.size||blob.size>8*1024*1024)throw Error('Choose an audio file up to 8 MiB.')
  const context=new OfflineAudioContext(1,1,16000)
  const data=await context.decodeAudioData(await blob.arrayBuffer())
  if(data.duration>duration+1)throw Error('Choose a recording up to 30 seconds long.')
  return prepareSpeech(Array.from({length:data.numberOfChannels},(_,i)=>data.getChannelData(i)))
}

// Some USB interfaces carry speech only on the second input. Avoid phase
// cancellation and recover quiet speech without amplifying digital silence.
export function prepareSpeech(channels){
  let selected,peak=0
  for(const samples of channels){
    for(let i=0;i<Math.min(samples.length,duration*16000);i++){
      const amplitude=Math.abs(samples[i])
      if(Number.isFinite(amplitude)&&amplitude>peak){peak=amplitude;selected=samples}
    }
  }
  if(peak<0.00003)throw Error('The input is silent. Check mute or choose another microphone in Voice input.')
  const audio=selected.slice(0,duration*16000)
  const gain=Math.min(128,0.88/peak)
  for(let i=0;i<audio.length;i++)audio[i]=Number.isFinite(audio[i])?audio[i]*gain:0
  return audio
}

export function transcribe(audio,language,signal,model=starter){
  signal.throwIfAborted()
  const worker=new Worker(new URL('./speech-worker.js',import.meta.url),{type:'module'})
  let abort,timer
  return new Promise((resolve,reject)=>{
    abort=()=>reject(signal.reason)
    signal.addEventListener('abort',abort,{once:true})
    timer=setTimeout(()=>reject(Error('Transcription timed out. Try a shorter recording.')),120000)
    worker.onerror=e=>{e.preventDefault();reject(Error('Voice runtime unavailable. Check WebAssembly support.'))}
    worker.onmessage=({data})=>{
      if(data.error)reject(Error('Transcription failed. Check free memory and the installed voice model.'))
      else if(!data.text)reject(Error('No words detected. Please try again.'))
      else resolve(data.text)
    }
    worker.postMessage({audio,language,model},[audio.buffer])
  }).finally(()=>{
    clearTimeout(timer)
    signal.removeEventListener('abort',abort)
    worker.terminate()
  })
}

export function initSpeech(){
  const panel=$('voiceSettings'),mic=$('mic'),prompt=$('prompt')
  const tr=(en,ua)=>document.documentElement.lang==='uk'?ua:en
  const title=node('h3','Voice model')
  const description=node('p','Whisper · ONNX int8. Audio is transcribed on this device and never uploaded.')
  const manage=node('button','Download model','primary')
  const progress=node('progress')
  progress.max=modelBytes
  progress.hidden=true
  progress.setAttribute('aria-label','Voice model download')
  const report=node('small','Checking this device…')
  report.setAttribute('role','status')
  const label=node('label','Spoken language')
  const language=node('select')
  for(const [id,name] of [['','Detect automatically'],['uk','Ukrainian'],['en','English'],['pl','Polish'],['de','German'],['es','Spanish'],['fr','French'],['ru','Russian']])
    language.add(new Option(name,id))
  try{language.value=localStorage.getItem('mygent.speech.language')||''}catch{}
  language.onchange=()=>{try{localStorage.setItem('mygent.speech.language',language.value)}catch{}}
  label.append(language)
  const upload=node('input')
  upload.type='file'
  upload.accept='audio/*'
  upload.hidden=true
  const choose=node('button','Transcribe an audio file')
  choose.onclick=()=>upload.click()
  panel.append(title,description,manage,progress,report,label,choose,upload,
    node('small','Use the microphone in chat or choose a clip up to 30 seconds and 8 MiB. Review the text before sending.'))
  let selected=starter,models=[starter]
  const modelSelect=node('select'),modelLabel=node('label','Voice model on this device')
  modelLabel.append(modelSelect)
  label.after(modelLabel)
  const device=node('select'),deviceLabel=node('label','Microphone')
  deviceLabel.append(device)
  modelLabel.after(deviceLabel)
  async function devices(){
    const previous=device.value
    const list=(await navigator.mediaDevices?.enumerateDevices?.().catch(()=>[]))||[]
    device.replaceChildren(new Option(tr('System default','Системний'),''))
    let n=0
    for(const item of list)if(item.kind==='audioinput'&&item.deviceId&&item.deviceId!=='default')
      device.add(new Option(item.label||'Input '+(++n),item.deviceId))
    if([...device.options].some(o=>o.value===previous))device.value=previous
  }
  devices()
  navigator.mediaDevices?.addEventListener?.('devicechange',devices)
  const describe=m=>m.repo+' · '+Math.ceil(m.bytes/1048576)+' MiB'
  function options(){
    modelSelect.replaceChildren(...models.map(m=>new Option(describe(m)+' · '+m.revision.slice(0,7),m.revision)))
    modelSelect.value=selected.revision
  }
  function remember(){
    try{localStorage.setItem('mygent.speech.active',selected.revision)}catch{}
  }
  const status=node('div',null,'speechStatus row')
  const message=node('span')
  const meter=node('meter')
  meter.min=0
  meter.max=1
  meter.setAttribute('aria-label','Microphone level')
  meter.hidden=true
  message.setAttribute('role','status')
  const cancel=node('button','Cancel','push')
  cancel.type='button'
  status.append(message,meter,cancel)
  status.hidden=true
  prompt.after(status)
  let ready=false,download,session,recorder,loading=true
  const show=text=>{
    message.textContent=text
    status.hidden=!text
    cancel.textContent=session?'Cancel':'Dismiss'
  }
  const draw=()=>{
    const recording=recorder?.state==='recording'
    manage.disabled=!!session||loading
    modelSelect.disabled=!!session||loading||!!download
    device.disabled=!!session
    manage.textContent=download?tr('Cancel download','Скасувати завантаження'):ready?tr('Remove voice model','Видалити модель'):tr('Download model','Завантажити модель')
    manage.classList.toggle('primary',!download&&!ready)
    choose.disabled=!ready||!!session||!!download||loading
    language.disabled=!!session
    mic.dataset.recording=String(recording)
    mic.title=recording?'Stop and transcribe':session?'Cancel voice input':ready?'Dictate on this device':'Set up voice input'
    icon(mic,recording||session?'stop':'mic')
  }
  manage.disabled=choose.disabled=true
  async function selectModel(model){
    loading=true
    draw()
    try{
      const value=await installed(model.revision)
      selected=model
      ready=value
      options()
      remember()
      report.textContent=value?tr('Installed · available offline','Встановлено · доступно офлайн'):tr('Not installed','Не встановлено')
    }finally{loading=false;draw()}
  }
  modelSelect.onchange=()=>selectModel(models.find(m=>m.revision===modelSelect.value))
  modelList().then(list=>{
    models=list
    let active
    try{active=localStorage.getItem('mygent.speech.active')}catch{}
    return selectModel(list.find(m=>m.revision===active)||starter)
  }).catch(()=>{report.textContent='Voice input needs local storage. Allow IndexedDB and reload.'})
  manage.onclick=async()=>{
    if(download)return download.abort()
    if(ready&&!confirm('Remove '+selected.repo+' from this device?'))return
    try{
      if(ready){
        loading=true
        draw()
        await removeModel(selected.revision)
        models=await modelList()
        await selectModel(models[1]||starter)
        report.textContent='Voice model removed.'
      }else await downloadModel(starter)
    }catch(error){report.textContent=error.message}
    finally{loading=false;draw()}
  }
  async function downloadModel(model){
    if(session||loading||download)return
    download=new AbortController()
    draw()
    progress.max=model.bytes
    progress.value=0
    progress.hidden=false
    report.textContent='Downloading and verifying '+describe(model)
    try{
      await installModel(download.signal,n=>{progress.value=n},model)
      models=await modelList()
      await selectModel(model)
    }catch(error){
      report.textContent=download?.signal.aborted?'Download canceled.':
        error.name==='QuotaExceededError'?'Not enough free storage.':error.message
    }finally{download=null;progress.hidden=true;draw()}
  }
  const catalog=node('details')
  const search=node('input'),sort=node('select'),limit=node('select'),find=node('button','Search Hugging Face')
  search.type='search'
  search.placeholder='Whisper repository or keyword'
  search.setAttribute('aria-label','Search voice models')
  for(const [name,id] of [['Most downloads','downloads'],['Most likes','likes'],['Recently updated','lastModified']])sort.add(new Option(name,id))
  sort.setAttribute('aria-label','Sort voice models')
  for(const [name,id] of [['Any model size',''],['Tiny · ~39M','tiny'],['Base · ~74M','base'],['Small · ~244M','small'],['Medium · ~769M','medium'],['Large · ~1.55B','large']])limit.add(new Option(name,id))
  limit.setAttribute('aria-label','Whisper parameter family')
  const results=node('div'),more=node('button','More results'),notice=node('small')
  more.hidden=true
  notice.setAttribute('role','status')
  catalog.append(node('summary','Hugging Face · speech recognition'),node('small','Public Whisper models with merged int8 ONNX files. Parameter counts are approximate. Review the publisher and license before downloading.'),search,sort,limit,find,notice,results,more)
  panel.append(catalog)
  const states=()=>ready?tr('Installed · available offline','Встановлено · доступно офлайн'):tr('Not installed','Не встановлено')
  const labels=[
    [title,'Модель розпізнавання мовлення'],[description,'Whisper · ONNX int8. Аудіо розпізнається на цьому пристрої та не надсилається на сервер.'],
    [label,'Мова запису'],[choose,'Розпізнати аудіофайл'],[upload.nextElementSibling,'Запишіть звук у чаті або виберіть файл до 30 секунд і 8 МіБ. Перевірте текст перед надсиланням.'],
    [modelLabel,'Модель на пристрої'],[deviceLabel,'Мікрофон'],[find,'Шукати на Hugging Face'],[more,'Ще результати'],
    [catalog.firstChild,'Hugging Face · розпізнавання мовлення'],[catalog.children[1],'Публічні моделі Whisper з об’єднаними файлами ONNX int8. Кількість параметрів приблизна. Перевірте автора та ліцензію.']
  ].map(([el,ua])=>[el.firstChild,el.firstChild.nodeValue,ua])
  const localize=()=>{
    for(const [el,en,ua] of labels)el.nodeValue=tr(en,ua)
    const codes=['Автовизначення','Українська','Англійська','Польська','Німецька','Іспанська','Французька','Російська']
    for(const [select,names] of [[language,codes],[sort,['Найбільше завантажень','Найбільше вподобань','Нещодавно оновлені']],[limit,['Будь-який розмір']]]){
      names.forEach((name,i)=>{const opt=select.options[i];opt.dataset.en??=opt.text;opt.text=tr(opt.dataset.en,name)})
    }
    if(device.length)device.options[0].text=tr('System default','Системний')
    search.placeholder=tr('Whisper repository or keyword','Репозиторій Whisper або ключове слово')
    if(!loading&&!download)report.textContent=states()
    draw()
  }
  window.addEventListener('mygent:language',localize)
  localize()
  let request,next
  async function list(cursor){
    request?.abort()
    const {signal}=request=new AbortController()
    if(!cursor)results.replaceChildren()
    more.hidden=true
    notice.textContent='Searching…'
    try{
      const query=search.value.trim()||'whisper'
      const page=await searchSpeech({query:limit.value?query+'-'+limit.value:query,sort:sort.value,next:cursor,signal})
      signal.throwIfAborted()
      for(const entry of page.items){
        const row=node('div',null,'speechResult'),install=node('button','Check size')
        const info=node('small',entry.downloads+' downloads · '+entry.likes+' likes · '+(entry.lastModified||'').slice(0,10))
        const source=node('a',entry.repo)
        source.href='https://huggingface.co/'+entry.repo+'/tree/'+entry.revision
        source.target='_blank'
        source.rel='noopener noreferrer'
        row.append(source,info,install)
        results.append(row)
        let detail
        install.onclick=async()=>{
          if(session||loading||download){notice.textContent='Finish the active voice operation first.';return}
          install.disabled=true
          try{
            const found=models.find(m=>m.revision===entry.revision)
            if(found&&await installed(found.revision)){await selectModel(found);return}
            if(detail){await downloadModel(detail);return}
            detail=await speechDetails(entry,signal)
            info.textContent=describe(detail)+' · '+entry.revision.slice(0,10)
            install.textContent='Download and use'
          }catch(e){info.textContent=e.message}
          finally{install.disabled=false}
        }
      }
      next=page.next
      more.hidden=!next
      notice.textContent=results.childElementCount+' compatible file sets. Verify size and architecture before use.'
    }catch(error){if(!signal.aborted)notice.textContent=error.message}
  }
  more.onclick=()=>list(next)
  find.onclick=sort.onchange=limit.onchange=()=>list()
  search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();list()}}

  function stop(){
    session?.abort()
    if(recorder?.state==='recording')recorder.stop()
    show('')
  }
  cancel.onclick=stop
  window.addEventListener('pagehide',stop)
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&recorder?.state==='recording')stop()
  })
  $('composer').addEventListener('submit',event=>{
    if(!session)return
    event.preventDefault()
    event.stopImmediatePropagation()
    if(recorder?.state==='recording')recorder.stop()
  },true)
  function capture(signal){
    return captureInput(signal,{device,meter,show,devices,draw,onRecorder:r=>{recorder=r}})
  }
  async function start(file,field=prompt){
    if(session||!ready||loading||download||prompt.readOnly)return
    const {signal}=session=new AbortController()
    draw()
    show(file?'Reading audio…':'Waiting for microphone permission…')
    try{
      const audio=file?await decode(file):await capture(signal)
      signal.throwIfAborted()
      draw()
      show('Transcribing on this device…')
      const text=await transcribe(audio,language.value,signal,selected)
      signal.throwIfAborted()
      if(field!==prompt&&field.closest('[hidden]'))return
      const next=[field.value.trimEnd(),text].filter(Boolean).join(' ')
      if(prompt.readOnly||next.length>field.maxLength){
        show('Transcript: '+text)
        return
      }
      field.value=next
      field.dispatchEvent(new Event('input',{bubbles:true}))
      field.focus()
      show('')
    }catch(error){
      if(!signal.aborted)show(error.name==='NotAllowedError'?'Microphone denied. Allow access or choose an audio file in Voice input.':
        error.name==='NotFoundError'?'No microphone found. Try an audio file.':error.message)
    }finally{session=null;draw();cancel.textContent='Dismiss'}
  }
  upload.onchange=()=>{
    const file=upload.files[0]
    upload.value=''
    if(!file)return
    $('settings').close()
    start(file)
  }
  window.addEventListener('mygent:dictate-comment',e=>{
    const field=$('quoteComment')
    if(!field||e.detail?.field!==field||field.closest('[hidden]'))return
    if(recorder?.state==='recording')return recorder.stop()
    if(session)return stop()
    if(!ready||!navigator.mediaDevices?.getUserMedia){show('Set up Voice input in Settings first.');return}
    start(null,field)
  })
  mic.onclick=()=>{
    if(recorder?.state==='recording')return recorder.stop()
    if(session)return stop()
    if(prompt.readOnly)return
    if(!ready||!navigator.mediaDevices?.getUserMedia||!(globalThis.MediaRecorder||globalThis.AudioWorkletNode)){
      $('models').click()
      document.querySelector('[data-page="voice"]').click()
      if(ready)report.textContent='Microphone unavailable here. Choose an audio file instead.'
      return
    }
    start()
  }
}

async function captureInput(signal,{device={},meter={},show=()=>{},devices=()=>{},draw=()=>{},onRecorder}){
  let recorder
  signal.throwIfAborted()
  const constraints={noiseSuppression:false,echoCancellation:false,autoGainControl:true}
  if(device.value)constraints.deviceId={exact:device.value}
  // Start Web Audio inside the click gesture for browsers with autoplay rules.
  let context,stream,timer,source,tap
  const aborted=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
  try{
    if(globalThis.AudioContext&&globalThis.AudioWorkletNode){
      try{
        context=new AudioContext()
        context.resume().catch(()=>{})
      }catch{}
    }
    const permission=navigator.mediaDevices.getUserMedia({audio:constraints,video:false}).then(value=>{
      if(signal.aborted)value.getTracks().forEach(t=>t.stop())
      return value
    })
    stream=await Promise.race([permission,aborted])
    devices()
    signal.throwIfAborted()
    if(document.hidden)throw Error('Return to Mygent to record.')
    const chunks=[]
    if(context?.audioWorklet&&context.state==='running'){
      try{
        await context.audioWorklet.addModule(new URL('./speech-capture.js',import.meta.url))
        source=context.createMediaStreamSource(stream)
        tap=new AudioWorkletNode(context,'mygent-speech-input')
      }catch{tap=null}
    }
    signal.throwIfAborted()
    const recording=new Promise((resolve,reject)=>{
      if(tap){
        meter.hidden=false
        meter.value=0
        let length=0
        recorder={state:'recording',stop(){
          this.state='inactive'
          if(!length)return reject(Error('No audio frames. Hold the microphone open and try speaking again.'))
          const samples=new Float32Array(length)
          let position=0
          for(const block of chunks){samples.set(block,position);position+=block.length}
          resolve(samples)
        }}
        tap.port.onmessage=({data})=>{
          if(recorder?.state!=='recording')return
          let peak=0
          for(const value of data)peak=Math.max(peak,Math.abs(value))
          meter.value=Math.sqrt(peak)
          chunks.push(data)
          length+=data.length
          if(length>=context.sampleRate*duration)recorder.stop()
        }
        tap.onprocessorerror=()=>reject(Error('Audio input interrupted. Try another microphone.'))
        source.connect(tap).connect(context.destination)
      }else{
        if(!globalThis.MediaRecorder)return reject(Error('Recording unavailable here. Choose an audio file instead.'))
        recorder=new MediaRecorder(stream)
        const local=recorder
        local.ondataavailable=e=>chunks.push(e.data)
        local.onstop=()=>resolve(new Blob(chunks,{type:local.mimeType}))
        local.onerror=()=>reject(Error('Recording failed. Try an audio file.'))
        local.start()
      }
      stream.getAudioTracks()[0].onended=()=>reject(Error('Microphone disconnected. Choose another input.'))
      onRecorder(recorder)
      draw()
      let remaining=duration
      const update=()=>show('Listening · '+remaining+'s left · tap stop to transcribe')
      update()
      timer=setInterval(()=>{
        if(--remaining>0)update()
        else if(recorder.state==='recording')recorder.stop()
      },1000)
    })
    const data=await Promise.race([recording,aborted])
    if(data instanceof Blob)return decode(data)
    const target=new OfflineAudioContext(1,Math.ceil(data.length*16000/context.sampleRate),16000)
    const input=target.createBufferSource()
    input.buffer=target.createBuffer(1,data.length,context.sampleRate)
    input.buffer.copyToChannel(data,0)
    input.connect(target.destination)
    input.start()
    return target.startRendering().then(buffer=>prepareSpeech([buffer.getChannelData(0)]))
  }finally{
    clearInterval(timer)
    stream?.getTracks().forEach(track=>track.stop())
    tap?.disconnect()
    source?.disconnect()
    context?.close().catch(()=>{})
    meter.hidden=true
    onRecorder(null)
  }
}

// Shared with Rune Web. Only an explicit download may access Hugging Face.
// Capture returns text to the initiating draft, never a submit event.
let activeVoice
export function endRuneVoice(cancel=false){
  if(cancel||!activeVoice?.recorder)activeVoice?.abort.abort()
  const recorder=activeVoice?.recorder
  if(recorder?.state==='recording')recorder.stop()
}
export async function runeVoice(operation){
  if(activeVoice)throw Error('Voice input already active.')
  const abort=new AbortController()
  const {signal}=abort
  const job=activeVoice={abort}
  const cancel=()=>endRuneVoice(true)
  const hide=()=>{if(document.hidden)cancel()}
  window.addEventListener('pagehide',cancel)
  document.addEventListener('visibilitychange',hide)
  try{
    let revision,language
    try{
      revision=localStorage.getItem('mygent.speech.active')
      language=localStorage.getItem('mygent.speech.language')
    }catch{}
    const models=await modelList()
    let model=models.find(m=>m.revision===revision)||starter
    let ready=await installed(model.revision)
    if(!ready&&operation==='install'){
      model=starter
      if(!await installed(model.revision))await installModel(signal)
      try{localStorage.setItem('mygent.speech.active',model.revision)}catch{}
      ready=true
    }
    signal.throwIfAborted()
    if(operation==='status'||operation==='install')return ready?model.repo:''
    if(operation!=='record'||!ready)throw Error('Install a voice model first.')
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Microphone unavailable. Use a secure context.')
    const audio=await captureInput(signal,{onRecorder:r=>{job.recorder=r}})
    signal.throwIfAborted()
    return await transcribe(audio,language||'',signal,model)
  }finally{
    window.removeEventListener('pagehide',cancel)
    document.removeEventListener('visibilitychange',hide)
    activeVoice=undefined
  }
}
