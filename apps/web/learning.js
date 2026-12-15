// Local, deterministic skill drafts. Never send a transcript for analysis or run a step.
export function canLearn(request, reply) {
  return request?.role === 'user' && request.local === false &&
    reply?.role === 'assistant' && reply.local === false && !reply.interrupted && !!reply.content;
}

function excerpt(text) {
  return text.replace(/https?:\/\/\S+|\S+@\S+|\S{32,}/gu, '[…]')
    .replace(/(?:password|api[_ -]?key|token|пароль|токен|ключ)\s*[:=]\s*\S+|bearer\s+\S+/giu, '[…]')
    .replace(/\s+/g,' ').trim().slice(0,160);
}

export function draft(request, reply) {
  if (!canLearn(request,reply)) throw Error('Потрібна завершена відповідь моделі в цьому чаті.');
  const goal = excerpt(request.content.split('\n')[0].replace(/^\/(?:agent|team\s+[\d,]+|resume)\s+/,''));
  const lines = reply.content.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g,'').split('\n');
  const steps = lines.filter(line=>/^\s*(?:[-*•]|\d+[.)]|#{1,4})\s+/.test(line))
    .slice(0,5).map(line=>excerpt(line.replace(/^\s*\S+\s+/,''))).filter(Boolean);
  const parts = ['Для подібних завдань врахуй мету «' + goal + '».'];
  if (request.files) parts.push('Перевір наявність потрібних вкладень і спирайся на їхній вміст.');
  if (steps.length) parts.push('Адаптуй ці кроки до нового завдання.', ...steps.map((s,i)=>i+1+'. '+s));
  else parts.push('Використай як орієнтир перевірений приклад «' + excerpt(lines.find(l=>l.trim()) || 'короткий результат') + '».');
  parts.push('Перевір результат за вимогами поточного запиту та назви неперевірені припущення.');
  return {name:goal.slice(0,60)||'Нова навичка',body:parts.join('\n')};
}

export function approvedSkill(input, id) {
  const name=input.name.trim(), body=input.body.trim();
  if (!name || !body || name.length>60 || body.length>8000) throw Error('Вкажіть назву та текст до 8000 символів.');
  return {id,name,body,learned:true};
}

export function initLearning({$,node,uid,context,activate,stage}) {
  const label=node('label',null,'row');
  const enabled=node('input');
  enabled.type='checkbox';
  enabled.id='learningEnabled';
  label.append(enabled,'Навчання з успішних відповідей');
  $('saveContext').before(label,node('p','Показувати кнопку створення навички. Чернетку можна перевірити й змінити перед активацією.'));
  const edit=node('button','Редагувати навичку');
  edit.id='editLearned';
  $('preview').before(edit);
  const dialog=node('dialog');
  dialog.id='learningDialog';
  const title=node('h2','Чернетка навички');
  title.id='learningTitle';
  dialog.setAttribute('aria-labelledby',title.id);
  const name=node('input'),body=node('textarea');
  name.maxLength=60;
  body.maxLength=8000;
  body.rows=10;
  const heading=node('label','Назва'),text=node('label','Інструкції');
  heading.append(name);
  text.append(body);
  const cancel=node('button','Скасувати'),approve=node('button',null,'primary push');
  const actions=node('div',null,'row');
  actions.append(cancel,approve);
  const error=node('p');
  error.setAttribute('role','alert');
  dialog.append(title,node('p','Перевірте кожен рядок і вилучіть особисті дані та небажані вказівки. Активна навичка передається моделям у всіх чатах на пристрої.'),heading,text,error,actions);
  document.body.append(dialog);
  cancel.onclick=()=>dialog.close();
  function review(data,save) {
    title.textContent=data.learned?'Редагування навички':'Чернетка навички';
    name.value=data.name;
    body.value=data.body;
    error.textContent='';
    approve.textContent=data.learned?'Застосувати зміни':'Зберегти й активувати';
    approve.onclick=async()=>{
      approve.disabled=cancel.disabled=true;
      try {
        await save(approvedSkill({name:name.value,body:body.value},data.id||uid()));
        dialog.close();
      } catch(e) {error.textContent=e.message}
      finally{approve.disabled=cancel.disabled=false}
    };
    dialog.showModal();
  }
  dialog.oncancel=e=>{if(approve.disabled)e.preventDefault()};
  dialog.onclose=()=>{if(!dialog.open){name.value=body.value='';approve.onclick=null}};
  const originalButtons=new WeakMap();
  function attach(el,request,reply) {
    if(!canLearn(request,reply))return;
    const button=node('button','Успішно · створити навичку','learning-action');
    button.hidden=!context().learning;
    button.onclick=()=>{
      if(!context().learning)return;
      review(draft(request,reply),async skill=>{
        const undo=await activate(skill);
        const back=node('button','Скасувати створення','learning-action');
        back.dataset.undo=skill.id;
        originalButtons.set(back,button);
        back.onclick=async()=>{
          back.disabled=true;
          try{
            if(context().skills.some(s=>s.id===skill.id))await undo();
            back.replaceWith(button);
          }catch{back.disabled=false}
        };
        button.replaceWith(back);
      });
    };
    el.append(button);
  }
  function select(skill) {
    edit.hidden=!skill?.learned;
    edit.onclick=skill?.learned?()=>review(skill,stage):null;
  }
  function refresh() {
    document.querySelectorAll('.learning-action[data-undo]').forEach(el=>{
      if(!context().skills.some(s=>s.id===el.dataset.undo))el.replaceWith(originalButtons.get(el));
    });
    document.querySelectorAll('.learning-action').forEach(el=>{el.hidden=!context().learning});
  }
  return {enabled,attach,select,refresh};
}
