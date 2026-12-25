// Evaluated only inside the isolated QuickJS and MicroPython guests.
// The Rust interpreter uses these same snippets. Keep the delimiters intact.
export const toolAdapter=String.raw`
const module={exports:{}},exports=module.exports
function __mgRecord(v){return v!==null&&typeof v==="object"&&!Array.isArray(v)}
function __mgParse(spec,value){
  if(!__mgRecord(value))throw Error("Object expected")
  if(!spec)return value
  const out=Object.create(null)
  for(const [key,schema] of Object.entries(spec)){
    const parsed=schema.parse(Object.hasOwn(value,key)?value[key]:undefined)
    if(parsed!==undefined)out[key]=parsed
  }
  return out
}
function __mgArgs(schema,args){
  return typeof schema?.parse==="function"?schema.parse(args):__mgParse(schema,args)
}
function __mgTool(spec,options){
  const fn=typeof spec==="function"?spec:spec.execute
  const schema=options?.schema??spec.inputSchema??spec.parameters??spec.args
  return {async execute(args){
    const value=await fn(__mgArgs(schema,args))
    return typeof value==="string"?value:JSON.stringify(value)
  }}
}
function __mgField(parse){
  return {
    parse,describe(){return this},
    optional(){return __mgField(v=>v===undefined?v:parse(v))},
    nullable(){return __mgField(v=>v===null?v:parse(v))},
    default(value){return __mgField(v=>parse(v===undefined?value:v))},
    refine(check){return __mgField(v=>{const value=parse(v);if(!check(value))throw Error("Invalid argument");return value})},
    min(min){return this.refine(v=>(typeof v==="number"?v:v.length)>=min)},
    max(max){return this.refine(v=>(typeof v==="number"?v:v.length)<=max)},
    int(){return this.refine(Number.isInteger)},
    array(){return __mgTool.schema.array(this)}
  }
}
const __mgScalar=check=>__mgField(v=>v).refine(check)
__mgTool.schema={
  string:()=>__mgScalar(v=>typeof v==="string"),
  number:()=>__mgScalar(Number.isFinite),
  boolean:()=>__mgScalar(v=>typeof v==="boolean"),
  literal:item=>__mgScalar(v=>v===item),
  enum:items=>__mgScalar(v=>items.includes(v)),
  optional:field=>field.optional(),
  array:field=>__mgField(v=>{if(!Array.isArray(v))throw Error("Array expected");return v.map(field.parse)}),
  object:fields=>__mgField(v=>__mgParse(fields,v)),
  union:fields=>__mgField(v=>{for(const field of fields){try{return field.parse(v)}catch{}}throw Error("Invalid union")})
}
let tool=__mgTool
function __mgSelect(map,arg){
  const args=JSON.parse(arg)
  if(map.size===1)return [map.values().next().value,args]
  if(!map.has(args.name)||!__mgRecord(args.arguments))throw Error("Choose a named tool")
  return [map.get(args.name),args.arguments]
}
function __mgContent(result){
  if(result.isError||!Array.isArray(result.content)||result.content.some(c=>c.type!=="text"||typeof c.text!=="string"))throw Error("Only successful text results are supported")
  return result.content.map(c=>c.text).join("\n")
}
// An in-guest registry only. No MCP transport is exposed to this module.
const __mgTools=new Map()
function __mgRegister(name,cmd){
  if(typeof name!=="string"||!name||__mgTools.has(name))throw Error("Invalid or duplicate tool name")
  __mgTools.set(name,cmd)
  return cmd
}
async function __mgInvoke(arg,pi,factories=[]){
  const p=module.exports
  if(typeof __mgClaudeServerRequired!=="undefined"&&__mgClaudeServerRequired&&!__mgTools.size)throw Error("No Claude server registered")
  if(pi)return __mgPi(p,arg)
  if(factories.length){
    for(const factory of factories){
      const hooks=await factory(Object.freeze({}))
      if(!__mgRecord(hooks?.tool)||Object.keys(hooks).some(k=>k!=="tool"))throw Error("Only standalone OpenCode tools are supported")
      for(const [name,spec] of Object.entries(hooks.tool)){
        if(typeof spec?.execute!=="function")throw Error("Invalid OpenCode tool")
        __mgRegister(name,__mgCodeTool(spec))
      }
    }
    if(!__mgTools.size)throw Error("Missing OpenCode tools")
  }
  if(__mgTools.size){
    const [cmd,args]=__mgSelect(__mgTools,arg)
    return cmd.execute(args)
  }
  const fn=typeof transform==="function"?transform:typeof run==="function"?run:typeof p==="function"?p:p.transform||p.run
  if(typeof fn==="function")return fn(arg)
  if(typeof execute==="function")return execute(JSON.parse(arg))
  if(typeof p.execute==="function")return p.execute(JSON.parse(arg))
  const [cmd,args]=__mgSelect(new Map(Object.entries(p)),arg)
  return cmd.execute(args)
}
`
// OpenCode and Kilo Code support an output envelope. Return only its text.
// Unsupported hooks, access policies and file attachments cannot be ignored.
export const codeToolAdapter=String.raw`
function __mgCodeTool(spec){
  if(!__mgRecord(spec)||typeof spec.execute!=="function"||
     Object.keys(spec).some(k=>!["execute","description","args"].includes(k)))throw Error("Unsupported code tool")
  const context=Object.freeze({agent:"mygent",abort:Object.freeze({aborted:false})})
  return {async execute(args){
    const out=await spec.execute(__mgArgs(spec.args,args),context)
    if(typeof out==="string")return out
    if(!__mgRecord(out)||typeof out.output!=="string"||
       Object.keys(out).some(k=>!["title","output","metadata","attachments"].includes(k))||
       ("attachments" in out&&(!Array.isArray(out.attachments)||out.attachments.length)))throw Error("Expected text output")
    return out.output
  }}
}
__mgCodeTool.schema=__mgTool.schema
tool=__mgCodeTool
`
// Vercel AI SDK declarative JSON Schema subset. Reject unimplemented keywords,
// callback validators and tools requiring a provider, runtime context or approval.
export const vercelAdapter=String.raw`
function __mgAIFields(o,keys){
  if(!__mgRecord(o)||Object.keys(o).some(k=>!keys.includes(k)))throw Error("Unsupported AI SDK option")
}
function jsonSchema(s){
  if(arguments.length!==1||!__mgRecord(s))throw Error("Unsupported validator")
  const z=__mgTool.schema
  const keys=["type","description","title","enum"]
  let field
  switch(s.type){
    case "object":{
      keys.push("properties","required","additionalProperties")
      const props=s.properties??{},required=s.required??[]
      if(!__mgRecord(props)||!Array.isArray(required)||required.some(k=>typeof k!=="string"||!Object.hasOwn(props,k))||
         ("additionalProperties" in s&&typeof s.additionalProperties!=="boolean"))throw Error("Invalid object schema")
      const fields=Object.entries(props).map(([k,v])=>[k,jsonSchema(v)])
      field=__mgField(v=>{
        if(!__mgRecord(v)||required.some(k=>!Object.hasOwn(v,k))||
           s.additionalProperties===false&&Object.keys(v).some(k=>!Object.hasOwn(props,k)))throw Error("Invalid object")
        for(const [k,f] of fields)if(Object.hasOwn(v,k))f.parse(v[k])
        return v
      })
      break
    }
    case "array":keys.push("items");field=z.array(jsonSchema(s.items));break
    case "string":field=z.string();break
    case "integer":field=z.number().int();break
    case "number":field=z.number();break
    case "boolean":field=z.boolean();break
    case "null":field=z.literal(null);break
    default:throw Error("Unsupported schema type")
  }
  const numeric=s.type==="integer"||s.type==="number"
  if(numeric||s.type==="array"||s.type==="string"){
    const pair=numeric?["minimum","maximum"]:s.type==="array"?["minItems","maxItems"]:["minLength","maxLength"]
    const size=v=>numeric?v:s.type==="string"?Array.from(v).length:v.length
    keys.push(...pair)
    for(const k of pair)if(k in s&&(!Number.isFinite(s[k])||!numeric&&(!Number.isInteger(s[k])||s[k]<0)))throw Error("Invalid bound")
    const [min,max]=pair
    if(min in s)field=field.refine(v=>size(v)>=s[min])
    if(max in s)field=field.refine(v=>size(v)<=s[max])
  }
  __mgAIFields(s,keys)
  if("enum" in s){
    if(!Array.isArray(s.enum)||s.enum.some(v=>v!==null&&typeof v==="object"))throw Error("Unsupported enum")
    field=field.refine(v=>s.enum.includes(v))
  }
  return field
}
tool=spec=>{
  __mgAIFields(spec,["description","title","inputSchema","parameters","outputSchema","execute"])
  const input=spec.inputSchema??spec.parameters
  if(typeof input?.parse!=="function"||typeof spec.execute!=="function"||spec.execute.length>1||
     ("outputSchema" in spec&&typeof spec.outputSchema?.parse!=="function"))throw Error("Unsupported AI SDK tool")
  return {async execute(args){
    const result=await spec.execute(input.parse(args))
    const out=spec.outputSchema?spec.outputSchema.parse(result):result
    return typeof out==="string"?out:JSON.stringify(out)
  }}
}
`
export const piAdapter=String.raw`
function __mgBounds(field,options={},min,max){
  for(const [key,value] of Object.entries(options)){
    if(["description","title","default","examples"].includes(key))continue
    if(typeof value!=="number")throw Error("Unsupported TypeBox constraint")
    if(key===min)field=field.min(value)
    else if(key===max)field=field.max(value)
    else throw Error("Unsupported TypeBox constraint")
  }
  return field
}
const __mgType={
  Object:tool.schema.object, Optional:tool.schema.optional,
  Union:tool.schema.union, Literal:tool.schema.literal, Boolean:tool.schema.boolean,
  Array:(t,o)=>__mgBounds(tool.schema.array(t),o,"minItems","maxItems"),
  String:o=>__mgBounds(tool.schema.string(),o,"minLength","maxLength"),
  Number:o=>__mgBounds(tool.schema.number(),o,"minimum","maximum"),
  Integer:o=>__mgBounds(tool.schema.number().int(),o,"minimum","maximum")
}
function StringEnum(values){
  if(!Array.isArray(values)||!values.length||values.some(v=>typeof v!=="string"))throw Error("Invalid enum")
  return tool.schema.enum(values)
}
async function __mgPi(register,arg){
  const map=new Map(),starts=[]
  await register({
    registerTool(spec){
      if(!spec.name||map.has(spec.name))throw Error("Duplicate or missing name")
      if(spec.defaultActive===false||!["direct","model-only"].includes(spec.exposure??"direct"))throw Error("Inactive tool")
      map.set(spec.name,spec)
    },
    on(event,fn){
      if(event!=="session_start"||typeof fn!=="function")throw Error("Unsupported Pi event")
      starts.push(fn)
    }
  })
  for(const fn of starts.slice())await fn(Object.freeze({type:"session_start"}))
  const [spec,args]=__mgSelect(map,arg)
  const result=await spec.execute("mygent",spec.parameters.parse(args),Object.freeze({aborted:false}))
  return __mgContent(result)
}
`
export const pythonAdapter=String.raw`
import json as _mg_json
_mg_tools={}
# Unsupported approval, guardrail and lifecycle parameters must fail closed.
def _mg_tool(fn=None, name=None, *, name_override=None, description=None, description_override=None):
    if isinstance(fn,str):
        name,fn=fn,None
    name=name_override or name
    def register(f):
        key=name or f.__name__
        if key in _mg_tools: raise ValueError()
        _mg_tools[key]=f
        return f
    return register(fn) if fn else register
# Only accept standalone declarations. Reject context injection and hooks.
def _mg_strands(fn=None, *, name=None, description=None):
    if fn is not None and not callable(fn): raise TypeError()
    if name is not None and (not isinstance(name,str) or not name): raise ValueError()
    return _mg_tool(fn,name)
# Reject decorators requiring policy enforcement, hooks or a host SDK.
def _mg_crew(fn=None):
    if isinstance(fn,str): return _mg_strands(name=fn)
    return _mg_strands(fn)
def _mg_kernel(func=None,name=None,description=None):
    return _mg_strands(func,name=name,description=description)
def _mg_sdk(func=None,*,name=None,description=None):
    return _mg_strands(func,name=name,description=description)
def _mg_adk(func):
    if not callable(func): raise TypeError()
    return _mg_strands(func)
class _MgFunctionTool:
    @staticmethod
    def from_defaults(fn=None,*,name=None,description=None,async_fn=None):
        if (fn is None)==(async_fn is None): raise TypeError()
        return _mg_strands(fn or async_fn,name=name,description=description)
class _MgMCP:
    def __init__(self,name=None,*,instructions=None): pass
    def tool(self,*a,**kw): return _mg_tool(*a,**kw)
    def add_tool(self,fn,name=None,title=None,description=None):
        if not callable(fn): raise TypeError()
        _mg_strands(fn,name=name)
    def resource(self,*a,**kw): return lambda f:f
    def prompt(self,*a,**kw): return lambda f:f
def _mg_invoke(text):
    args=_mg_json.loads(text)
    if len(_mg_tools)==1:
        fn=next(iter(_mg_tools.values()))
    else:
        fn=_mg_tools[args["name"]]
        args=args["arguments"]
    if not isinstance(args,dict): raise TypeError()
    value=fn(**args)
    # Drive a coroutine only if it can finish without external I/O.
    if hasattr(value,"send"):
        try: value.send(None)
        except StopIteration as done: value=done.value
        else: raise TypeError()
    return value if isinstance(value,str) else _mg_json.dumps(value)
`
// FastMCP's filesystem provider discovers standalone definitions. In an
// explicit server only its registered tools are public, not every decorator.
export const fastMcpAdapter=String.raw`
_mg_defs={}
_mg_server=False
def _mg_fast(name_or_fn=None,*,name=None,title=None,description=None,tags=None):
    if isinstance(name_or_fn,str):
        if name is not None: raise ValueError()
        name,name_or_fn=name_or_fn,None
    if name is not None and (not isinstance(name,str) or not name): raise ValueError()
    if tags is not None and (not isinstance(tags,set) or any(not isinstance(t,str) for t in tags)): raise TypeError()
    def register(fn):
        if not callable(fn) or fn in _mg_defs: raise TypeError()
        _mg_defs[fn]=name or fn.__name__
        return fn
    return register if name_or_fn is None else register(name_or_fn)
class _MgFastTool:
    @staticmethod
    def from_function(fn,**kw):
        if not callable(fn): raise TypeError()
        return _mg_fast(fn,**kw)
class _MgFastMCP(_MgMCP):
    def __init__(self,name=None,*,instructions=None):
        global _mg_server
        if _mg_server: raise ValueError()
        _mg_server=True
    def add_tool(self,tool):
        if not callable(tool): raise TypeError()
        return _mg_strands(tool,name=_mg_defs.get(tool))
    def tool(self,name_or_fn=None,**kw):
        item=_mg_fast(name_or_fn,**kw)
        if callable(name_or_fn): return self.add_tool(item)
        return lambda fn:self.add_tool(item(fn))
def _mg_discover():
    if not _mg_server:
        for fn,name in _mg_defs.items(): _mg_strands(fn,name=name)
`
export const smolClassAdapter=String.raw`
def _mg_matches(kind,v):
    types={"string":str,"integer":int,"boolean":bool,"object":dict,"array":list}
    if kind=="number": return type(v) in (int,float)
    return kind=="any" or (kind in types and type(v) is types[kind])
def _mg_bind(cls):
    if not isinstance(cls.name,str) or not cls.name or not isinstance(cls.inputs,dict): raise TypeError()
    def invoke(**args):
        if any(k not in cls.inputs for k in args): raise TypeError()
        for k,schema in cls.inputs.items():
            if schema.get("nullable") is True and args.get(k) is None: continue
            if k not in args or not _mg_matches(schema["type"],args[k]): raise TypeError()
        tool=cls()
        tool.setup()
        result=tool.forward(**args)
        if not _mg_matches(cls.output_type,result): raise TypeError()
        return result
    _mg_tool(invoke,name=cls.name)
def _mg_collect(items):
    for cls in items:
        if isinstance(cls,type) and cls is not _MgTool and issubclass(cls,_MgTool): _mg_bind(cls)
_mg_collect(list(globals().values()))
`
// Standalone Python function wrappers. Never silently discard a custom
// schema, dispatch hook, dependency injection or strict validation request.
export const pythonFunctionAdapter=String.raw`
class _MgStructured:
    @staticmethod
    def from_function(func=None,coroutine=None,name=None,description=None,return_direct=False,args_schema=None,infer_schema=True,*,response_format="content"):
        if (func is None)==(coroutine is None): raise TypeError()
        if return_direct is not False or args_schema is not None or infer_schema is not True or response_format!="content": raise ValueError()
        fn=coroutine if func is None else func
        if not callable(fn): raise TypeError()
        return _mg_strands(fn,name=name,description=description)
def _mg_autogen(func,description,name=None,global_imports=(),strict=False):
    if not callable(func) or not isinstance(description,str): raise TypeError()
    if global_imports not in ((),[]) or strict is not False: raise ValueError()
    return _mg_strands(func,name=name,description=description)
`
// Haystack standalone functions and stateless tools with explicit schemas.
export const haystackAdapter=String.raw`
def _mg_hay_decorator(function=None,*,name=None,description=None):
    return _mg_strands(function,name=name,description=description)
def _mg_hay_function(function,name=None,description=None):
    if not callable(function): raise TypeError()
    return _mg_hay_decorator(function,name=name,description=description)
def _mg_hay_tool(name,description,parameters,function=None,*,async_function=None):
    if (function is None)==(async_function is None): raise TypeError()
    fn=async_function if function is None else function
    return _mg_schema_tool(name,parameters,fn)
`
// Hermes register(ctx) may only bind isolated, stateless argument handlers.
export const hermesAdapter=String.raw`
class _MgHermes:
    def register_tool(self,name,toolset,schema,handler,*,description="",emoji="",is_async=False):
        if not isinstance(toolset,str) or not toolset or not callable(handler) or type(is_async) is not bool: raise TypeError()
        if schema.get("name",name)!=name or any(k not in ("name","description","parameters") for k in schema): raise ValueError()
        def invoke(**args): return handler(args)
        _mg_schema_tool(name,schema["parameters"],invoke)
`
export const openaiFunctionAdapter=String.raw`
class _MgToolContext:
    def __init__(self,name,text):
        self.tool_name=name
        self.tool_arguments=text
def _mg_openai(name,description,params_json_schema,on_invoke_tool,strict_json_schema=True,*,is_enabled=True):
    if not isinstance(description,str) or not callable(on_invoke_tool): raise TypeError()
    if type(strict_json_schema) is not bool or is_enabled is not True: raise ValueError()
    def invoke(**args):
        raw=_mg_json.dumps(args)
        return on_invoke_tool(_MgToolContext(name,raw),raw)
    return _mg_schema_tool(name,params_json_schema,invoke,strict_json_schema)
`
// Compile schemas before registration. Unsupported constraints reject the
// declaration even if their optional field does not appear in the request.
export const schemaToolAdapter=String.raw`
def _mg_validator(schema,strict):
    kind=schema["type"]
    types={"boolean":bool,"integer":int,"number":(int,float),"string":str,"array":list,"object":dict,"null":type(None)}
    keys=("type","description","title","enum")
    choices=schema.get("enum")
    if "enum" in schema and (not isinstance(choices,list) or not choices): raise ValueError()
    if kind=="object":
        keys+=("properties","required","additionalProperties")
        props=schema.get("properties",{})
        required=schema.get("required",[])
        extra=schema.get("additionalProperties",not strict)
        if not isinstance(props,dict) or type(extra) is not bool or not isinstance(required,list) or any(k not in props for k in required): raise TypeError()
        if strict and extra: raise ValueError()
        fields={k:_mg_validator(v,strict) for k,v in props.items()}
        if strict: required=fields
    if kind=="array":
        keys+=("items",)
        items=_mg_validator(schema["items"],strict) if "items" in schema else None
        if strict and not items: raise ValueError()
    if kind not in types or any(k not in keys for k in schema): raise ValueError()
    def check(v):
        if not isinstance(v,types[kind]) or type(v) is bool and kind!="boolean": raise TypeError()
        if choices and not any(type(v) is type(e) and v==e for e in choices): raise ValueError()
        if kind=="object":
            if any(k not in v for k in required): raise TypeError()
            for key,item in v.items():
                if key in fields: fields[key](item)
                elif not extra: raise TypeError()
        if kind=="array" and items:
            for item in v: items(item)
    return check
def _mg_schema_tool(name,parameters,fn,strict=False):
    if not callable(fn) or not isinstance(name,str) or not name or parameters["type"]!="object": raise TypeError()
    check=_mg_validator(parameters,strict)
    def invoke(**args):
        check(args)
        return fn(**args)
    _mg_tool(invoke,name=name)
    return fn
`
export const pythonAgentAdapter=String.raw`
# A declared agent can only expose pure local tools, never its model or instructions.
def _mg_functions(tools):
    for fn in tools:
        if not any(fn is other for other in _mg_tools.values()): _mg_adk(fn)
    if len(tools)!=len(_mg_tools): raise ValueError()
def _mg_adk_agent(*,name,model="",instruction="",description="",tools):
    if not isinstance(instruction,str) or not isinstance(model,str): raise TypeError()
    _mg_functions(tools)
class _MgPydantic:
    def __init__(self,model=None,*,name=None,instructions="",system_prompt="",tools=()):
        if model is not None and not isinstance(model,str): raise TypeError()
        if not isinstance(instructions,str) or not isinstance(system_prompt,str): raise TypeError()
        _mg_functions(tools)
    def tool_plain(self,func=None,*,name=None,description=None):
        return _mg_sdk(func,name=name,description=description)
`
// LangChain JS DynamicTool and DynamicStructuredTool. Standalone functions
// only. Never supply an invented run manager, callback chain or runtime context.
export const langchainAdapter=String.raw`
function __mgDynamic(spec,structured){
  const fields=["name","description","func","tags","metadata","responseFormat","returnDirect"]
  if(structured)fields.push("schema")
  if(!__mgRecord(spec)||Object.keys(spec).some(k=>!fields.includes(k))||
     typeof spec.func!=="function"||spec.func.length>1||spec.returnDirect||
     (spec.responseFormat!==undefined&&spec.responseFormat!=="content")||
     (structured&&typeof spec.schema?.parse!=="function"))throw Error("Unsupported LangChain context or schema")
  const fn=spec.func
  return __mgRegister(spec.name,{async execute(args){
    if(!structured&&__mgRecord(args))args=args.input
    if(!structured&&typeof args!=="string")throw Error("String input expected")
    const value=await fn(structured?spec.schema.parse(args):args)
    return typeof value==="string"?value:JSON.stringify(value)
  }})
}
class DynamicTool {
  constructor(spec){return __mgDynamic(spec,false)}
}
class DynamicStructuredTool {
  constructor(spec){return __mgDynamic(spec,true)}
}
`
export const sdkAdapter=String.raw`
// SDK declarations only. A guest cannot run another model, grant approval,
// supply a privileged request context, or silently ignore a guardrail.
function __mgSdkTool(spec){
  if(typeof spec.execute!=="function"||spec.needsApproval||spec.requireApproval||spec.inputGuardrails?.length||
    spec.outputGuardrails?.length||spec.requestContextSchema||spec.isEnabled!==undefined)
    throw Error("Tool requires its original policy or context")
  return __mgRegister(spec.name??spec.id,{async execute(args){
    const value=await spec.execute(__mgArgs(spec.parameters??spec.inputSchema,args))
    const out=spec.outputSchema?spec.outputSchema.parse(value):value
    return typeof out==="string"?out:JSON.stringify(out)
  }})
}
class __mgAgent {
  constructor(spec){
    if(!Array.isArray(spec.tools)||new Set(spec.tools).size!==__mgTools.size||
      spec.tools.some(v=>![...__mgTools.values()].includes(v))||
      spec.inputGuardrails?.length||spec.outputGuardrails?.length||spec.handoffs?.length)
      throw Error("Unsupported agent runtime")
    this.tools=spec.tools
  }
}
`
export const adkAdapter=String.raw`
function __mgAdkFields(obj,allowed){
  if(Object.keys(obj).some(k=>!allowed.includes(k)))throw Error("Unsupported ADK policy or context")
}
class FunctionTool {
  constructor(spec){
    __mgAdkFields(spec,["name","description","parameters","execute"])
    return __mgSdkTool(spec)
  }
}
class LlmAgent extends __mgAgent {
  constructor(spec){
    __mgAdkFields(spec,["name","description","model","instruction","tools"])
    super(spec)
  }
}
const Agent=LlmAgent
`
export const claudeJsAdapter=String.raw`
const __mgClaudeTools=new Map()
function __mgClaudeFields(value,keys){
  if(!__mgRecord(value)||Object.keys(value).some(k=>!keys.includes(k)))throw Error("Unsupported Claude tool settings")
}
tool=function(name,description,inputSchema,handler,extras={}){
  __mgClaudeFields(extras,["annotations","searchHint","alwaysLoad"])
  if(typeof description!=="string"||!__mgRecord(inputSchema)||typeof handler!=="function")throw Error("Invalid Claude tool")
  const definition=Object.freeze({name,description,inputSchema,handler})
  const cmd={execute:async args=>__mgContent(await handler(__mgParse(inputSchema,args),Object.freeze({})))}
  __mgClaudeTools.set(definition,cmd)
  if(!__mgClaudeServerRequired)__mgRegister(name,cmd)
  return definition
}
function createSdkMcpServer(spec){
  __mgClaudeFields(spec,["name","version","tools","alwaysLoad"])
  if(typeof spec.name!=="string"||!spec.name||!Array.isArray(spec.tools)||!spec.tools.length)throw Error("Missing Claude tools")
  for(const def of spec.tools){
    if(!__mgClaudeTools.has(def))throw Error("Invalid Claude tool declaration")
    __mgRegister(def.name,__mgClaudeTools.get(def))
  }
  return Object.freeze({name:spec.name})
}
`
export const claudeAdapter=String.raw`
def _mg_claude_tool(name,description,input_schema):
    def register(fn):
        async def invoke(**args):
            if len(args)!=len(input_schema): raise TypeError()
            for k,t in input_schema.items():
                if not (type(args[k]) is t or t is float and type(args[k]) is int): raise TypeError()
            result=await fn(args)
            if result.get("is_error") or result.get("isError"): raise ValueError()
            parts=[]
            for c in result["content"]:
                if c["type"]!="text": raise TypeError()
                parts.append(c["text"])
            return "\n".join(parts)
        _mg_tool(invoke,name)
        return fn
    return register
def _mg_claude():
    import sys
    class Module: pass
    def unavailable(*a,**kw): raise TypeError()
    mod=Module()
    mod.tool=_mg_claude_tool
    mod.ClaudeAgentOptions=mod.create_sdk_mcp_server=unavailable
    sys.modules["claude_agent_sdk"]=mod
    types=Module()
    types.Any=object
    sys.modules["typing"]=types
    sys.modules["asyncio"]=Module()
_mg_claude()
`
export const mcpAdapter=String.raw`
class __mgMcpServer {
  tool(name,...parts){
    const execute=parts.pop()
    if(typeof parts[0]==="string")parts.shift()
    if(parts.length>1)throw Error("Unsupported registration")
    this.registerTool(name,{inputSchema:parts[0]},execute)
  }
  registerTool(name,spec,execute){
    if(typeof execute!=="function")throw Error("Invalid registration")
    __mgRegister(name,{execute:async args=>__mgContent(await execute(__mgArgs(spec.inputSchema,args)))})
  }
}
`

// Shared allowlist. Only these local bindings are made available to MicroPython.
export const pythonBindings=String.raw`
fastmcp FastMCP _MgFastMCP
fastmcp.tools tool _mg_fast
fastmcp.tools.function_tool tool _mg_fast
fastmcp.tools Tool _MgFastTool
fastmcp.tools.base Tool _MgFastTool
mcp.server FastMCP _MgMCP
strands tool _mg_strands
google.adk Agent _mg_adk_agent
google.adk.agents Agent _mg_adk_agent
google.adk.agents.llm_agent Agent _mg_adk_agent
google.adk.agents LlmAgent _mg_adk_agent
google.adk.agents.llm_agent LlmAgent _mg_adk_agent
pydantic_ai Agent _MgPydantic
google.adk.tools FunctionTool _mg_adk
google.adk.tools.function_tool FunctionTool _mg_adk
agno.tools tool _mg_sdk
agno.tools.decorator tool _mg_sdk
agent_framework tool _mg_sdk
anthropic beta_tool _mg_sdk
anthropic async_beta_tool _mg_sdk
crewai.tools tool _mg_crew
semantic_kernel.functions kernel_function _mg_kernel
llama_index.core.tools FunctionTool _MgFunctionTool
mcp.server.fastmcp FastMCP _MgMCP
mcp.server.mcpserver MCPServer _MgMCP
langchain_core.tools tool _mg_tool
langchain_core.tools StructuredTool _MgStructured
langchain_core.tools.structured StructuredTool _MgStructured
autogen_core.tools FunctionTool _mg_autogen
haystack.tools Tool _mg_hay_tool
haystack.tools.tool Tool _mg_hay_tool
haystack.tools tool _mg_hay_decorator
haystack.tools.from_function tool _mg_hay_decorator
haystack.tools create_tool_from_function _mg_hay_function
haystack.tools.from_function create_tool_from_function _mg_hay_function
langchain.tools tool _mg_tool
smolagents tool _mg_tool
agents function_tool _mg_tool
agents.tool function_tool _mg_tool
agents FunctionTool _mg_openai
agents.tool FunctionTool _mg_openai
agents ToolContext _MgToolContext
agents.tool_context ToolContext _MgToolContext
smolagents Tool _MgTool
smolagents.tools Tool _MgTool
`
export const pythonModules=String.raw`
class _MgTool:
    def setup(self): pass
def _mg_install(path,name,value):
    import sys
    class Module: pass
    key=""
    parent=None
    for part in path.split("."):
        key=(key+"." if key else "")+part
        if key not in sys.modules: sys.modules[key]=Module()
        module=sys.modules[key]
        if parent is not None: setattr(parent,part,module)
        parent=module
    setattr(parent,name,value)
`
