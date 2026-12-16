import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parseRecipe,studioPrompt,transformBinary} from '../apps/web/plugin-studio.js'

const transform={id:'code-label',kind:'transform',description:'Preserve Unicode and map ASCII',
  steps:['upper',{from:' ',to:'-'}],examples:[{input:'a b',output:'A-B'},{input:'Київ',output:'Київ'}]}

test('Plugin Studio embeds the reviewed creator skill offline',async()=>{
  const doc=await readFile(new URL('../docs/plugin-studio/SKILL.md',import.meta.url),'utf8')
  assert.ok(studioPrompt().endsWith(doc.replaceAll('\r\n','\n').trim()))
})

test('Studio accepts constrained recipes and rejects unsupported fields and misleading examples',()=>{
  const parse=p=>parseRecipe(JSON.stringify(p))
  assert.deepEqual(parse(transform),transform)
  for(const kind of ['command','agent','skill']){
    const recipe={id:'sample',kind,description:'Example',body:'Review $ARGUMENTS'}
    assert.deepEqual(parse(recipe),recipe)
    assert.throws(()=>parse({...recipe,hooks:[]}))
    assert.throws(()=>parse({...recipe,id:'../path'}))
    assert.throws(()=>parse({...recipe,body:'hidden\u202econtent'}))
    assert.throws(()=>parse({...recipe,body:'X'.repeat(16385)}))
  }
  assert.throws(()=>parse({...transform,steps:['unknown']}))
  assert.throws(()=>parse({...transform,steps:[{from:'a',to:'abc'}]}))
  assert.throws(()=>parse({...transform,examples:[{input:'same',output:'wrong'}]}))
})

test('Studio emits ABI 1 modules that transform only ASCII within page 31',async()=>{
  const source=transformBinary(transform.steps)
  const module=await WebAssembly.compile(source)
  assert.deepEqual(WebAssembly.Module.imports(module),[{module:'env',name:'memory',kind:'memory'}])
  assert.deepEqual(WebAssembly.Module.exports(module),[{name:'transform',kind:'function'}])
  const memory=new WebAssembly.Memory({initial:32,maximum:32})
  const {exports}=await WebAssembly.instantiate(module,{env:{memory}})
  const data=new Uint8Array(memory.buffer,31*65536)
  for(const [input,expected] of [['',''],['a b Київ 😀','A-B-Київ-😀'],['a'.repeat(65536),'A'.repeat(65536)]]){
    const bytes=new TextEncoder().encode(input)
    data.set(bytes)
    assert.equal(exports.transform(bytes.length),bytes.length)
    assert.equal(new TextDecoder().decode(data.slice(0,bytes.length)),expected)
  }
})
