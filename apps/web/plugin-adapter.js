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
function tool(spec,options){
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
    array(){return tool.schema.array(this)}
  }
}
const __mgScalar=check=>__mgField(v=>v).refine(check)
tool.schema={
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
const __mgType={
  Object:tool.schema.object, Optional:tool.schema.optional, Array:tool.schema.array,
  Union:tool.schema.union, Literal:tool.schema.literal, Boolean:tool.schema.boolean,
  String:tool.schema.string, Number:tool.schema.number, Integer:()=>tool.schema.number().int()
}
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
class __mgMcpServer {
  registerTool(name,spec,execute){
    if(typeof name!=="string"||!name||__mgTools.has(name)||typeof execute!=="function")throw Error("Invalid registration")
    __mgTools.set(name,{execute:async args=>__mgContent(await execute(__mgArgs(spec.inputSchema,args)))})
  }
}
async function __mgPi(register,arg){
  const map=new Map()
  await register({registerTool(spec){
    if(!spec.name||map.has(spec.name))throw Error("Duplicate or missing name")
    map.set(spec.name,spec)
  }})
  const [spec,args]=__mgSelect(map,arg)
  const result=await spec.execute("mygent",spec.parameters.parse(args))
  return __mgContent(result)
}
async function __mgInvoke(arg,pi){
  const p=module.exports
  if(pi)return __mgPi(p,arg)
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
export const pythonAdapter=String.raw`
import json as _mg_json
_mg_tools={}
def _mg_tool(fn=None, name=None, **kw):
    if isinstance(fn,str):
        name,fn=fn,None
    name=kw.get("name_override") or name
    def register(f):
        key=name or f.__name__
        if key in _mg_tools: raise ValueError()
        _mg_tools[key]=f
        return f
    return register(fn) if fn else register
class _MgMCP:
    def __init__(self,*a,**kw): pass
    def tool(self,*a,**kw): return _mg_tool(*a,**kw)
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
