// Explicit source test. Never opens the actual input worker.
import {serve} from '../tools/control-host.mjs'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {spawn,execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'

const jpeg=execFileSync(process.platform==='win32'?'python':'python3',
  ['-c','from PIL import Image; import sys; Image.new("RGB",(20,10)).save(sys.stdout.buffer,"JPEG")'])
const updated=execFileSync(process.platform==='win32'?'python':'python3',
  ['-c','from PIL import Image; import sys; Image.new("RGB",(20,10),"white").save(sys.stdout.buffer,"JPEG")'])
const calls=[]
let actions=0
const host=await serve({portal:false,worker:()=>({
  close(){calls.push('close')},
  async call(req){
    calls.push(req.op)
    if(req.op==='start')return {targets:[{title:'Sample',id:'synthetic'}]}
    if(req.op==='frame'){
      assert.equal(req.target,'synthetic')
      if(req.reuse)assert.equal(req.settle,true)
      if(actions===2)return {width:20,height:10,unchanged:false,bytes:updated}
      return {width:20,height:10,unchanged:!!req.reuse,bytes:req.reuse?Buffer.alloc(0):jpeg}
    }
    assert.deepEqual(req.actions,[{type:'click',x:2+actions++,y:3,button:'left',count:1}])
    return {}
  }
})})
const api=createServer(async(req,res)=>{
  const chunks=[]
  for await(const chunk of req)chunks.push(chunk)
  const body=JSON.parse(Buffer.concat(chunks))
  assert.equal(req.headers.authorization,undefined)
  assert.equal(body.messages.length,2)
  assert.equal(body.messages[1].content[1].image_url.url,'data:image/jpeg;base64,'+(actions===2?updated:jpeg).toString('base64'))
  calls.push('plan')
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify([{type:'click',x:2+actions,y:3}])}}]}))
})
try{
  api.listen(0,'127.0.0.1')
  await once(api,'listening')
  const child=spawn('cargo',['+1.99.1','test','--manifest-path','apps/rune/Cargo.toml','--locked','--offline','--lib','synthetic_feedback','--','--ignored'],{
    windowsHide:true,stdio:'inherit',env:{...process.env,MYGENT_CONTROL_FIXTURE:'synthetic',MYGENT_FIXTURE_URL:'http://127.0.0.1:'+api.address().port}
  })
  assert.equal((await once(child,'exit'))[0],0)
  assert.deepEqual(calls,['start','frame','plan','act','frame','plan','act','frame','plan','close'])
}finally{api.close();host.close()}
