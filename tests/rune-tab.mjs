import assert from 'node:assert/strict'
import test from 'node:test'
import {chromium} from 'playwright-core'

test('Rune tab checks the live site grant before every action and rejects redirected snapshots',
  {skip:!process.env.CHROMIUM_PATH||!process.env.MYGENT_TEST_URL},async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    try{
      const page=await browser.newPage()
      await page.goto(new URL('rune.html',process.env.MYGENT_TEST_URL).href)
      const log=await page.evaluate(async()=>{
        const {runeTab}=await import('./browser.js')
        const origin='https://example.test'
        const state={open:true,granted:true,paused:false,origin}
        const actions=[]
        addEventListener('message',event=>{
          const {source,id,action}=event.data
          if(source!=='mygent-browser')return
          actions.push(action)
          const result=action==='snapshot'?{...state,origin:'https://elsewhere.test'}:state
          window.postMessage({source:'mygent-browser-result',id,ok:true,result},location.origin)
        })
        const invoke=async(action,site=origin)=>runeTab({action,target:'test'},site).then(()=>true,()=>false)
        const ok=[await invoke('click'),await invoke('snapshot'),await invoke('type','https://other.test')]
        state.paused=true
        ok.push(await invoke('scroll'))
        state.paused=false
        state.granted=false
        ok.push(await invoke('type'),await invoke('script'))
        return {ok,actions}
      })
      assert.deepEqual(log,{ok:[true,false,false,false,false,false],actions:['status','click','status','snapshot','status','status','status']})
    }finally{await browser.close()}
  })
