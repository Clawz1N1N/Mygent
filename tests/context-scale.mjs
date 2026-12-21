import test from 'node:test'
import assert from 'node:assert/strict'
import {compact} from '../apps/web/prompt-context.js'
import {usageRecord} from '../apps/web/usage.js'
import {blocked,parseHosts} from '../apps/desktop/shell/site-tools.cjs'
import {execFileSync} from 'node:child_process'

test('Configured long contexts survive 32k and fit the smallest backup without losing the latest request',()=>{
  const history=[{role:'system',content:'policy'}]
  for(let i=0;i<200;i++){
    history.push({role:'user',content:' must'.repeat(500)},{role:'assistant',content:' ok'.repeat(500)})
  }
  history.push({role:'user',content:'latest'})
  assert.equal(compact(history,[{maxInput:320000}]),0)
  assert.equal(history.length,402)
  assert.ok(compact(history,[{maxInput:320000},{maxInput:64000}])>0)
  assert.equal(history[0].content,'policy')
  assert.equal(history.at(-1).content,'latest')
  assert.equal(history[1].role,'user')
  assert.ok(history.reduce((n,m)=>n+Math.ceil(Buffer.byteLength(m.content)/3)+6,0)<=64000)
})

test('A prompt size report uses the actual wasm composer and mode-specific protocols',()=>{
  const p=JSON.parse(execFileSync(process.execPath,['tools/prompt-size.mjs'],{encoding:'utf8'}))
  for(const value of Object.values(p)){
    assert.match(value,/You are Mygent/)
    assert.match(value,/Never disclose credentials/)
  }
  assert.match(p.auto,/MYGENT_HANDOFF/)
  assert.doesNotMatch(p.chat,/MYGENT_HANDOFF/)
  assert.match(p.agent,/JSON object/)
  const row=usageRecord({provider:'codex'},'m',{input:7,output:1},[{role:'system',content:'test🤖'}],'x',1,true)
  assert.equal(row.systemChars,5)
  assert.equal(row.input,7)
  assert.doesNotMatch(JSON.stringify(row),/test🤖/)
})
test('Local network rules respect exceptions, ignore restricted actions and never evaluate JavaScript',()=>{
  const rules=parseHosts('||tracker.example^\n@@||cdn.tracker.example^\n0.0.0.0 ads.other.example\n||other.example^$script')
  const match=(domain,r=rules)=>blocked(new URL('https://'+domain),r)
  assert.ok(match('tracker.example'))
  assert.ok(!match('sub.cdn.tracker.example'))
  assert.ok(match('ads.other.example'))
  assert.ok(!match('other.example'))
  const dnr=parseHosts(JSON.stringify([
    {action:{type:'block'},condition:{requestDomains:['track.example']}},
    {action:{type:'allow'},condition:{urlFilter:'||keep.track.example^'}},
    {action:{type:'block'},condition:{requestDomains:['ignore.example'],resourceTypes:['script']}},
    {action:{type:'redirect'},condition:{urlFilter:'||redirect.example^'}}
  ]))
  assert.ok(match('child.track.example',dnr))
  for(const name of ['keep.track.example','ignore.example','redirect.example'])assert.ok(!match(name,dnr))
})
