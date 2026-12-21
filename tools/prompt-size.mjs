// Emit only public prompts for a clean profile. No account or network access.
import {readFile} from 'node:fs/promises'
import {boot,compose} from '../apps/web/kernel.js'
import {extensions} from '../apps/web/prompt-context.js'
import {agent} from '../apps/web/workflow.js'
import {coordinate} from '../apps/web/handoffs.js'
import {studioPrompt} from '../apps/web/plugin-studio.js'
globalThis.fetch=async url=>new Response(await readFile(url))
globalThis.localStorage={getItem:()=>null}
await boot()
const measure=async mode=>compose({extensions:(await extensions({mode})).text})
const out={base:compose({}),chat:await measure('chat'),plugin:await measure('plugin')+'\n'+studioPrompt()}
async function probe(name,fn,base,options){
  const signal=new AbortController().signal
  await fn({signal,accounts:[{id:'lead'}],files:[],messages:[{role:'system',content:base},{role:'user',content:'Test'}],
    invoke:async({messages})=>{out[name]=messages[0].content;return {text:'{"answer":"Done"}'}},...options})
}
await probe('agent',agent,await measure('agent'))
await probe('auto',coordinate,out.chat,{peers:[{account:{provider:'api',model:'worker'},shared:false}]})
console.log(JSON.stringify(out))
