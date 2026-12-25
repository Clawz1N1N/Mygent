import {activity,endActivity} from './activity.js'
import {uid} from './store.js'
import {node,icon} from './ui.js'
import {captureDelay,describe,localBatch,visualPlan,instructions,validateActions} from './control-core.js'
import {generate} from './providers.js'

const desktop=()=>document.documentElement.hasAttribute('data-control-host')&&location.hostname==='127.0.0.1'
const portal=()=>document.documentElement.hasAttribute('data-control-portal')
const browser=()=>document.documentElement.hasAttribute('data-mygent-tab')
const localOnly='On device · manual commands'
const paused='Stopped. Frame cleared.'
const maxWidth=1440
function message(e){return e.name==='AbortError'?'Stopped':e.message}
async function api(op,data,signal){
  const r=await fetch('/control/'+op,{method:'POST',body:JSON.stringify(data),credentials:'omit',redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},signal,keepalive:op==='stop'})
  if(!r.ok)throw Error((await r.json().catch(()=>null))?.error||'Could not connect to the window')
  if(op!=='frame')return r.json()
  const id=r.headers.get('X-Frame-Id')
  if(!id)throw Error('Missing frame identifier. Refresh the frame.')
  return r.status===204?{id,unchanged:true}:{blob:await r.blob(),id}
}
function extension(op,data,signal){
  return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID()
    function finish(error,value){
      clearTimeout(timer)
      window.removeEventListener('message',reply)
      signal?.removeEventListener('abort',abort)
      if(error)reject(error)
      else resolve(value)
    }
    function reply(e){
      if(e.origin!==location.origin||e.source!==window||e.data?.mygentReply!==id)return
      const {error,result}=e.data
      finish(error?Error(error):null,result)
    }
    const abort=()=>finish(signal.reason)
    const timer=setTimeout(()=>finish(Error('Enable the Mygent extension for this tab.')),8500)
    signal?.addEventListener('abort',abort,{once:true})
    window.addEventListener('message',reply)
    window.postMessage({mygentTab:id,op,data},location.origin)
  })
}
function point(canvas,event){
  const r=canvas.getBoundingClientRect()
  return {x:Math.floor((event.clientX-r.left)*canvas.width/r.width),y:Math.floor((event.clientY-r.top)*canvas.height/r.height)}
}
async function bitmap(file){
  if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>24*1024*1024)throw Error('Select a PNG, WebP or JPEG up to 24 MiB')
  const img=new Image()
  const url=URL.createObjectURL(file)
  try{
    img.src=url
    await img.decode()
    if(img.naturalWidth*img.naturalHeight>40e6)throw Error('Reduce the image to 40 megapixels')
    return img
  }finally{URL.revokeObjectURL(url)}
}
export async function openControl({route,recover,onLimits,onReport,snapshotUrl}){
  if(document.getElementById('controlDialog'))return
  const dialog=node('dialog')
  dialog.id='controlDialog'
  dialog.setAttribute('aria-label','Computer use')
  document.body.append(dialog)
  const add=(root,tag,text,cl)=>{const e=node(tag,text,cl);root.append(e);return e}
  const button=(root,title,fn,cl)=>{
    const b=add(root,'button',title,cl)
    b.type='button'
    b.onclick=async()=>{try{await fn()}catch(e){status.textContent=message(e)}}
    return b
  }
  const top=add(dialog,'div',null,'row')
  add(top,'h2','Computer use')
  const close=button(top,'',()=>dialog.close(),'icon push')
  close.title='End session'
  icon(close,'x')
  const bar=add(dialog,'div',null,'ctl-bar')
  const start=button(bar,'Choose window',connect)
  const targets=add(bar,'select')
  targets.setAttribute('aria-label','Available windows')
  const refresh=button(bar,'Refresh frame',capture)
  const follow=button(bar,'Live preview',()=>{if(live)freeze();else watch();paint()})
  const file=add(bar,'input')
  file.type='file';file.accept='image/png,image/jpeg,image/webp';file.hidden=true
  file.onchange=async()=>{try{await openFile(file.files[0])}catch(e){status.textContent=message(e)}finally{file.value=''}}
  const load=button(bar,'Open screenshot',()=>file.click())
  const end=button(bar,'Stop · Esc',stop,'ctl-stop')
  const layout=add(dialog,'div',null,'ctl-layout')
  const panel=add(layout,'div',null,'ctl-preview')
  const intro=add(panel,'div',null,'ctl-intro')
  const symbol=add(intro,'span');icon(symbol,'control')
  add(intro,'h3','Choose what the agent sees')
  const tip=add(intro,'p')
  const wrap=add(panel,'div',null,'ctl-wrap')
  const canvas=add(wrap,'canvas')
  canvas.setAttribute('aria-label','Window preview. Click to add an action to the plan.')
  const coordinates=add(panel,'small',null,'ctl-meta')
  const side=add(layout,'div',null,'ctl-side')
  const label=add(side,'label','Planner')
  const models=add(label,'select')
  models.add(new Option(localOnly,''))
  const accounts=route.profiles().filter(a=>!['browser','local-hf','codex','antigravity'].includes(a.provider))
  for(const a of accounts)models.add(new Option(a.label+' · '+a.model,a.id))
  const privacy=add(side,'small')
  function destination(){
    const a=accounts.find(a=>a.id===models.value)
    privacy.textContent=a?'Send the frame and task to '+new URL(a.baseUrl).host+'. Requires a vision model.':
      'Click the preview or type one command per line. A vision API can also suggest actions.'
  }
  models.onchange=destination
  destination()
  const goal=add(side,'textarea')
  goal.placeholder='click 150 80\ntext Hello\nkey tab'
  goal.setAttribute('aria-label','Screen task')
  goal.maxLength=4000;goal.rows=3
  const inputRow=add(side,'div',null,'ctl-bar')
  const plan=button(inputRow,'Plan actions',propose,'primary')
  const hear=button(inputRow,'Dictate',dictate)
  const speech=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition
  hear.hidden=!speech||!('processLocally' in speech.prototype)
  const summary=add(side,'p')
  const steps=add(side,'ol')
  const row=add(side,'div',null,'ctl-bar')
  const run=button(row,'Run',execute,'primary')
  const clear=button(row,'Clear',()=>{actions=[];summary.textContent='';paint()})
  const status=add(dialog,'output')
  status.setAttribute('aria-live','polite')
  const ledger=[]
  let stream,session,frame,actions=[],active,timer,recognition,controller,epoch=0,expiresAt,frameTimer
  const video=document.createElement('video')
  let live=false,callback
  video.muted=true;video.playsInline=true
  function freeze(){
    if(!live)return
    live=false
    video.cancelVideoFrameCallback(callback)
    status.textContent='Preview paused. Review this frame before planning.'
  }
  function watch(){
    if(!stream||active||actions.length)return
    live=true
    status.textContent='Live preview · on device only'
    function next(){
      if(!live)return
      try{
        show(video,null,performance.now())
        const text=frame.width+' × '+frame.height+' · live preview'
        if(coordinates.textContent!==text)coordinates.textContent=text
        callback=video.requestVideoFrameCallback(next)
      }catch(e){freeze();status.textContent=message(e);paint()}
    }
    next()
  }
  function mode(){
    return desktop()?'desktop':browser()?'tab':navigator.mediaDevices?.getDisplayMedia?'share':'file'
  }
  function paint(){
    const type=mode()
    start.hidden=type==='file'||!!session||!!stream||!!frame
    start.textContent=type==='desktop'?'Choose window':type==='tab'?'Connect tab':portal()?'Share window':'Share screen'
    start.disabled=!!active
    targets.hidden=!session||controller!==api
    targets.disabled=!!frame||!!active
    load.disabled=!!active||!!session||!!stream
    intro.hidden=!!frame;wrap.hidden=!frame
    tip.textContent=type==='desktop'?'Allow one window for five minutes. Review and confirm each batch of actions before it runs.':
      type==='tab'?'Click the Mygent extension icon in the target tab, then return here to connect.':
      portal()?'Wayland · choose a window or tab in the system picker for local preview and planning. Desktop input is unavailable.':
      'Use a screenshot or screen share to plan actions. To run them, connect the Mygent extension or start node tools/control-host.mjs on your computer.'
    end.disabled=!(frame||session||stream||active||recognition)
    follow.hidden=!stream||!video.requestVideoFrameCallback
    follow.disabled=!!active||!!actions.length
    follow.textContent=live?'Pause preview':'Live preview'
    refresh.hidden=!(session||stream)||live;refresh.disabled=!!active
    plan.disabled=!!active||!frame
    hear.disabled=!!active
    goal.readOnly=!!active
    models.disabled=!!active
    run.hidden=!session
    run.disabled=!!active||!actions.length||!frame||frame.expired
    run.textContent='Run · '+actions.length
    clear.disabled=!!active||!actions.length
    summary.hidden=!summary.textContent
    steps.replaceChildren()
    wrap.querySelectorAll('span').forEach(e=>e.remove())
    actions.forEach((a,i)=>{
      const item=add(steps,'li')
      add(item,'span',describe(a))
      const remove=button(item,'×',()=>{actions.splice(i,1);paint()})
      remove.title='Remove action '+(i+1)
      remove.disabled=!!active
      if(a.x!==undefined){
        const pin=add(wrap,'span',String(i+1))
        pin.style.left=(a.x+0.5)*100/frame.width+'%'
        pin.style.top=(a.y+0.5)*100/frame.height+'%'
      }
    })
    if(frame)coordinates.textContent=frame.width+' × '+frame.height+' · '+frame.elapsed+' ms · '+(session?(frame.expired?'frame expired':'confirm before running'):'preview only')
    else coordinates.textContent=''
  }
  function stop(){
    freeze()
    if(active)endActivity(active.activityId)
    epoch++
    active?.abort();active=null
    clearTimeout(timer);clearTimeout(frameTimer)
    recognition?.abort();recognition=null
    stream?.getTracks().forEach(t=>t.stop())
    stream=undefined;video.srcObject=null
    if(session)controller('stop',{session}).catch(()=>{})
    frame=session=null;targets.replaceChildren();actions=[]
    canvas.width=canvas.height=1
    status.textContent=paused
    goal.value=summary.textContent=''
    paint()
  }
  async function task(info,fn){
    if(active)return
    const local=++epoch,job=new AbortController()
    job.activityId=uid()
    activity(job.activityId,{title:'Computer use',status:info,stop:()=>{if(active===job)stop()}})
    active=job;status.textContent=info;paint()
    const check=()=>{if(epoch!==local)throw new DOMException('Stopped','AbortError')}
    try{await fn(job.signal,check)}
    catch(e){if(epoch===local)status.textContent=message(e)}
    finally{endActivity(job.activityId);if(epoch===local){active=null;paint()}}
  }
  async function connect(){
    await task('Connecting…',async(signal,check)=>{
      const type=mode()
      if(type==='desktop'||type==='tab'){
        controller=type==='desktop'?api:extension
        const result=await controller('start',{consent:true},AbortSignal.any([signal,AbortSignal.timeout(70000)]))
        if(signal.aborted){await controller('stop',{session:result.session});return}
        check()
        session=result.session;expiresAt=result.expiresAt
        timer=setTimeout(stop,Math.max(0,expiresAt-Date.now()))
        targets.replaceChildren(...result.targets.map(t=>new Option(t.title,t.id)))
        status.textContent='Check the target and select Refresh frame. Start a new session to change windows.'
      }else{
        const incoming=await navigator.mediaDevices.getDisplayMedia({
          video:{displaySurface:'window',frameRate:{ideal:5,max:8}},audio:false,
          selfBrowserSurface:'exclude',surfaceSwitching:'exclude',...(portal()?{monitorTypeSurfaces:'exclude'}:{})
        })
        if(signal.aborted){incoming.getTracks().forEach(t=>t.stop());return}
        const track=incoming.getVideoTracks()[0]
        if(!track||portal()&&!['window','browser'].includes(track.getSettings().displaySurface)){
          incoming.getTracks().forEach(t=>t.stop())
          throw Error('Choose a single window or browser tab.')
        }
        stream=incoming
        track.onended=stop
        video.srcObject=stream
        try{await video.play();check();show(video,null,performance.now())}
        catch(e){
          incoming.getTracks().forEach(t=>t.stop())
          if(stream===incoming){stream=undefined;video.srcObject=null}
          throw e
        }
        timer=setTimeout(stop,300000)
      }
    })
    if(controller===extension&&session&&!frame)await capture()
  }
  function show(src,id,began){
    const w=src.videoWidth||src.naturalWidth,h=src.videoHeight||src.naturalHeight
    if(!w||!h||w*h>40e6)throw Error('Unknown frame size')
    const ratio=Math.min(1,maxWidth/Math.max(w,h))
    const width=Math.max(1,Math.round(w*ratio)),height=Math.max(1,Math.round(h*ratio))
    if(canvas.width!==width)canvas.width=width
    if(canvas.height!==height)canvas.height=height
    canvas.getContext('2d').drawImage(src,0,0,canvas.width,canvas.height)
    if(live&&frame?.w===w&&frame.h===h)return
    frame={width:canvas.width,height:canvas.height,w,h,hover:controller===api&&!!session&&!stream}
    canvas.title=frame.hover?'Click to plan a click. Shift-click to inspect a hover menu.':'Click to plan a click.'
    canvas.setAttribute('aria-label','Window preview. '+canvas.title)
    goal.placeholder=frame.hover?'hover 150 80':'click 150 80\ntext Hello\nkey tab'
    renew(id,began)
    if(!live)status.textContent='Frame ready. Remove private information before sharing with a model.'
  }
  function renew(id,began){
    frame={...frame,id,elapsed:Math.round(performance.now()-began),expired:false}
    clearTimeout(frameTimer)
    if(session)frameTimer=setTimeout(()=>{if(frame){frame.expired=true;paint()}},Math.max(0,29000-frame.elapsed))
    actions=[];summary.textContent=''
  }
  async function openFile(input){
    if(!input||session||stream)return
    await task('Reading screenshot…',async(_,check)=>{
      const began=performance.now(),img=await bitmap(input)
      check();show(img,null,began)
    })
  }
  let lastTabCapture=-Infinity
  async function grab(signal,check,afterAction=false){
    if(controller===extension){
      const wait=captureDelay(lastTabCapture,performance.now(),afterAction)
      if(wait>0)await new Promise(resolve=>{
        const finish=()=>{clearTimeout(timer);signal.removeEventListener('abort',finish);resolve()}
        const timer=setTimeout(finish,wait)
        signal.addEventListener('abort',finish,{once:true})
      })
      check()
      lastTabCapture=performance.now()
    }
    const began=performance.now()
    if(stream){show(video,null,began);return}
    const previous=controller===api?frame?.id:undefined
    if(frame)frame.expired=true
    const result=await controller('frame',{session,target:targets.value,...(previous?{previous}:{})},signal)
    check()
    if(result.unchanged){
      if(!previous||result.id===previous)throw Error('Refresh the frame.')
      renew(result.id,began)
      status.textContent='No visible change. Frame refreshed.'
      return true
    }
    const blob=result.blob||imageBlob(result.url)
    const img=await bitmap(blob)
    check();show(img,result.id,began)
  }
  function capture(){return task('If the target stays in the background, switch to it within three seconds.',grab)}
  async function propose(){
    if(!goal.value.trim()||!frame)return
    if(live){freeze();paint()}
    const staged=localBatch(goal.value,frame)
    if(staged?.length){
      actions=staged;summary.textContent='Manual actions'
      status.textContent='No model request. Review the coordinates and text.'
      paint();return
    }
    const a=accounts.find(a=>a.id===models.value)
    if(!a)throw Error('Choose a vision model or enter manual commands.')
    if(!confirm('Send this frame and task to '+new URL(a.baseUrl).host+' for '+a.model+'? Check the frame for secrets before sharing.'))return
    await task('Analyzing frame…',async(signal,check)=>{
      const result=await generate({accounts:[a],image:canvas.toDataURL('image/jpeg',0.84),signal,
        messages:[{role:'system',content:instructions(frame)},{role:'user',content:goal.value.trim()}],
        onToken:()=>{},onStatus:s=>{if(!signal.aborted)status.textContent=s},onLimits,onUsage:u=>ledger.push(u),onRecovery:recover})
      check()
      const parsed=visualPlan(result.text,frame)
      summary.textContent=parsed.summary;actions=parsed.actions
      status.textContent=session?'Review the suggested actions.':'Preview only. Perform these actions manually.'
    })
  }
  async function execute(){
    if(!session||!frame||!actions.length||frame.expired||Date.now()>=expiresAt)return
    const batch=validateActions(actions,frame)
    if(!confirm('Run these actions in “'+targets.selectedOptions[0].text+'”? Review each action.\n'+batch.map(describe).join('\n')))return
    const mapped=batch.map(a=>a.x===undefined?a:{...a,x:Math.floor((a.x+.5)*frame.w/frame.width),y:Math.floor((a.y+.5)*frame.h/frame.height)})
    await task('Running actions. Switch to the target within three seconds if needed.',async(signal,check)=>{
      const started=performance.now()
      frame.expired=true
      await controller('act',{session,frame:frame.id,actions:mapped},signal)
      check()
      const elapsed=Math.round(performance.now()-started)
      actions=[];goal.value=''
      const unchanged=await grab(signal,check,true)
      status.textContent='Actions sent · '+mapped.length+' in '+elapsed+' ms. '+(unchanged?'No visible change. Verify the target before continuing.':'Check the new frame.')
    })
  }
  async function dictate(){
    if(recognition){recognition.stop();return}
    const r=recognition=new speech()
    r.lang=document.documentElement.lang||'en-US';r.processLocally=true
    r.onresult=e=>{if(r===recognition)goal.value=e.results[0][0].transcript}
    r.onend=()=>{if(recognition===r)recognition=null;hear.textContent='Dictate';paint()}
    r.onerror=()=>{status.textContent='Local speech recognition is unavailable. Use the keyboard.'}
    r.start();hear.textContent='End dictation';paint()
  }
  canvas.onclick=e=>{
    if(!frame||active||actions.length>=8)return
    const hover=e.shiftKey&&frame.hover
    if(actions[0]?.type==='hover'||(hover&&actions.length)){
      status.textContent='Hover needs its own frame. Run or clear the current plan first.'
      return
    }
    freeze()
    const {x,y}=point(canvas,e)
    actions=validateActions([...actions,{type:hover?'hover':'click',x,y}],frame);paint()
  }
  canvas.onpointermove=e=>{
    const p=point(canvas,e)
    canvas.title=p.x+', '+p.y
  }
  const connected=()=>paint()
  window.addEventListener('mygent-tab-connected',connected)
  window.addEventListener('pagehide',stop)
  dialog.oncancel=()=>stop()
  dialog.onclose=()=>{
    stop()
    window.removeEventListener('pagehide',stop)
    window.removeEventListener('mygent-tab-connected',connected)
    dialog.remove()
    if(ledger.length)onReport('Screen analysis · model calls '+ledger.length+'. Frames and plan text were not saved.',ledger)
  }
  paint()
  dialog.showModal()
  if(snapshotUrl)await openFile(imageBlob(snapshotUrl))
}
function imageBlob(url){
  if(typeof url!=='string'||!url.startsWith('data:image/jpeg;base64,')||url.length>24000000)throw Error('Invalid frame')
  return new Blob([Uint8Array.from(atob(url.slice(23)),c=>c.charCodeAt(0))],{type:'image/jpeg'})
}
