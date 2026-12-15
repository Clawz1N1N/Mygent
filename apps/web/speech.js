import {$,node,icon} from './ui.js'
import {installed,installModel,modelBytes,removeModel} from './speech-model.js'

const duration=30

async function decode(blob){
  if(!blob.size||blob.size>8*1024*1024)throw Error('Choose an audio file up to 8 MiB.')
  const context=new OfflineAudioContext(1,1,16000)
  const data=await context.decodeAudioData(await blob.arrayBuffer())
  if(data.duration>duration+1)throw Error('Choose a recording up to 30 seconds long.')
  const audio=data.getChannelData(0).slice(0,duration*16000)
  if(!audio.some(x=>Math.abs(x)>0.003))throw Error('No sound detected. Check the microphone.')
  return audio
}

export function transcribe(audio,language,signal){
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
    worker.postMessage({audio,language},[audio.buffer])
  }).finally(()=>{
    clearTimeout(timer)
    signal.removeEventListener('abort',abort)
    worker.terminate()
  })
}

export function initSpeech(){
  const panel=$('voiceSettings'),mic=$('mic'),prompt=$('prompt')
  const title=node('h3','Whisper Tiny')
  const description=node('p','Multilingual · 42 MiB · ONNX int8. Download once from Hugging Face. Audio is transcribed on this device and never uploaded.')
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
  const status=node('div',null,'speechStatus row')
  const message=node('span')
  message.setAttribute('role','status')
  const cancel=node('button','Cancel','push')
  cancel.type='button'
  status.append(message,cancel)
  status.hidden=true
  prompt.after(status)
  let ready=false,download,session,recorder
  const show=text=>{
    message.textContent=text
    status.hidden=!text
    cancel.textContent=session?'Cancel':'Dismiss'
  }
  const draw=()=>{
    const recording=recorder?.state==='recording'
    manage.disabled=!!session
    manage.textContent=download?'Cancel download':ready?'Remove voice model':'Download model'
    manage.classList.toggle('primary',!download&&!ready)
    choose.disabled=!ready||!!session||!!download
    language.disabled=!!session
    mic.dataset.recording=String(recording)
    mic.title=recording?'Stop and transcribe':session?'Cancel voice input':ready?'Dictate on this device':'Set up voice input'
    icon(mic,recording||session?'stop':'mic')
  }
  manage.disabled=choose.disabled=true
  installed().then(value=>{
    ready=value
    report.textContent=value?'Installed · available offline':'Not installed'
    draw()
  }).catch(()=>{report.textContent='Voice input needs local storage. Allow IndexedDB and reload.'})
  manage.onclick=async()=>{
    if(download)return download.abort()
    if(ready&&!confirm('Remove Whisper Tiny from this device?'))return
    try{
      if(ready){
        manage.disabled=true
        await removeModel()
        ready=false
        report.textContent='Voice model removed.'
      }else{
        download=new AbortController()
        draw()
        progress.value=0
        progress.hidden=false
        report.textContent='Downloading and verifying…'
        await installModel(download.signal,n=>{progress.value=n})
        ready=true
        report.textContent='Installed · available offline'
      }
    }catch(error){
      report.textContent=download?.signal.aborted?'Download canceled.':
        error.name==='QuotaExceededError'?'Not enough free storage.':error.message
    }finally{download=null;progress.hidden=true;draw()}
  }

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
  async function capture(signal){
    const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false})
    let timer
    try{
      signal.throwIfAborted()
      if(document.hidden)throw Error('Return to Mygent to record.')
      const chunks=[]
      recorder=new MediaRecorder(stream)
      return await new Promise((resolve,reject)=>{
        recorder.ondataavailable=e=>chunks.push(e.data)
        recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType}))
        recorder.onerror=()=>reject(Error('Recording failed. Try an audio file.'))
        recorder.start()
        draw()
        let remaining=duration
        const update=()=>show('Listening · '+remaining+'s left · tap stop to transcribe')
        update()
        timer=setInterval(()=>{
          if(--remaining>0)update()
          else if(recorder.state==='recording')recorder.stop()
        },1000)
      })
    }finally{
      clearInterval(timer)
      stream.getTracks().forEach(track=>track.stop())
      recorder=null
    }
  }
  async function start(file){
    if(session||!ready||prompt.readOnly)return
    const {signal}=session=new AbortController()
    draw()
    show(file?'Reading audio…':'Waiting for microphone permission…')
    try{
      const blob=file||await capture(signal)
      signal.throwIfAborted()
      draw()
      show('Transcribing on this device…')
      const text=await transcribe(await decode(blob),language.value,signal)
      signal.throwIfAborted()
      const next=[prompt.value.trimEnd(),text].filter(Boolean).join(' ')
      if(prompt.readOnly||next.length>prompt.maxLength){
        show('Transcript: '+text)
        return
      }
      prompt.value=next
      prompt.dispatchEvent(new Event('input',{bubbles:true}))
      prompt.focus()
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
  mic.onclick=()=>{
    if(recorder?.state==='recording')return recorder.stop()
    if(session)return stop()
    if(prompt.readOnly)return
    if(!ready||!navigator.mediaDevices?.getUserMedia||!globalThis.MediaRecorder){
      $('models').click()
      document.querySelector('[data-page="voice"]').click()
      if(ready)report.textContent='Microphone unavailable here. Choose an audio file instead.'
      return
    }
    start()
  }
}
