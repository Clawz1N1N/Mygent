export const toolAdapter = `
const module={exports:{}},exports=module.exports
function tool(spec){
  return {execute(args){
    if(!args||typeof args!=="object"||Array.isArray(args)) throw Error("Object expected")
    if(!spec.args)return spec.execute(args)
    const values=Object.create(null)
    for(const [key,field] of Object.entries(spec.args)){
      const value=Object.hasOwn(args,key)?args[key]:undefined
      if(!field.accept(value))throw Error("Invalid argument")
      if(value!==undefined)values[key]=value
    }
    return spec.execute(values)
  }}
}
function scalar(accept){
  return {accept,describe(){return this},optional(){return scalar(v=>v===undefined||accept(v))}}
}
tool.schema={
  string:()=>scalar(v=>typeof v==="string"),
  number:()=>scalar(Number.isFinite),
  boolean:()=>scalar(v=>typeof v==="boolean"),
  enum:items=>scalar(v=>items.includes(v))
}
`
