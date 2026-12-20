import {builtins,requireRight} from './kernel.js'
import {installed,isolated,digest} from './plugins.js'
export async function runLocal({text,files=[],signal}){
  signal?.throwIfAborted()
  const [cmd,...rest]=text.trim().split(/\s+/)
  const query=rest.join(' ')
  if(!cmd.startsWith('/'))return null
  switch(cmd){
    case '/help':return [
      'Model workflows · confirmation required',
      '/resume task · include restored history once',
      '/agent task · up to five steps with your attachments',
      '/team 1,2,3 task · research, solve and review',
      '/parallel 1,2 task · independent replies with direct questions',
      '/screen · open computer use',
      '/plugin description · draft a plugin for review',
      '/compact · review a local summary without deleting messages',
      '',
      'On this device',
      '/models · list model numbers for /team',
      '/files · list attachments',
      '/find word · search attached text files',
      '/stats · count words and lines',
      '/sha256 · checksum of UTF-8 text',
      '/plugins · list installed modules',
      '/run name text · run Wasm or read a skill',
      '/remember [@project | @all] note · default to this chat',
      '/recall [keyword] · search notes in this chat, project and profile',
      '/forget [@project | @all] exact note · remove a note, keep chat history'
    ].join('\n')
    case '/plugins':return [...builtins(),...installed()].map(p=>p.id+' · '+p.kind+(p.disabled?' · Disabled':'')).join('\n')
    case '/run':{
      requireRight('mygent.transform','text.transform')
      const pack=installed().find(p=>p.id===rest[0])
      if(!pack)throw Error('Install a package or see /plugins')
      if(pack.disabled)throw Error('Enable this plugin in Plugins first.')
      return pack.kind==='wasm'?await isolated(pack,rest.slice(1).join(' '),false,signal):pack.body
    }
    case '/files':case '/find':case '/stats':case '/sha256':{
      requireRight('mygent.files','attachment.read')
      if(!files.length)return 'Attach a text file first.'
      const lines=[]
      for(const file of files){
        signal?.throwIfAborted()
        const parts=file.text.split(/\r?\n/)
        if(cmd==='/files') lines.push(file.name)
        if(cmd==='/stats')lines.push(file.name+' · lines '+parts.length+' · words '+(file.text.match(/\S+/gu)||[]).length)
        if(cmd==='/sha256')lines.push(file.name+' · '+await digest(new TextEncoder().encode(file.text)))
        if(cmd==='/find'&&query) for(let i=0;i<parts.length&&lines.length<50;i++){
          if(parts[i].toLowerCase().includes(query.toLowerCase()))lines.push(file.name+':'+(i+1)+' '+parts[i].slice(0,256))
        }
      }
      return lines.join('\n')||'No matches'
    }
    default:return 'Unknown command. Try /help.'
  }
}
