'use strict';
const byId = id => document.getElementById(id);
const doctor = Boolean(byId('login'));
const firstDay = month => new Date(month + '-01T12:00:00Z');
const pad = n => String(n).padStart(2,'0');
const dateLabel = day => new Date(day+'T12:00:00Z').toLocaleDateString('uk-UA', {
  day:'numeric', month:'long', weekday:'long', timeZone:'UTC'
});
const capitalize = value => value.charAt(0).toUpperCase()+value.slice(1);
const slotLabel = slot => capitalize(dateLabel(slot.day)) + ', ' + slot.time;
const past = slot => slot.day<data.today || (slot.day===data.today && slot.time<=data.time);
let data, selectedDay, selectedSlot, month, receipt, manualSlot, manualAction;

function element(tag,text,cls='') {
  const node=document.createElement(tag);
  node.textContent=text;
  node.className=cls;
  return node;
}

async function request(path,body) {
  const response=await fetch('/api/'+path,body ? {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
  } : {});
  const result=await response.json();
  if (!response.ok) {
    if (response.status===401 && path!=='login') location.reload();
    throw Object.assign(new Error(result.error),{status:response.status});
  }
  return result;
}

async function run(task, button, errorId='error') {
  const error=byId(errorId);
  error.textContent='';
  if (button) button.disabled=true;
  try {
    await task();
  } catch (err) {
    error.textContent=err.status ? err.message : 'Немає зв’язку із сервером. Перевірте підключення та оновіть сторінку.';
    error.scrollIntoView({block:'nearest'});
  } finally {
    if (button) button.disabled=false;
    byId('loading').hidden=true;
  }
}

function submit(id,callback,errorId) {
  const form=byId(id);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const fields=Object.fromEntries(new FormData(form));
    run(()=>callback(fields,form),form.querySelector('button:not([type=button])'),errorId);
  });
}

function action(label,callback,cls='outline-btn') {
  const button=element('button',label,cls);
  button.type='button';
  button.addEventListener('click',()=>run(callback,button));
  return button;
}

function select(day) {
  selectedDay=day;
  selectedSlot=null;
  month=day.slice(0,7);
  byId('error').textContent='';
  if (doctor) byId('result').textContent='';
  renderMonth();
  renderDay();
}

function shiftMonth(amount) {
  const date=firstDay(month);
  date.setUTCMonth(date.getUTCMonth()+amount);
  month=date.toISOString().slice(0,7);
  const candidate=data.slots.find(slot=>slot.day.startsWith(month) && (!doctor||slot.name));
  if(candidate) select(candidate.day);
  else if(doctor) select(month===data.today.slice(0,7)?data.today:month+'-01');
  else {
    selectedDay=selectedSlot=null;
    renderMonth();
    renderDay();
  }
}

function renderMonth() {
  const start=firstDay(month);
  byId('month').textContent=capitalize(start.toLocaleDateString('uk-UA',{month:'long',year:'numeric',timeZone:'UTC'}));
  const minDate=new Date(data.today+'T12:00:00Z');
  if(doctor) minDate.setUTCDate(minDate.getUTCDate()-30);
  const min=minDate.toISOString().slice(0,10);
  byId('previous').disabled=month<=min.slice(0,7);
  byId('next').disabled=month>=data.until.slice(0,7);
  byId('nearest').disabled=!doctor && !data.slots.length;
  const days=byId('days');
  days.replaceChildren();
  const marked=new Set(data.slots.filter(slot=>!doctor || slot.name).map(slot=>slot.day));
  for(let i=0;i<(start.getUTCDay()+6)%7;i++) days.append(element('span',''));
  const end=new Date(start);
  end.setUTCMonth(end.getUTCMonth()+1,0);
  for(let n=1;n<=end.getUTCDate();n++) {
    const day=month+'-'+pad(n);
    const button=element('button',String(n),marked.has(day)?'marked':'');
    button.disabled=doctor ? day<min || day>data.until : !marked.has(day);
    button.setAttribute('aria-label',dateLabel(day)+(marked.has(day)?(doctor?', є пацієнти':', є вільний час'):''));
    button.setAttribute('aria-pressed',String(day===selectedDay));
    button.onclick=()=>{
      select(day);
      byId('days').querySelector('[aria-pressed=true]').focus({preventScroll:true});
    };
    days.append(button);
  }
}

function renderDay() {
  const slots=data.slots.filter(slot=>slot.day===selectedDay);
  const region=byId('slots');
  region.replaceChildren();
  byId('day').textContent=selectedDay ? capitalize(dateLabel(selectedDay)) : 'Вільних годин немає';
  if (doctor) {
    byId('edit').hidden=selectedDay<data.today;
    if (slots.length && slots.every(past) && !slots.some(slot=>slot.name)) {
      region.append(element('p','На цей день запланованих візитів немає.'));
      return;
    }
    slots.forEach(slot=>region.append(appointment(slot,false)));
    if(!slots.length) region.append(element('p','На цей день прийомів немає.'));
    return;
  }
  byId('patient').hidden=!selectedSlot;
  byId('duration').textContent=(selectedSlot?.minutes || slots[0]?.minutes || 15)+' хв';
  if(!slots.length) region.append(element('p','Оберіть іншу дату або перевірте розклад пізніше.'));
  for(const [period,group] of [['До обіду',slots.filter(s=>s.time<'12:00')],['Після обіду',slots.filter(s=>s.time>='12:00')]]) {
    if (!group.length) continue;
    const grid=element('div','','times');
    region.append(element('p',period,'period'),grid);
    for(const slot of group) {
      const button=element('button',slot.time);
      button.setAttribute('aria-pressed',String(slot.id===selectedSlot?.id));
      button.setAttribute('aria-label',slot.time+', '+slot.minutes+' хв');
      button.onclick=()=>{
        selectedSlot=slot;
        for(const choice of region.querySelectorAll('button')) choice.setAttribute('aria-pressed',String(choice===button));
        byId('duration').textContent=slot.minutes+' хв';
        byId('patient').hidden=false;
        byId('patient').querySelector('button').textContent='Записатися на '+slot.time;
        byId('patient').scrollIntoView({block:'nearest'});
      };
      grid.append(button);
    }
  }
}

byId('previous').onclick=()=>shiftMonth(-1);
byId('next').onclick=()=>shiftMonth(1);
byId('nearest').onclick=()=>select(doctor?data.today:data.slots[0].day);

async function load(fresh) {
  data=fresh||await request(doctor?'doctor':'calendar');
  byId('demo').hidden=!data.demo;
  if (!doctor) {
    byId('closed').hidden=!data.closed;
    byId('telegramConsent').hidden=!data.telegramAvailable;
    byId('patient').elements.telegramConsent.disabled=!data.telegramAvailable;
    if (data.closed) {
      byId('app').hidden=true;
      return;
    }
  }
  if (doctor && !data.admin) {
    byId('app').hidden=true;
    byId('slots').replaceChildren();
    byId('upcoming').replaceChildren();
    byId('logout').hidden=true;
    byId('login').hidden=false;
    byId('activation').hidden=!data.setup;
    byId('credential').hidden=data.demo;
    const form=byId('login');
    form.elements.code.required=data.setup;
    form.elements.password.required=!data.demo;
    if(data.setup) {
      byId('loginTitle').textContent='Створіть пароль для кабінету';
      byId('credential').firstChild.textContent='Новий пароль · щонайменше 12 символів';
      form.elements.password.autocomplete='new-password';
      form.querySelector('button').textContent='Активувати кабінет';
    }
    if(data.demo) form.querySelector('button').textContent='Увійти в демоверсію';
    return;
  }
  byId('app').hidden=false;
  if(doctor) {
    byId('login').hidden=true;
    byId('logout').hidden=false;
    const upcoming=data.slots.filter(slot=>slot.name && !past(slot));
    byId('upcoming').replaceChildren(...upcoming.map(slot=>appointment(slot,true)));
    if(!upcoming.length) byId('upcoming').append(element('p','Майбутніх записів поки немає.'));
    renderBot();
  }
  const nextSlot=data.slots.find(slot=>!past(slot));
  select(selectedDay || nextSlot?.day || data.today);
}

function showReceipt(result,key) {
  const {slot,telegram}=result;
  receipt={slot:slot.id,receipt:key};
  byId('app').hidden=true;
  byId('receipt').hidden=false;
  byId('when').textContent=slotLabel(slot)+' · '+slot.minutes+' хв · Київ, вул. Загорівська, 1';
  if (slot.confirmed) {
    byId('receiptTitle').textContent='Прийом підтверджено';
    byId('instructions').textContent='Лікар підтвердив ваш запис.';
  }
  if(!telegram && !slot.confirmed) byId('instructions').textContent='Час зарезервовано. Очікуйте підтвердження лікаря. Статус можна перевірити за посиланням нижче.';
  byId('unsubscribe').hidden=!(telegram || slot.telegramActive);
  if(telegram) {
    byId('subscribe').hidden=false;
    byId('botLink').href=telegram;
  }
  if(result.demo) byId('demo').hidden=false;
  window.scrollTo(0,0);
}

function patientEvents() {
  submit('patient',async (fields,form)=>{
    if(!selectedSlot) return;
    try {
      const result=await request('book',{...fields,slot:selectedSlot.id,consent:fields.consent==='on',telegramConsent:fields.telegramConsent==='on'});
      form.reset();
      history.replaceState(null,'','#'+result.receipt);
      showReceipt(result,result.receipt);
    } catch(err) {
      if(err.status===409) await load();
      throw err;
    }
  });
  byId('copy').onclick=async()=>{
    try {
      await navigator.clipboard.writeText(location.href);
      byId('copied').textContent='Посилання скопійовано. Не передавайте його іншим людям.';
    } catch { byId('copied').textContent='Скопіюйте адресу з рядка браузера.'; }
  };
  byId('unsubscribe').onclick=()=>run(async()=>{
    await request('unsubscribe',receipt);
    byId('subscribe').hidden=byId('unsubscribe').hidden=true;
    byId('instructions').textContent='Сповіщення Telegram відключено. Статус запису можна перевірити за особистим посиланням.';
  },byId('unsubscribe'));
  byId('cancel').onclick=()=>run(async()=>{
    if(!confirm('Скасувати прийом і звільнити час для інших пацієнтів?')) return;
    await request('cancel',receipt);
    history.replaceState(null,'',location.pathname);
    byId('receiptTitle').textContent='Запис скасовано';
    byId('manage').hidden=byId('subscribe').hidden=true;
    byId('instructions').textContent='За потреби оберіть нову дату в календарі.';
  },byId('cancel'));
}

async function manage(slot,action,fields={}) {
  try {
    await request('manage',{action,slot:slot.id,created:slot.created,...fields});
  } finally {
    await load();
  }
}

function appointment(slot,showDate) {
  const row=element('div','','booking');
  const info=element('div','');
  const buttons=element('div','','row');
  row.append(info,buttons);
  const title=showDate?slotLabel(slot):slot.time;
  info.append(element('strong',title+' · '+(slot.name||(past(slot)?'Час минув':'Вільно'))));
  if(slot.name) {
    const phone=element('a',slot.phone);
    phone.href='tel:'+slot.phone;
    info.append(phone,element('small',(slot.confirmed?'Підтверджено':'Очікує підтвердження')+
      (slot.subscribed?' · Telegram':' · Телефон'),slot.confirmed?'confirmed':'pending'));
    info.append(element('small',slot.consent_version ? 'Згода від '+new Date(slot.created).toLocaleDateString('uk-UA')+' · редакція '+slot.consent_version+(slot.consent_source==='doctor'?' · внесено лікарем':'') : 'Попередня редакція згоди'));
  } else info.append(element('small',slot.minutes+' хв'));
  if(slot.name) {
    buttons.append(action('Виправити дані',()=>openManual(slot,'correct')));
    buttons.append(action('Видалити дані',()=>{
      if(confirm('Видалити персональні дані цього запису та припинити сповіщення? Майбутній час буде закрито.')) return manage(slot,'erase');
    },'danger'));
  }
  if(past(slot)) return row;
  if(slot.name) {
    if(!slot.confirmed) buttons.append(action('Підтвердити',()=>manage(slot,'confirm')));
    buttons.append(action('Скасувати',()=>{
      const note=slot.subscribed?'Бот надішле сповіщення.':'Попередьте пацієнта телефоном.';
      if(confirm('Скасувати прийом '+slotLabel(slot)+' і закрити цей час? '+note)) return manage(slot,'cancel');
    },'danger'));
  } else {
    buttons.append(action('Записати',()=>openManual(slot,'manual')));
    buttons.append(action('Закрити час',()=>{
      if(confirm('Прибрати '+slotLabel(slot)+' з розкладу?')) return manage(slot,'remove');
    },'danger'));
  }
  return row;
}

function openManual(slot,action) {
  manualSlot=slot;
  manualAction=action;
  const form=byId('manualForm');
  form.reset();
  const correcting=action==='correct';
  byId('manualError').textContent='';
  byId('manualTime').textContent=slotLabel(slot);
  byId('manualTitle').textContent=correcting?'Виправити контактні дані':'Додати пацієнта';
  byId('manualSubmit').textContent=correcting?'Зберегти':'Записати';
  byId('manualConsent').hidden=correcting;
  form.elements.consent.disabled=correcting;
  form.elements.consent.required=!correcting;
  if(correcting) {
    form.elements.name.value=slot.name;
    form.elements.phone.value=slot.phone;
  }
  byId('manual').showModal();
}

function renderBot() {
  const {username,connected,url,expiry,queued,failed,offline}=data.telegram;
  const pending=Boolean(username && !connected);
  const active=pending && Boolean(url) && expiry>Date.now();
  let status='Підключіть бота для сповіщень лікаря та пацієнтів.';
  if (data.demo) status='У демоверсії надсилання вимкнено.';
  if (pending) status=active?'':'Термін дії посилання минув. Створіть нове посилання для підключення.';
  if (connected) status='Ви підключили сповіщення в @'+username+'.';
  if (connected && (queued || failed)) status+=' У черзі '+queued+' · Помилок доставки '+failed;
  if (offline) status=(status+' Немає зв’язку з ботом.').trim();
  byId('botStatus').textContent=status;
  byId('botStatus').hidden=!status;
  byId('botStart').hidden=Boolean(username || data.demo);
  byId('pair').hidden=!active;
  if (active) byId('inviteUrl').href=url;
  else byId('inviteUrl').removeAttribute('href');
  byId('expires').textContent=active?'Одноразове посилання діє до '+new Date(expiry).toLocaleString('uk-UA',{
    timeZone:'Europe/Kyiv',dateStyle:'medium',timeStyle:'short'
  })+' за Києвом. Не пересилайте його іншим.':'';
  byId('botSettings').hidden=!username;
  if (pending && !active) byId('botSettings').open=true;
  byId('renew').hidden=!pending;
  byId('retry').hidden=!failed;
}

function doctorEvents() {
  submit('login',async(fields,form)=>{
    await request('login',fields);
    form.reset();
    await load();
    if (location.hash==='#telegram' && data.admin) byId('telegram').scrollIntoView();
  });
  byId('logout').onclick=()=>run(async()=>{
    await request('logout',{});
    location.reload();
  });
  byId('refresh').onclick=()=>run(load);
  byId('dismiss').onclick=()=>byId('manual').close();
  submit('manualForm',async fields=>{
    await manage(manualSlot,manualAction,{...fields,consent:fields.consent==='on'});
    byId('manual').close();
  },'manualError');
  submit('schedule',async fields=>{
    const minutes=value=>Number(value.slice(0,2))*60+Number(value.slice(3));
    const result=await request('schedule',{day:selectedDay,from:minutes(fields.from),to:minutes(fields.to),
      minutes:Number(fields.minutes),weeks:Number(fields.weeks)});
    await load();
    byId('edit').open=false;
    byId('result').textContent='Додано прийомів у розклад — '+result.count+'.';
  },'scheduleError');
  submit('botStart',async(fields,form)=>{
    form.reset();
    data.telegram=await request('telegram',{action:'start',token:fields.token.trim()});
    renderBot();
  },'botError');
  byId('inviteUrl').onclick=event=>{
    if (data.telegram.expiry<=Date.now()) {
      event.preventDefault();
      renderBot();
    }
  };
  for (const id of ['renew','retry','disconnect']) {
    byId(id).onclick=()=>run(async()=>{
      if(id==='disconnect' && !confirm('Відключити бота, видалити підписки пацієнтів і чергу повідомлень?')) return;
      if (id==='renew' && data.telegram.expiry>Date.now() && !confirm('Попереднє посилання перестане діяти. Створити нове?')) return;
      data.telegram=await request('telegram',{action:id});
      if (id!=='retry') byId('botSettings').open=false;
      renderBot();
    },byId(id),'botError');
  }

  setInterval(async()=>{
    if(!data?.admin || document.hidden || document.querySelector('button:disabled[type=submit]')) return;
    try {
      const session=await request('doctor');
      if(!session.admin) location.reload();
      else if(!byId('manual').open && !byId('edit').open && !document.querySelector('.booking:focus-within')) {
        const currentError=byId('error').textContent;
        await load(session);
        byId('error').textContent=currentError;
      }
    } catch {
      byId('error').textContent='Не вдалося оновити розклад. Перевірте підключення.';
    }
  },60000);
}

window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
if (!doctor) window.addEventListener('hashchange',()=>location.reload());
if(location.protocol==='file:') {
  location.replace('http://127.0.0.1:3030/'+(doctor?'doctor':'booking')+'.html');
} else {
  if(doctor) doctorEvents(); else patientEvents();
  run(async()=>{
    if(!doctor && location.hash.length>1) {
      const key=location.hash.slice(1);
      try { showReceipt(await request('receipt',{receipt:key}),key); }
      catch(err) {
        await load();
        throw err;
      }
    } else {
      await load();
      if (doctor && location.hash==='#telegram' && data.admin) byId('telegram').scrollIntoView();
    }
  });
}
