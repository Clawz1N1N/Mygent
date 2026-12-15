export function mountIosLab(root){
  function add(parent,tag,text=''){
    const el=document.createElement(tag)
    el.textContent=text
    parent.append(el)
    return el
  }
  const box=add(root,'section')
  box.className='hub-section'
  box.dataset.hub='ios-lab'
  add(box,'h3','iOS test lab')
  const output=document.createElement('output')
  output.setAttribute('aria-live','polite')
  const buttons=[]
  let busy=false
  function field(title,placeholder,type='text'){
    const input=add(add(box,'label',title),'input')
    input.type=type
    input.placeholder=placeholder
    input.spellcheck=false
    input.autocomplete='off'
    input.autocapitalize='none'
    return input
  }
  function action(title,fn,enabled=()=>true){
    const button=add(box,'button',title)
    button.type='button'
    buttons.push({button,enabled})
    button.onclick=async event=>{
      if(!event.isTrusted||busy||!enabled())return
      busy=true
      update()
      try{await fn()}
      catch(error){output.textContent=error.message}
      finally{busy=false;update()}
    }
  }
  function update(){
    for(const {button,enabled} of buttons)button.disabled=busy||!enabled()
    for(const input of box.querySelectorAll('input'))input.disabled=busy
  }
  if(window.top!==window)return box.remove()
  const native=window.webkit?.messageHandlers?.mygentDevice
  if(location.protocol==='mygent:'&&location.host==='localhost'&&location.pathname==='/index.html'&&native){
    add(box,'p','LiveContainer is optional. Enter the guest filename from its launch link. iOS will ask before sending the name to the installed app.')
    const guest=field('LiveContainer guest','Example.app')
    action('Open guest',async()=>{
      const result=await native.postMessage({op:'liveContainer',name:guest.value.trim()})
      output.textContent=result.error||result.message
    })
  }else{
    add(box,'p','To open a LiveContainer guest, use the Mygent iOS app with LiveContainer installed. WebDriverAgent works independently.')
  }
  add(box,'p','For app tests use Mygent on the Mac running your signed WebDriverAgent test runner. Connect your own device over USB or use a simulator. See docs/ios-lab.md.')
  if(location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname)&&location.port){
    add(box,'p','Run from the project folder with your test app’s bundle ID')
    add(add(box,'p'),'code','node apps/ios/lab.mjs local.mygent.app '+location.origin)
    const code=field('Pairing code from the terminal','One local helper only','password')
    const target=add(box,'p')
    const element=field('Accessibility ID','continueButton')
    const frame=document.createElement('img')
    frame.alt='Test device screen'
    frame.width=240
    frame.hidden=true
    let status
    function clear(){
      frame.hidden=true
      frame.removeAttribute('src')
    }
    code.oninput=()=>{status=null;target.textContent='';output.textContent='';clear();update()}
    async function run(op,message,prompt){
      const token=code.value.trim()
      if(!/^[a-f0-9]{48}$/.test(token))throw new Error('Paste the code from the local helper.')
      const id=element.value.trim()
      if(prompt&&!confirm(prompt+' · '+status.bundleId+'?'))return
      clear()
      output.textContent='Waiting for WebDriverAgent…'
      const response=await fetch('http://127.0.0.1:17351/test',{
        method:'POST',cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({op,element:id}),signal:AbortSignal.timeout(125000)
      })
      const result=await response.json()
      if(!response.ok)throw new Error(result.error||'Check the local helper.')
      status={active:result.active,bundleId:result.bundleId}
      target.textContent=[result.system,result.bundleId,status.active?'Testing':'Ready'].join(' · ')
      if(result.png){
        frame.src='data:image/png;base64,'+result.png
        frame.hidden=false
      }
      output.textContent=message
    }
    const active=()=>status?.active
    action('Check runner',()=>run('status','Connected to the local runner.'))
    action('Start test',()=>run('start','Test started.','Launch or activate'),()=>status&&!status.active)
    action('Find element',()=>run('find','One element matched.'),active)
    action('Tap once',()=>run('tap','Tap sent.','Tap “'+element.value.trim()+'” once'),active)
    action('Screenshot',()=>run('capture','Preview only.','Capture the full device screen, including any overlays'),active)
    action('Clear preview',clear,()=>!frame.hidden)
    action('End test',()=>run('end','Test ended.'),active)
    box.append(frame)
  }
  box.append(output)
  update()
}
