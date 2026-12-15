import {facts,saveFacts,recall,builtins,requireRight} from './kernel.js'
import {installed,isolated,digest} from './plugins.js'
export async function runLocal({text,files=[],signal}){
  const [cmd,...rest]=text.trim().split(/\s+/)
  const query=rest.join(' ')
  if(!cmd.startsWith('/'))return null
  switch(cmd){
    case '/help':return [
      'Команди з моделями та підтвердженням',
      '/resume завдання · одноразово долучити історію відновленого чату',
      '/agent завдання · до 5 запитів, лише читання наданих файлів',
      '/team 1,2,3 завдання · дослідження, рішення та перевірка вибраними моделями',
      'Локальні команди без запиту до моделі',
      '/models · номери активних акаунтів для /team',
      '/files · перелік вкладень',
      '/find слово · рядки у вкладених текстах',
      '/stats · кількість слів і рядків',
      '/sha256 · контрольна сума тексту UTF-8',
      '/plugins · доступні модулі',
      '/run назва текст · виконати Wasm або відкрити текст навички',
      '/remember текст · зберегти нотатку у профілі. Релевантні нотатки доступні обраній моделі в усіх чатах',
      '/recall [слово] · пошук нотаток',
      '/forget точний текст · видалити нотатку з пам’яті, історія чату зберігається'
    ].join('\n')
    case '/plugins':return [...builtins(),...installed()].map(p=>p.id+' · '+p.kind).join('\n')
    case '/run':{
      requireRight('mygent.transform','text.transform')
      const pack=installed().find(p=>p.id===rest[0])
      if(!pack)throw Error('Встановіть пакет або перевірте /plugins')
      return pack.kind==='wasm'?await isolated(pack,rest.slice(1).join(' '),false,signal):pack.body
    }
    case '/remember':
      if(!query)throw Error('Введіть текст нотатки')
      saveFacts([...new Set([...facts(),query])])
      return 'Збережено у спільній пам’яті профілю. Релевантні нотатки можуть передаватися обраній моделі.'
    case '/recall':return (query?recall(query):facts()).join('\n')||'Немає збігів'
    case '/forget':{
      const items=facts()
      saveFacts(items.filter(s=>s!==query))
      return items.includes(query)?'Нотатку видалено. Попередні повідомлення збережено.':'Немає точного збігу'
    }
    case '/files':case '/find':case '/stats':case '/sha256':{
      requireRight('mygent.files','attachment.read')
      if(!files.length)return 'Спочатку додайте текстовий файл.'
      const lines=[]
      for(const file of files){
        const parts=file.text.split(/\r?\n/)
        if(cmd==='/files') lines.push(file.name)
        if(cmd==='/stats')lines.push(file.name+' · рядків '+parts.length+' · слів '+(file.text.match(/\S+/gu)||[]).length)
        if(cmd==='/sha256')lines.push(file.name+' · '+await digest(new TextEncoder().encode(file.text)))
        if(cmd==='/find'&&query) for(let i=0;i<parts.length&&lines.length<50;i++){
          if(parts[i].toLowerCase().includes(query.toLowerCase()))lines.push(file.name+':'+(i+1)+' '+parts[i].slice(0,256))
        }
      }
      return lines.join('\n')||'Немає збігів'
    }
    default:return 'Невідома команда. Перелік доступний через /help.'
  }
}
