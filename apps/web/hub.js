import {cloudTargets,transfer} from './cloud.js'
import {installed,install,uninstall,github,inspect,digest} from './plugins.js'
import {encrypt,decrypt,download,payload} from './backup.js'
import {Peer} from './mesh.js'
import {alertsPanel} from './alerts.js'

function node(parent,tag,text){
  const el=document.createElement(tag)
  if(text!==undefined)el.textContent=text
  parent.append(el)
  return el
}
function section(root,title,intro){
  const box=node(root,'section')
  box.className='hub-section'
  node(box,'h3',title)
  node(box,'p',intro)
  const output=document.createElement('output')
  output.setAttribute('aria-live','polite')
  const report=text=>{output.textContent=text}
  const button=(label,fn,container=box)=>{
    const b=node(container,'button',label)
    b.onclick=async()=>{
      b.disabled=true
      try{await fn()}catch(e){report(e.message)}finally{b.disabled=false}
    }
    return b
  }
  function field(name,type='text'){
    const label=node(box,'label',name)
    const input=node(label,['textarea','select'].includes(type)?type:'input')
    if(input.tagName==='INPUT')input.type=type
    input.spellcheck=false
    input.autocomplete='off'
    return input
  }
  return {box,field,button,report,finish:()=>box.append(output)}
}
function packages(root){
  const {box,field,button,report,finish}=section(root,'Плагіни','Локальні SKILL.md та Wasm ABI 1. Для GitHub потрібна адреса raw.githubusercontent.com із точним commit SHA. Перевірте джерело та SHA-256.')
  const file=field('Файл пакета','file')
  file.accept='.md,.wasm'
  const url=field('Або адреса на GitHub','url')
  async function add(source){
    const pkg=await inspect(source)
    if(!confirm('Встановити або замінити '+pkg.id+' ('+pkg.kind+')?\nSHA-256\n'+pkg.hash+'\n'+(pkg.description||'Ізольований текстовий модуль')))return
    install(pkg)
    draw()
    report('У чаті введіть /run '+pkg.id+' текст')
  }
  button('З файлу',()=>add(file.files[0]))
  button('З GitHub',async()=>add(await github(url.value)))
  const list=node(box,'div')
  function draw(){
    list.replaceChildren()
    for(const p of installed())button('Видалити '+p.id,()=>{
      if(confirm('Видалити '+p.id+'?')){uninstall(p.id);draw()}
    },list)
  }
  draw()
  node(box,'p','/run показує текст навички. Щоб передавати її моделі, додайте SKILL.md у налаштуваннях контексту.')
  finish()
}
function sync(root,api,receive){
  const {box,field,button,report,finish}=section(root,'Пряме з’єднання','Експериментальний WebRTC без сторонніх серверів. Потрібен прямий маршрут. Коди містять мережеві адреси. Передавайте їх приватно, термін дії 10 хв.')
  const input=field('Отриманий код','textarea')
  let peer
  const create=()=>{
    peer?.close()
    report('Пошук мережевих адрес…')
    code.textContent=''
    output.value=''
    peer=new Peer({status:report,compare:v=>{code.textContent=v},receive,receiveFile(name,blob){
      if(!confirm('Прийняти «'+name+'» ('+blob.size+' Б) як файл .bin? Відкривайте лише перевірені файли.'))return
      const a=document.createElement('a')
      a.download='mygent-'+name+'.bin'
      a.href=URL.createObjectURL(blob)
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),60000)
      report('Перевірте завантаження у браузері.')
    }})
    return peer
  }
  button('1 · Створити запрошення',async()=>{output.value=await create().offer();report('Передайте запрошення другому пристрою')})
  button('2 · Відповісти на запрошення',async()=>{output.value=await create().answer(input.value)})
  button('3 · Застосувати відповідь',async()=>{
    if(!peer)throw Error('Спочатку створіть запрошення')
    await peer.finish(input.value)
  })
  const output=field('Ваш код для іншого пристрою','textarea')
  output.readOnly=true
  button('Копіювати код',async()=>{
    output.select()
    if(output.value)await navigator.clipboard.writeText(output.value)
  })
  const code=node(box,'strong')
  button('Обидва коди звірки збігаються',()=>{
    if(!code.textContent)throw Error('Спочатку обміняйтеся кодами')
    return peer.confirm()
  })
  button('Передати чати',async()=>{
    if(!peer?.ready)throw Error('Підтвердьте коди на обох пристроях')
    const data=await api.getSnapshot()
    if(confirm('Передати всі чати ('+data.chats.length+') включно із текстом вкладень цьому пристрою?')){
      await peer.send(data);report('Історію передано в канал. Перевірте отримання на другому пристрої.')
    }
  })
  const file=field('Файл до 5 МіБ для іншого пристрою','file')
  button('Передати файл',async()=>{
    if(!peer?.ready)throw Error('Підтвердьте коди на обох пристроях')
    await peer.sendFile(file.files[0])
    file.value=''
    report('Файл передано в канал. Підтвердьте збереження на іншому пристрої.')
  })
  button('Від’єднатися',()=>{peer?.close();input.value=output.value=code.textContent=''})
  addEventListener('pagehide',()=>peer?.close())
  finish()
}
function backup(root,api,receive){
  const {box,field,button,report,finish}=section(root,'Зашифрована копія','Включає тексти всіх чатів. Ключі профілів і налаштування не експортуються. Пароль від 12 символів, без нього історію не відновити.')
  const pass=field('Пароль архіву','password')
  button('Зберегти на пристрій',async()=>{
    const archive=await encrypt(await api.getSnapshot(),pass.value)
    download('mygent.json',archive)
    report('Архів сформовано')
  })
  const file=field('Відновлення з файлу','file')
  button('Відкрити архів',async()=>{
    const f=file.files[0]
    if(!f||f.size>8388608)throw Error('Виберіть архів до 8 MiB')
    report(await receive(await decrypt(await f.text(),pass.value)))
  })
  node(box,'h3','Хмарне сховище')
  const target=field('Сервіс','select')
  for(const it of cloudTargets)node(target,'option',it.label).value=it.id
  const hint=node(box,'p')
  const url=field('Адреса файлу або ID')
  const token=field('Токен доступу · лише для цієї операції','password')
  url.oninput=()=>{token.value=''}
  root.addEventListener('hide-hub',()=>{pass.value=token.value=url.value=''})
  target.onchange=()=>{url.value=token.value='';hint.textContent=cloudTargets[target.selectedIndex].hint}
  target.onchange()
  async function cloud(action){
    const opts={action,target:target.value,url:url.value.trim(),token:token.value.trim(),filename:'mygent.json',signal:AbortSignal.timeout(60000)}
    token.value=''
    if(opts.target==='s3')url.value=''
    if(action==='put'){
      if(!confirm('Записати копію у '+cloudTargets[target.selectedIndex].label+'? Попередній файл за цією адресою може бути замінено.'))return
      opts.body=await encrypt(await api.getSnapshot(),pass.value)
    }
    const result=await transfer(opts)
    report(action==='get'?await receive(await decrypt(result,pass.value)):result)
  }
  button('Завантажити копію',()=>cloud('put'))
  button('Відновити зі сховища',()=>cloud('get'))
  finish()
}
export async function mountHub(root,api){
  root.replaceChildren()
  const status=node(root,'p','Чати зберігаються на цьому пристрої.')
  const receive=async data=>{
    payload(data)
    const local=await api.getSnapshot()
    const hash=c=>digest(payload({version:1,chats:[c]}))
    const known=new Set(await Promise.all(local.chats.map(hash)))
    const chats=[]
    for(const chat of data.chats){
      const id=await hash(chat)
      if(!known.has(id)){known.add(id);chats.push(chat)}
    }
    let text='Нових чатів немає'
    if(chats.length){
      if(confirm('Є нові або змінені чати ('+chats.length+'). Додати як окремі діалоги?')){
        await api.importSnapshot({version:1,chats})
        text='Додано чатів: '+chats.length
      }else text='Імпорт скасовано'
    }
    status.textContent=text
    return text
  }
  if(location.hostname==='127.0.0.1'){
    const {mountDirect}=await import('./direct.js')
    mountDirect(node(root,'div'),section,api,receive)
  }
  sync(root,api,receive)
  const devicePanel=node(root,'div')
  import('./mobile.js').then(m=>m.mountMobile(devicePanel)).catch(()=>{devicePanel.textContent='Мобільні функції недоступні на цьому пристрої.'})
  packages(root)
  backup(root,api,receive)
  alertsPanel(section(root,'Сповіщення і відновлення','До закриття вкладки. Локальний помічник підказує наступний крок. Telegram отримує лише повідомлення про зупинку. Потрібен інтернет.'))
}
