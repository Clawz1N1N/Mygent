// The preference is local to this chat and origin. It never grants a directory,
// model, device, or MCP capability and it is not part of portable chat data.
const key=id=>'mygent.approvals.v1.'+id
const normalize=value=>['risky','full'].includes(value)?value:'ask'
const names={
  en:['Agent permissions','Always ask','Ask for risky actions','Full access'],
  uk:['Дозволи агента','Питати завжди','Питати про ризики','Повний доступ']
}
const details={
  en:['Review every workspace action and command result.',
    'Allow ordinary reads and read-only commands to share results with approved models. Review changes and sensitive actions.',
    'Also allow new files and folders in the enabled workspace. Review overwrites, moves, deletion and sensitive actions.'],
  uk:['Перевіряйте кожну дію в папці та результати команд.',
    'Звичайне читання й результати команд читання доступні погодженим моделям. Зміни й чутливі дії потребують підтвердження.',
    'Також дозволено створювати файли й папки в обраному просторі. Заміна, переміщення, видалення й чутливі дії потребують підтвердження.']
}
export const explainAccess=mode=>details.en[['ask','risky','full'].indexOf(normalize(mode))]
export function removePermissions(id){try{localStorage.removeItem(key(id))}catch{}}

export function initPermissions(select,notify){
  let chatId,mode='ask'
  const language=()=>document.documentElement.lang==='uk'?'uk':'en'
  function render(){
    const [label,...options]=names[language()]
    select.setAttribute('aria-label',label)
    for(const [i,text] of options.entries())select.options[i].textContent=text
    select.value=mode
    select.parentNode.dataset.access=mode
    select.title=label+' · '+details[language()][select.selectedIndex]
    document.getElementById('permissionLabel').textContent=options[select.selectedIndex]
  }
  function save(id){
    chatId=id
    if(!chatId)return
    try{
      if(mode==='ask')localStorage.removeItem(key(id))
      else localStorage.setItem(key(id),mode)
    }catch{notify(language()==='uk'?'Дозволи не збережені.':'Permission preference could not be saved.')}
  }
  select.onchange=()=>{
    mode=normalize(select.value)
    render()
    notify(details[language()][select.selectedIndex])
    save(chatId)
  }
  addEventListener('mygent:language',render)
  render()
  return {
    open(id){
      chatId=id
      mode='ask'
      if(id)try{mode=normalize(localStorage.getItem(key(id)))}catch{}
      render()
    },
    save,
    value:()=>mode
  }
}

// Classify parsed operations rather than matching substrings in a command.
// Inspect canonical paths relative to the actual working directory, including
// the input and destination of copies and all pipeline sources.
const privatePath=/(?:^|\/)(?:\.[^/]+|id_(?:rsa|ed25519|ecdsa|dsa)|[^/]*(?:credential|secret|token|password|cookie|private[._-]?key|auth\.json)[^/]*|[^/]*\.(?:pem|key|pfx|p12|kdbx|jks))(?:\/|$)/i
const executable=/(?:^|\/)(?:makefile|dockerfile|package\.json|[^/]+\.(?:cmd|bat|ps1|sh|exe|com|desktop|lnk|command|app|service|vbs|reg))(?:\/|$)/i
export function reviewPath(mode,path,write=false){
  return normalize(mode)==='ask'||privatePath.test(path)||write&&(mode!=='full'||executable.test(path))
}
export function reviewPipeline(mode,scope,{pipeline,redirect}){
  if(normalize(mode)==='ask')return true
  const needs=(file,write=false)=>reviewPath(mode,scope.path(file),write)
  // Appends may change an existing file. A '>' overwrite always has a second
  // mandatory check in terminal() after reading the current destination.
  if(redirect&&(redirect.append||needs(redirect.file,true)))return true
  return pipeline.some(([cmd,a,b],index)=>{
    switch(cmd){
      case 'ls':case 'cd':case 'cat':return needs(a)
      case 'wc':case 'sha256':return !index&&a?needs(a):false
      case 'cp':return needs(a)||needs(b,true)
      case 'touch':case 'mkdir':return needs(a,true)
      case 'help':case 'pwd':case 'echo':case 'grep':case 'sort':
      case 'uniq':case 'head':case 'tail':case 'json':return false
      default:return true
    }
  })
}
