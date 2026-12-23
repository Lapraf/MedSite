import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { application } from '../server.mjs';
import { createStore, addDays, bounds, secret } from '../booking/store.mjs';
import { telegram } from '../booking/telegram.mjs';

const patient={ name:'Тест Пацієнт',phone:'067 000 00 00',consent:true };
function temp(t) {
  const dir=mkdtempSync(join(tmpdir(),'medsite-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('28 fifteen-minute times each week, custom hours, closures survive restart',t=>{
  const file=join(temp(t),'db');
  const store=createStore(file,()=>false);
  const {today,slots}=store.list(false);
  let sum=0;
  for(let n=1;n<=7;n++){
    const day=addDays(today,n);
    const weekday=new Date(day).getUTCDay();
    const times=slots.filter(s=>s.day===day);
    assert(times.every(s=>s.minutes===15));
    const expected=weekday===0||weekday===6?[]:['08:30','08:45','09:00','09:15'];
    if(weekday===2||weekday===3) expected.push('14:00','14:15','14:30','14:45');
    assert.deepEqual(times.map(s=>s.time),expected);
    sum+=times.length;
  }
  assert.equal(sum,28);
  const slot=slots.find(s=>s.day>today);
  const input={day:slot.day,minutes:15,weeks:2,from:555,to:585};
  assert.throws(()=>store.schedule(input),{status:409});
  assert.equal(store.schedule({...input,from:600,to:630}).count,4);
  store.change({action:'remove',slot:slot.id},true);
  store.db.close();
  const reopened=createStore(file,()=>false);
  assert(!reopened.list(false).slots.some(s=>s.day===slot.day && s.time===slot.time));
  reopened.db.close();
});

test('private Telegram pairing, retry, confirmations and cancellation, no contact data',async t=>{
  const dir=temp(t);
  const store=createStore(':memory:',()=>bot.enabled());
  const sent=[];
  let updates=[],fail=false;
  const file=join(dir,'bot.json');
  const call=async(token,method,payload)=>{
    if(method==='getWebhookInfo') return {url:''};
    if(method==='getMe') return {username:'testbot',is_bot:true};
    if(method==='getUpdates') return updates;
    assert.equal(method,'sendMessage');
    if (fail) throw Error('offline');
    sent.push(payload);
  };
  let bot=telegram(store.db,file,store.subscribe,call);
  const start=await bot.connect({action:'start',token:'123456:'+secret()});
  const message=(key,id,type='private')=>({message:{text:'/start '+key,chat:{id,type},from:{id}},update_id:10});
  const stale=new URL(start.url).searchParams.get('start');
  const renewed=await bot.connect({action:'renew'});
  const code=new URL(renewed.url).searchParams.get('start');
  assert.notEqual(code,stale);
  assert(code.length<=64);
  bot=telegram(store.db,file,store.subscribe,call);
  assert.equal(bot.status().url,renewed.url);
  assert(!('token' in bot.status()));
  updates=[message(code,11,'group'),message(stale,55),message('invalid',11)];
  await bot.poll();
  assert(!bot.enabled());
  updates=[message(code,11),message(code,44)];
  await bot.poll();
  assert(bot.enabled());
  assert.equal(bot.status().url,null);
  assert(!readFileSync(file,'utf8').includes(code));
  await bot.flush();
  assert.equal(sent.shift().chat_id,'11');
  await assert.rejects(bot.connect({action:'renew'}),{status:400});
  const slot=store.list(false).slots.find(s=>s.day>bounds().today).id;
  const {key,receipt}=store.reserve({...patient,slot});
  fail=true;
  await bot.flush();
  assert.equal(bot.status().failed,1);
  fail=false;
  await bot.connect({action:'retry'});
  await bot.flush();
  updates=[message(key,12,'group'),message(key,22),message(key,33)];
  await bot.poll();
  await bot.flush();
  const row=store.list(true).slots.find(s=>s.id===slot);
  store.change({slot,created:row.created,action:'confirm'},true);
  await bot.flush();
  store.change({slot,receipt,action:'cancel'},false);
  await bot.flush();
  await bot.flush();
  assert.deepEqual(sent.map(m=>String(m.chat_id)),['11','22','22','22','11']);
  assert(sent.every(m=>!m.text.includes(patient.name)&&!m.text.includes(row.phone)));
  assert.match(sent[2].text,/підтвердив/);
  assert.match(sent[3].text,/скасовано/);
  assert.equal(bot.status().queued,0);
  store.db.close();
});

test('activation, concurrent submissions, private receipt, permissions, logout and persistence',async t=>{
  const directory=temp(t);
  let server,base;
  async function start(){
    server=application({directory});
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port;
  }
  const stop=()=>new Promise(done=>server.close(done));
  await start();
  t.after(stop);
  const call=async(path,body,cookie='',origin=base)=>{
    const res=await fetch(base+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      headers:{origin,cookie,'Content-Type':'application/json'}});
    return {status:res.status,value:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
  };
  assert.equal((await call('/.medsite/activation.txt')).status,404);
  assert.equal((await call('/api/schedule',{})).status,401);
  const password=secret();
  const file=join(directory,'activation.txt');
  assert.equal((await call('/api/login',{code:'bad',password})).status,401);
  const {cookie}=await call('/api/login',{code:readFileSync(file,'utf8'),password});
  assert(cookie);
  assert(!existsSync(file));
  const day=bounds().today;
  const slot=(await call('/api/calendar')).value.slots.find(s=>s.day>day).id;
  const book={...patient,slot};
  assert.equal((await call('/api/book',book,'','https://example.org')).status,403);
  assert.equal((await call('/api/book',{...book,consent:false})).status,400);
  const race=await Promise.all([call('/api/book',book),call('/api/book',book)]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const {receipt}=race.find(r=>r.status===200).value;
  assert(!(await call('/api/calendar')).value.slots.some(s=>s.id===slot));
  const row=(await call('/api/doctor',null,cookie)).value.slots.find(s=>s.id===slot);
  assert.equal(row.name,patient.name);
  assert.equal((await call('/api/manage',{action:'remove',slot},cookie)).status,409);
  assert.equal((await call('/api/manage',{action:'confirm',slot,created:row.created},cookie)).status,200);
  assert.equal((await call('/api/receipt',{receipt})).value.slot.confirmed,1);
  await call('/api/logout',{},cookie);
  assert.equal((await call('/api/doctor',null,cookie)).value.admin,false);
  await stop();
  await start();
  assert((await call('/api/login',{password})).cookie);
  assert.equal((await call('/api/cancel',{slot,receipt:'bad'})).status,409);
  assert.equal((await call('/api/cancel',{slot,receipt})).status,200);
  assert((await call('/api/calendar')).value.slots.some(s=>s.id===slot));
  assert.equal((await call('/api/cancel',{slot,receipt})).status,409);
});

test('expired doctor invitation cannot register a chat, retained token can issue a new invitation',async t=>{
  const file=join(temp(t),'bot.json');
  const db=createStore(':memory:',()=>false).db;
  const call=async(_,method)=>method==='getMe'?{username:'testbot',is_bot:true}:{url:''};
  const bot=telegram(db,file,()=>{},call);
  const original=await bot.connect({action:'start',token:'123456:'+secret()});
  t.mock.timers.enable({apis:['Date'],now:original.expiry+1});
  bot.expire();
  assert(!bot.enabled());
  assert.equal(bot.status().url,null);
  const replacement=await bot.connect({action:'renew'});
  assert(replacement.url && replacement.url!==original.url);
  await bot.connect({action:'disconnect'});
  assert(!existsSync(file));
  db.close();
});
