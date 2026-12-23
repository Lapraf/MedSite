import { existsSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { demand, secret } from './store.mjs';

async function botCall(token, method, payload={}) {
  try {
    const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(8000), redirect: 'error'
    });
    const json = await response.json();
    if (response.ok && json.ok) return json.result;
  } catch {
    // Never log a request URL or a Telegram response. Both can contain secrets.
  }
  demand(false,'Telegram недоступний. Перевірте підключення, токен і налаштування бота.',502);
}

export function telegram(db, file, subscribe, call = botCall) {
  let config = file && existsSync(file) ? JSON.parse(readFileSync(file,'utf8')) : null;
  let connecting = false;
  let busy = false;
  let polling = false;
  let offline = false;
  let offset = 0;
  const enabled = () => Boolean(config?.chat_id);
  function save(next) {
    const tmp=file+'.tmp';
    try {
      writeFileSync(tmp,JSON.stringify(next),{mode:0o600,flush:true});
      renameSync(tmp,file);
      config=next;
    } finally {
      rmSync(tmp,{force:true});
    }
  }

  function invite({token,username}) {
    save({token,username,key:'doctor_'+secret(),expiry:Date.now()+86400000});
  }

  function expire() {
    if (config?.key && config.expiry<=Date.now()) {
      save({token:config.token,username:config.username});
    }
  }

  function status() {
    const { queued, failed } = db.prepare(`SELECT count(*) AS queued, count(*) FILTER (WHERE attempts>0) AS failed FROM notices`).get();
    const pending=config?.key && config.expiry>Date.now();
    return {
      username:config?.username, connected:enabled(), queued, failed, offline,
      url:pending ? 'https://t.me/'+config.username+'?start='+config.key : null,
      expiry:pending ? config.expiry : null
    };
  }

  async function connect(input) {
    demand(file, 'У демоверсії Telegram вимкнено.');
    demand(!connecting,'Зачекайте на завершення підключення.',409);
    if (input.action==='disconnect') {
      rmSync(file,{force:true});
      config=null;
      offset=0;
      offline=false;
      db.exec('DELETE FROM notices; UPDATE appointments SET chat=NULL, pairing=NULL,telegram_consent=NULL');
    } else if (input.action==='start') {
      demand(!config && typeof input.token==='string' && /^\d{5,16}:[\w-]{25,90}$/.test(input.token),
        'Перевірте токен бота.');
      connecting=true;
      try {
        const bot=await call(input.token,'getMe');
        demand(bot.is_bot && /^\w+$/.test(bot.username),'Перевірте ім’я бота.');
        const webhook=await call(input.token,'getWebhookInfo');
        demand(webhook.url==='','Цей бот вже використовує вебхук. Потрібен окремий бот.');
        invite({ token:input.token, username:bot.username });
      } finally { connecting=false; }
    } else if (input.action==='renew' && config && !enabled()) {
      invite(config);
    } else if (input.action==='retry' && enabled()) {
      db.exec('UPDATE notices SET next=0, attempts=0');
    } else demand(false,'Невідома дія.');
    return status();
  }

  async function poll() {
    if (!config || polling || (!enabled() && !config.key)) return;
    const current=config;
    polling=true;
    try {
      const updates=await call(current.token,'getUpdates',{timeout:0,offset,limit:100});
      if(current!==config) return;
      for(const update of updates) {
        const msg=update.message;
        if (msg?.chat.type==='private' && msg.from?.id===msg.chat.id) {
          const start=msg.text||'';
          if (config.key && config.expiry>Date.now() && start==='/start '+config.key) {
            save({token:config.token,username:config.username,chat_id:msg.chat.id});
            db.prepare('INSERT INTO notices(message,chat,expires) VALUES(?,?,?)').run(
              'Сповіщення лікаря підключено. Тут ви отримуватимете повідомлення про нові записи та скасування.',
              String(msg.chat.id),Date.now()+86400000);
          }
          const key=/^\/start ([a-zA-Z0-9_-]{43})$/.exec(msg.text||'')?.[1];
          if (key && enabled()) subscribe(key,msg.chat.id);
        }
        offset=update.update_id+1;
      }
      offline=false;
    } catch {
      if(current===config) offline=true;
    } finally { polling=false; }
  }

  async function flush() {
    if (!enabled() || busy) return;
    const row = db.prepare('SELECT * FROM notices WHERE next<=? AND attempts<8 AND expires>? ORDER BY id LIMIT 1').get(Date.now(),Date.now());
    if (!row) return;
    busy = true;
    try {
      await call(config.token,'sendMessage',{ chat_id:row.chat || config.chat_id, text:row.message, protect_content:true });
      db.prepare('DELETE FROM notices WHERE id=?').run(row.id);
    } catch {
      const next = Date.now() + Math.min(3600000, 30000 * 2**row.attempts);
      db.prepare('UPDATE notices SET attempts=attempts+1,next=? WHERE id=?').run(next,row.id);
    } finally {
      busy = false;
    }
  }
  return {enabled,status,connect,flush,poll,expire};
}
