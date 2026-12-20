import {node} from './ui.js'
import {budgetSnapshot,periods,saveBudget,scopes} from './budgets-ledger.js'

// One profile id identifies exactly one model on one account. The identifier
// is independent of the display name, the selected effort and the API key.
export function modelLimits(account){
  const uk=document.documentElement.lang==='uk'
  const scope=scopes(account)[3]
  const box=node('details',null,'modelLimits')
  const title=node('summary',uk?'Ліміти':'Limits')
  box.append(title)
  const form=node('div'),period=node('select'),status=node('small')
  status.setAttribute('role','status')
  const names=['1 секунда','10 секунд','1 хвилина','5 хвилин','1 година','5 годин','1 день','1 тиждень','30 днів']
  for(const [minutes,label] of periods)period.add(new Option(uk?names[period.length]:label,String(minutes)))
  const requests=node('input'),tokens=node('input')
  const save=node('button',uk?'Зберегти':'Save limits')
  save.type='button'
  for(const el of [requests,tokens]){
    el.type='number';el.min='0';el.max='1000000000000';el.step='1';el.inputMode='numeric'
    el.placeholder=uk?'Без ліміту':'Unlimited'
  }
  for(const [control,en,ua] of [[period,'Window','Період'],[requests,'Requests','Запити'],[tokens,'Tokens','Токени']]){
    const label=node('label',uk?ua:en)
    label.append(control);form.append(label)
  }
  form.append(save,status)
  box.append(form)
  let state
  function draw(){
    const rules=state.rules.filter(r=>r.scope===scope)
    const rule=rules.find(r=>r.minutes===Number(period.value))
    requests.value=rule?.requests||''
    tokens.value=rule?.tokens||''
    title.textContent=(uk?'Ліміти':'Limits')+(rules.length?' · '+rules.length:'')
    status.textContent=rules.map(r=>[period.options[[...periods.keys()].indexOf(r.minutes)].text,
      r.requests?r.requests+(uk?' зап.':' req'):'',r.tokens?r.tokens+(uk?' ток.':' tokens'):''].filter(Boolean).join(' · ')).join(' / ')||
      (uk?'Порожнє поле або нуль знімає обмеження.':'Leave a field blank or enter zero to remove its limit.')
  }
  period.onchange=draw
  box.ontoggle=async()=>{
    if(!box.open)return
    form.inert=true
    try{
      state=await budgetSnapshot()
      period.value=String(state.rules.find(r=>r.scope===scope)?.minutes??1)
      draw();form.inert=false
    }catch(error){status.textContent=error.message}
  }
  save.onclick=async()=>{
    if(!state||!requests.reportValidity()||!tokens.reportValidity())return
    save.disabled=true
    try{
      state=await saveBudget({scope,minutes:Number(period.value),requests:Number(requests.value),tokens:Number(tokens.value),
        revision:state.revision,waitMinutes:state.waitMinutes})
      draw()
      status.textContent=(uk?'Збережено. ':'Saved. ')+status.textContent
      window.dispatchEvent(new Event('mygent:limits'))
    }catch(error){status.textContent=error.message}
    finally{save.disabled=false}
  }
  return box
}
