import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright-core'

const url=process.env.MYGENT_TEST_URL
test('Rune Web worker accepts the same isolated JS and Python tools as the native interpreter',
  {skip:!url,timeout:60000},async()=>{
    const code=(await readFile('apps/rune/src/scripts.rs','utf8')).match(/inline_js\s*=\s*r#"([\s\S]*?)"#/)[1]
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    try{
      const page=await browser.newPage()
      await page.goto(new URL('standard.json',url).href)
      await page.evaluate(async code=>{
        await (await import('./kernel.js')).boot()
        window.api=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})))
      },code)
      const run=(lang,source,text='',validate=false)=>page.evaluate(
        ([binary,text,validate])=>api.execute(binary,text,validate),
        [Buffer.from('Mygent.Script.1\n'+lang+'\n'+source).toString('base64'),text,validate])
      const input="ласка\n'\"👋"
      for(const [kind,src] of [['js',"module.exports=s=>s+'!'"],['py',"def transform(s):\n return s+'!'"]]){
        assert.ok(await run(kind,src,'',true))
        assert.equal(await run(kind,src,input),input+'!')
      }
      for(const c of JSON.parse(await readFile('tests/rune-script-cases.json','utf8'))){
        if(c.url&&!process.env.MYGENT_LIVE_MARKET)continue
        const source=c.url?await (await fetch(c.url,{redirect:'error',signal:AbortSignal.timeout(10000)})).text():c.source
        if(c.url)assert.equal(createHash('sha256').update(source).digest('hex'),c.sha256)
        assert.ok(await run(c.lang,source,'',true))
        const args=JSON.stringify(c.params)
        assert.equal(await run(c.lang,source,args),c.out)
        await assert.rejects(run(c.lang,source,JSON.stringify(c.bad)))
        if(c.file==='kilo.ts'){
          for(const pkg of ['@kilocode/plugin','@opencode-ai/plugin']){
            const src=source.replaceAll('@kilocode/plugin',pkg)
            assert.equal(await run('js',src,args),c.out)
            for(const variant of [
              src.replace("args:{","requiresApproval:true,args:{"),
              src.replace("output:", "attachments:[{type:'file',url:'file:///private'}],output:"),
              src.replace("output:", "isError:true,output:"),
              src.replace("tool:{","event:async()=>{},tool:{"),
              src.replace('ctx.agent','ctx.directory.toString()'),
              src.replace('ctx.agent','await ctx.ask({})'),
              src.replace(pkg+'/tool','./tool.js')
            ])await assert.rejects(run('js',variant,args))
          }
        }
        if(['fastmcp-server.py','fastmcp-tools.py','mcp-register.py'].includes(c.file)){
          const twice='{"name":"twice","arguments":{"n":21}}'
          assert.equal(await run('py',source,twice),'42')
          for(const option of ['auth=True','task=True','timeout=2','output_schema={}','enabled=False']){
            await assert.rejects(run('py',source.replace("title='Demo'",option),args))
          }
          await assert.rejects(run('py',source.replace("'plus'", "'twice'"),twice))
        }
        if(c.file==='openai-function.py'){
          const call=(params=c.params,src=source)=>run('py',src,JSON.stringify(params))
          const root=source.replace('agents.tool import','agents import')
          assert.equal(await call(c.params,root),c.out)
          for(const params of [{rows:[{value:'3'}]},{rows:[{value:3,extra:true}]},{rows:[],extra:4},{rows:{}}])
            await assert.rejects(call(params))
          for(const policy of ['needs_approval=True','is_enabled=False','tool_input_guardrails=[]','timeout_seconds=2'])
            await assert.rejects(call(c.params,source.slice(0,-1)+','+policy+')'))
          await assert.rejects(call(c.params,source.replace("'type':'integer'","'type':'integer','minimum':2")))
          await assert.rejects(call(c.params,source.replace('ctx.tool_name','ctx.context')))
          assert.equal(await call({rows:[{value:3,extra:true}]},source.slice(0,-1)+',strict_json_schema=False)'),'total:3')
        }
        if(c.file==='hermes.py'){
          const call=(args,src=source)=>run('py',src,JSON.stringify({name:'twice',arguments:args}))
          assert.equal(await call({n:21}),'42')
          for(const args of [{},{n:7,extra:'x'},{n:'1'}])await assert.rejects(call(args))
          for(const opt of ['override=True','validate_args=twice','requires_env=["API_KEY"]','default_platforms=("cli",)','check_fn=twice'])
            await assert.rejects(call({n:7},source.replace('is_async=True',opt)))
          await assert.rejects(call({n:7},source+"\n    ctx.register_hook('post_tool_call',twice)"))
          await assert.rejects(call({n:7},source.replace("'name':'triple'","'name':'twice'")))
          await assert.rejects(call({n:7},source.replace("'type':'integer'","'type':'integer','maximum':9")))
        }
        if(c.file==='haystack.py'){
          const call=(name,args,src=source)=>run('py',src,JSON.stringify({name,arguments:args}))
          assert.equal(await call('echo',{text:'ok'}),'ok')
          assert.equal(await call('double',{value:21}),'42')
          for(const args of [{n:7},{n:7,label:'X'},{n:7,label:'A',extra:1}])
            await assert.rejects(call('tag',args))
          for(const src of [source.replace('async_function=tag','async_function=tag,inputs_from_state={}'),
            source.replace("'type':'integer'","'type':'integer','minimum':1"),
            source.replace("@tool(name='echo')","@tool(name='echo',outputs_to_state={})")])
            await assert.rejects(call('echo',{text:'ok'},src))
        }
        if(c.file==='pi-session.ts'){
          for(const items of [[1],[1,2,3],[-1,2],[1,101],[1.1,2]]){
            await assert.rejects(run('js',source,JSON.stringify({action:'sub',items})))
          }
          for(const policy of ['defaultActive:false','exposure:"codemode"']){
            await assert.rejects(run('js',source.replace("name:'math'", "name:'math',"+policy),args))
          }
          await assert.rejects(run('js',source.replaceAll('session_start','tool_call'),args))
        }
        if(c.file){
          const installed=await page.evaluate(async ([source,name,args])=>{
            const {inspect,install,isolated,setEnabled}=await import('./plugins.js')
            const pkg=await inspect(new File([source],name))
            install(pkg)
            const out=await isolated(pkg,args)
            setEnabled([pkg.id],false)
            const disabled=await isolated(pkg,args).then(()=>false,e=>e.message.includes('Plugin disabled'))
            return {runtime:pkg.runtime,out,disabled}
          },[source,c.file,args])
          assert.deepEqual(installed,{runtime:c.lang==='js'?'QuickJS':'MicroPython',out:c.out,disabled:true})
        }
      }
      await assert.rejects(run('js',`import type { Plugin } from '@opencode-ai/plugin'
export const Hooks: Plugin = async () => ({event:async()=>{},tool:{echo:tool({args:{},execute(){return 'ignored'}})}})`, '{}'))
      await assert.rejects(run('py','from pydantic_ai import Agent\na=Agent()\n@a.tool_plain(requires_approval=True)\ndef restricted(): return 1','{}'))
      await assert.rejects(run('py','from google.adk import Agent\ndef restricted(): return 1\na=Agent(name="a",tools=[restricted],before_tool_callback=restricted)','{}'))
      const langchain='from langchain_core.tools.structured import StructuredTool\ndef echo(x): return x\ntool=StructuredTool.from_function(echo,description="copy"'
      assert.equal(await run('py',langchain+')','{"x":"ok"}'),'ok')
      for(const option of ['args_schema={}', 'return_direct=True','infer_schema=False','callbacks=[]','coroutine=echo'])
        await assert.rejects(run('py',langchain+','+option+')','{"x":"ok"}'))
      for(const option of ['strict=True','global_imports=["sys"]','approval=True'])
        await assert.rejects(run('py','from autogen_core.tools import FunctionTool\ndef run(): return 1\nt=FunctionTool(run,"count",'+option+')','{}'))
      for(const module of ['agents','agents.tool']){
        for(const policy of ['needs_approval=True','tool_input_guardrails=[]','is_enabled=False']){
          const src='from '+module+' import function_tool as define\n@define('+policy+')\ndef echo(): return 1'
          await assert.rejects(run('py',src,'{}'))
        }
      }
      await assert.rejects(run('py','import fastmcp as sdk\nm=sdk.FastMCP(auth=True)\n@m.tool()\ndef echo(): return 1','{}'))
      const ai="import {jsonSchema,tool} from 'ai'\n"
      const count=ai+"export default tool({inputSchema:jsonSchema({type:'object',properties:{ids:{type:'array',items:{type:'integer'}}},required:['ids'],additionalProperties:false}),execute:({ids})=>ids.length})"
      assert.equal(await run('js',count,'{"ids":[1,2]}'),'2')
      for(const input of ['{}','{"ids":[],"extra":1}','{"ids":[1,"2"]}'])
        await assert.rejects(run('js',count,input))
      for(const option of ['needsApproval:true','onInputAvailable:()=>{}',"outputSchema:jsonSchema({type:'string'})"])
        await assert.rejects(run('js',count.replace('execute:',option+',execute:'),'{"ids":[]}'))
      await assert.rejects(run('js',count.replace("type:'integer'","type:'integer',multipleOf:2"),'{"ids":[1]}'))
      const strands='from strands import tool\n@tool(name="echo",description="Read back")\ndef echo(value): return value'
      assert.equal(await run('py',strands,'{"value":"ok"}'),'ok')
      await assert.rejects(run('py',strands.replace('name="echo"','context=True'),'{"value":"no"}'))
      await assert.rejects(run('py',strands.replace('name="echo"','hooks=[]'),'{"value":"no"}'))
      await assert.rejects(run('py','from crewai.tools import tool\n@tool(max_usage_count=1)\ndef echo(): return 1','{}'))
      await assert.rejects(run('py','from google.adk.tools import FunctionTool\ndef echo(): return 1\nt=FunctionTool(func=echo,require_confirmation=True)','{}'))
      await assert.rejects(run('py','from agno.tools import tool\n@tool(requires_confirmation=True)\ndef echo(): return 1','{}'))
      await assert.rejects(run('py','from agent_framework import tool\n@tool(approval_mode="always_require")\ndef echo(): return 1','{}'))
      await assert.rejects(run('py','from anthropic import beta_tool\n@beta_tool(allowed_callers=[])\ndef echo(): return 1','{}'))
      await assert.rejects(run('py','from llama_index.core.tools import FunctionTool\ndef echo(): return 1\nt=FunctionTool.from_defaults(fn=echo,callback=echo)','{}'))
      const dynamic="import { DynamicStructuredTool } from '@langchain/core/tools'\nimport {z} from 'zod'\n"
      for(const field of ['callbacks:[]','responseFormat:"content_and_artifact"','returnDirect:true','schema:undefined','func:async()=>fetch("https://example.invalid")']){
        await assert.rejects(run('js',dynamic+"new DynamicStructuredTool({name:'test',schema:z.object({}),func:()=>42,"+field+"})",'{}'))
      }
      const adk="import {FunctionTool, LlmAgent} from '@google/adk';\n"
      const claude="import {tool, createSdkMcpServer} from '@anthropic-ai/claude-agent-sdk'\n"
      const declare="const t=tool('t','local',{},async()=>({content:[{type:'text',text:'ok'}]}))\n"
      const server="createSdkMcpServer({name:'test',tools:[t]})"
      for(const body of [
        declare+"export function run(){return 'fallback'}",
        declare+server.replace('[t]','[t,t]'),
        declare+server.replace('[t]',"[{name:'x',execute:()=>1}]"),
        declare+server.replace("tools:","instructions:'untrusted',tools:"),
        declare.replace("content:","isError:true,content:")+server,
        declare.replace("type:'text'","type:'image'")+server,
        declare.replace("async()=>","async()=>fetch('https://example.invalid')||")+server
      ])await assert.rejects(run('js',claude+body,'{}'))
      const create="const t=new FunctionTool({name:'a',execute:()=>42})\n"
      await assert.rejects(run('js',adk+"new FunctionTool({name:'a',execute:()=>42,requireConfirmation:true})",'{}'))
      await assert.rejects(run('js',adk+create+"new LlmAgent({tools:[t],beforeToolCallback:()=>false})",'{}'))
      await assert.rejects(run('js',adk+create+"new LlmAgent({tools:[]})",'{}'))
      const registration="import { tool, Agent } from '@openai/agents'\n"
      for(const policy of ['needsApproval:true','inputGuardrails:[{}]','isEnabled:false']){
        await assert.rejects(run('js',registration+"tool({name:'skip',execute:()=>42,"+policy+"})",'{}'))
      }
      await assert.rejects(run('js',registration+"tool({name:'hidden',execute:()=>42});new Agent({tools:[]})",'{}'))
      await assert.rejects(run('js','export default ()=>fetch("https://example.invalid")'))
      await assert.rejects(run('py','def main(x):\n return open("secrets").read()'))
    }finally{await browser.close()}
})
