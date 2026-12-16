// A peer can propose a goal, never a window, input event or visual assertion.
// No capture is persisted. The return value is a bounded, locally reviewed report.
let active=false
const helper=()=>location.protocol==='http:'&&location.hostname==='127.0.0.1'&&
  document.documentElement.hasAttribute('data-control-host')&&typeof createImageBitmap==='function'
function browser(){
  if(typeof navigator.mediaDevices?.getDisplayMedia!=='function')return false
  const policy=document.permissionsPolicy||document.featurePolicy
  return typeof policy?.features!=='function'||typeof policy.allowsFeature!=='function'||
    !policy.features().includes('display-capture')||policy.allowsFeature('display-capture')
}
const cancel=()=>new DOMException('Desktop check stopped','AbortError')

export function canRunDesktopCheck(){
  return typeof window!=='undefined'&&window===window.top&&window.isSecureContext===true&&
    typeof HTMLDialogElement!=='undefined'&&typeof HTMLDialogElement.prototype.showModal==='function'&&
    typeof HTMLCanvasElement!=='undefined'&&
    !/Android|iPhone|iPad|MygentIOS/i.test(navigator.userAgent)&&
    !(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)&&
    (helper()||browser())
}

async function local(op,data,signal){
  const r=await fetch('/control/'+op,{method:'POST',body:JSON.stringify(data),signal,
    headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
    credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',redirect:'error',keepalive:op==='stop'})
  if(!r.ok)throw Error('Local helper unavailable, busy or permission denied. Check the target and try again.')
  return op==='frame'?r.blob():r.json()
}

function add(root,tag,text,cls){
  const el=document.createElement(tag)
  if(text)el.textContent=text
  if(cls)el.className=cls
  root.append(el)
  return el
}

function meanColor(context,x,y){
  // Small average to reduce sensitivity to native JPEG capture noise.
  const {width,height}=context.canvas
  const left=Math.max(x-1,0),top=Math.max(y-1,0)
  const data=context.getImageData(left,top,Math.min(x+2,width)-left,Math.min(y+2,height)-top).data
  const sums=[0,0,0]
  for(let i=0;i<data.length;i+=4)for(let j=0;j<3;j++)sums[j]+=data[i+j]
  return sums.map(n=>Math.round(n*4/data.length))
}

export async function runDesktopCheck({goal,signal}){
  signal?.throwIfAborted()
  if(!canRunDesktopCheck()||active)throw Error('Desktop visual check unavailable.')
  const dialog=document.createElement('dialog')
  dialog.style.width='min(96vw,820px)'
  const title=add(dialog,'h2','Local visual check')
  title.id='desktopCheckTitle'
  dialog.setAttribute('aria-labelledby',title.id)
  add(dialog,'div').setAttribute('data-live-controls','')
  add(dialog,'small','Proposed check from a paired device · review as untrusted text')
  const task=add(dialog,'pre',String(goal||'').slice(0,1000))
  task.dir='auto'
  task.style.whiteSpace='pre-wrap'
  task.style.overflowWrap='anywhere'
  add(dialog,'p','Choose a test window or tab. Hide private material first. The frame stays here. Only the check result can be offered for sharing.')
  const buttons=add(dialog,'div','','row')
  buttons.style.flexWrap='wrap'
  const select=add(buttons,'button','Choose window or tab')
  select.hidden=!browser()
  const list=add(buttons,'button','List local windows')
  list.hidden=!helper()
  const stop=add(buttons,'button','Stop','push')
  const choices=add(dialog,'div')
  choices.hidden=true
  add(choices,'small','Capturing with the helper may bring the selected window to the foreground.')
  const target=add(choices,'select')
  target.setAttribute('aria-label','Local window')
  const grab=add(choices,'button','Capture one frame')
  const status=add(dialog,'output')
  status.setAttribute('role','status')
  const checks=add(dialog,'section')
  checks.hidden=true
  const canvas=add(checks,'canvas')
  canvas.style.display='block'
  canvas.style.width='100%'
  canvas.style.cursor='crosshair'
  canvas.setAttribute('aria-label','Local preview. Click to choose a sample position.')
  const details=add(checks,'small')
  const assertion=add(checks,'select')
  assertion.setAttribute('aria-label','Visual assertion')
  assertion.add(new Option('Choose a check',''))
  assertion.add(new Option('Minimum captured frame dimensions','size'))
  assertion.add(new Option('Expected color at a point','color'))
  assertion.add(new Option('Confirm requested state visually','manual'))
  function inputs(){
    const row=add(checks,'div','','row')
    row.style.flexWrap='wrap'
    row.hidden=true
    return row
  }
  function number(row,name,value,min,max){
    const input=add(add(row,'label',name),'input')
    input.type='number';input.min=min;input.max=max;input.value=value
    input.required=true
    return input
  }
  const size=inputs(),color=inputs(),manual=inputs()
  const minW=number(size,'Min width',640,1,16384),minH=number(size,'Min height',480,1,16384)
  const x=number(color,'X',0,0,0),y=number(color,'Y',0,0,0)
  const expected=add(add(color,'label','Expected color'),'input')
  expected.type='color';expected.value='#ffffff'
  const tolerance=number(color,'Tolerance per channel',16,0,255)
  const manualChoice=add(manual,'select')
  manualChoice.setAttribute('aria-label','Observed state')
  manualChoice.add(new Option('Choose your observation',''))
  manualChoice.add(new Option('Requested state is visible','yes'))
  manualChoice.add(new Option('Requested state is missing','no'))
  const run=add(checks,'button','Evaluate locally','primary')
  const report=add(checks,'pre')
  const accept=add(checks,'button','Continue to sharing review')
  accept.hidden=true
  const controller=new AbortController()
  let session,stream,video,source,point=false,done=false
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(abort,230000)
    function closeSource(){
      if(session)local('stop',{session}).catch(()=>{})
      session=null
      stream?.getTracks().forEach(track=>track.stop())
      stream=null
      if(video)video.srcObject=null
      video=null
      choices.hidden=true
      target.replaceChildren()
    }
    function finish(value){
      if(done)return
      done=true
      controller.abort()
      clearTimeout(timeout)
      window.removeEventListener('pagehide',abort)
      signal?.removeEventListener('abort',abort)
      closeSource()
      canvas.width=canvas.height=1
      if(dialog.open)dialog.close()
      dialog.remove()
      active=false
      if(value)resolve(value)
      else reject(cancel())
    }
    function abort(){finish()}
    function invalidate(){
      report.textContent=''
      accept.hidden=true
    }
    async function capture(fn){
      select.disabled=list.disabled=grab.disabled=true
      status.textContent='Waiting for local approval…'
      try{await fn()}
      catch(e){
        if(done)return
        closeSource()
        status.textContent=e.name==='NotAllowedError'?'Capture declined. Choose another window or stop.':e.message
      }finally{
        select.disabled=list.disabled=grab.disabled=false
      }
    }
    function show(image,w,h,kind){
      if(done)return
      if(!(w>0&&h>0&&w<=16384&&h<=16384&&w*h<=33554432))throw Error('Unsupported frame size.')
      canvas.width=w;canvas.height=h
      canvas.getContext('2d',{willReadFrequently:true}).drawImage(image,0,0)
      closeSource()
      source=kind
      status.textContent='One frame captured. Capture ended.'
      details.textContent=w+' × '+h+' pixels · choose a point by clicking the preview or entering coordinates.'
      x.max=w-1;y.max=h-1
      select.hidden=list.hidden=true
      checks.hidden=false
    }
    function selectAction(el,fn){el.onclick=e=>{if(e.isTrusted&&!done)capture(fn)}}
    selectAction(select,async()=>{
      closeSource()
      const result=await navigator.mediaDevices.getDisplayMedia({audio:false,video:{displaySurface:'window'},
        monitorTypeSurfaces:'exclude',selfBrowserSurface:'exclude',surfaceSwitching:'exclude'})
      // Browser pickers cannot always be dismissed programmatically.
      if(done){result.getTracks().forEach(t=>t.stop());return}
      stream=result
      const type=result.getVideoTracks()[0]?.getSettings().displaySurface
      if(!['window','browser'].includes(type))throw Error('Choose a single window or tab. Monitor and unknown sources are rejected.')
      video=document.createElement('video')
      video.muted=video.playsInline=true
      let timer
      try{
        await Promise.race([videoReady(video,result),new Promise((_,fail)=>{
          timer=setTimeout(()=>fail(Error('No frame received.')),10000)
        })])
        if(!done)show(video,video.videoWidth,video.videoHeight,type==='browser'?'Browser tab':'Window')
      }finally{clearTimeout(timer)}
    })
    async function videoReady(player,result){
      player.srcObject=result
      await player.play()
      // A static window may never emit a second frame after playback starts.
      if(player.readyState<2)await new Promise(resolve=>player.addEventListener('loadeddata',resolve,{once:true}))
    }
    selectAction(list,async()=>{
      closeSource()
      const data=await local('start',{consent:true,previewOnly:true},controller.signal)
      if(done){local('stop',{session:data.session}).catch(()=>{});return}
      session=data.session
      if(data.previewOnly!==true||!session||!Array.isArray(data.targets))throw Error('Use the updated read-only helper.')
      target.add(new Option('Choose a test window',''))
      for(const item of data.targets)target.add(new Option(item.title,item.id))
      choices.hidden=false
      status.textContent='Select a window for one read-only capture.'
    })
    selectAction(grab,async()=>{
      if(!target.value){status.textContent='Choose a window first.';return}
      const blob=await local('frame',{session,target:target.value},controller.signal)
      session=null
      if(done)return
      const image=await createImageBitmap(blob)
      try{show(image,image.width,image.height,'Window preview')}finally{image.close()}
    })
    function change(){
      for(const [name,row] of Object.entries({size,color,manual}))row.hidden=assertion.value!==name
      invalidate()
    }
    assertion.onchange=change
    checks.oninput=e=>{
      if(e.target===x||e.target===y)point=true
      invalidate()
    }
    canvas.onclick=e=>{
      const r=canvas.getBoundingClientRect()
      x.value=Math.min(canvas.width-1,Math.max(0,Math.floor((e.clientX-r.left)*canvas.width/r.width)))
      y.value=Math.min(canvas.height-1,Math.max(0,Math.floor((e.clientY-r.top)*canvas.height/r.height)))
      assertion.value='color';point=true;change()
      status.textContent='Point selected locally. Set the expected color independently.'
    }
    run.onclick=()=>{
      invalidate()
      const kind=assertion.value
      let pass,summary
      const valid=(...controls)=>controls.every(c=>c.reportValidity())
      if(kind==='size'){
        if(!valid(minW,minH))return
        pass=canvas.width>=minW.valueAsNumber&&canvas.height>=minH.valueAsNumber
        summary='captured '+canvas.width+' × '+canvas.height+' px, required at least '+minW.valueAsNumber+' × '+minH.valueAsNumber+' px'
      }else if(kind==='manual'&&manualChoice.value){
        pass=manualChoice.value==='yes'
        summary='local user reported the requested state '+(pass?'visible':'missing')
      }else if(kind==='color'&&point){
        if(!valid(x,y,tolerance))return
        const channels=meanColor(canvas.getContext('2d'),x.valueAsNumber,y.valueAsNumber)
        const rgb=expected.value.slice(1).match(/../g).map(h=>parseInt(h,16))
        pass=channels.every((n,i)=>Math.abs(n-rgb[i])<=tolerance.valueAsNumber)
        summary='sample near ('+x.valueAsNumber+', '+y.valueAsNumber+') '+(pass?'matched':'did not match')+' '+expected.value+' within ±'+tolerance.valueAsNumber+' per channel'
      }else{
        status.textContent='Choose an assertion and complete its inputs first.'
        return
      }
      report.textContent=source+' · '+(pass?'PASS':'FAIL')+' · '+summary+'. Single local frame.'
      accept.hidden=false
    }
    stop.onclick=abort
    accept.onclick=e=>{if(e.isTrusted&&!accept.hidden&&report.textContent)finish(report.textContent)}
    dialog.oncancel=abort
    dialog.onclose=abort
    signal?.addEventListener('abort',abort,{once:true})
    window.addEventListener('pagehide',abort,{once:true})
    active=true
    try{document.body.append(dialog);dialog.showModal();stop.focus()}catch{abort()}
  })
}
