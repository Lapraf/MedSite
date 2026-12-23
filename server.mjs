import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve, extname } from 'node:path';
import { scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { createStore, demand, secret, digest } from './booking/store.mjs';
import { telegram } from './booking/telegram.mjs';
import { dailyBackup } from './booking/backup.mjs';

const root = fileURLToPath(new URL('.',import.meta.url));
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.jpg':'image/jpeg', '.svg':'image/svg+xml' };
const files = new Map(['index.html','about.html','style.css','site.js','booking.html','doctor.html','privacy.html',
  'calendar.css','calendar.js', ...readdirSync(join(root,'assets')).filter(name=>/\.(jpg|svg)$/.test(name)).map(name=>'assets/'+name)]
  .map(name=>['/'+name.normalize(),join(root,name)]));
files.set('/',join(root,'index.html'));

async function readJSON(req) {
  demand(req.headers['content-type']?.split(';')[0]==='application/json','Потрібен JSON.',415);
  let size=0;
  const chunks=[];
  for await (const chunk of req) {
    size+=chunk.length;
    demand(size<=4096,'Запит завеликий.',413);
    chunks.push(chunk);
  }
  let input;
  try { input=JSON.parse(Buffer.concat(chunks).toString()); } catch { /* validated below */ }
  demand(input && typeof input==='object' && !Array.isArray(input),'Невірний формат.');
  return input;
}

const derive = (password,salt) => promisify(scrypt)(password,salt,64,{N:32768,r:8,p:3,maxmem:48*1024*1024});
const hour = 3600000;
export function settings(env, demo=false) {
  const render=env.RENDER==='true';
  const publicOrigin=env.PUBLIC_ORIGIN || (render && env.RENDER_EXTERNAL_URL) || '';
  const directory=env.MEDSITE_DIR;
  if (render && (demo || !publicOrigin || directory!=='/var/data/medsite')) {
    throw Error('Перевірте HTTPS-адресу Render і каталог постійного диска /var/data/medsite.');
  }
  return {
    demo, directory, publicOrigin, render,
    host:render?'0.0.0.0':'127.0.0.1',
    port:Number(env.PORT || (demo?3031:3030)),
    bookingsOpen:!render || env.BOOKINGS_OPEN==='true'
  };
}

function clientIp(req,render,publicOrigin) {
  if (!publicOrigin) return req.socket.remoteAddress;
  const headers=req.headers;
  const ip=render
    ? headers['cf-connecting-ip'] || headers['x-forwarded-for']?.split(',').at(-1).trim()
    : headers['x-real-ip'];
  return ip && isIP(ip) ? ip : req.socket.remoteAddress;
}

export function application({ demo=false, directory=join(root,'.medsite'), publicOrigin='', render=false, bookingsOpen=!render }={}) {
  if (publicOrigin && (!publicOrigin.startsWith('https://') || new URL(publicOrigin).origin!==publicOrigin || demo)) {
    throw Error('PUBLIC_ORIGIN має бути HTTPS-адресою без кінцевого слеша. Демо доступне тільки локально.');
  }
  // A missing mount must never silently redirect private data to ephemeral storage.
  if (!demo && !existsSync(directory)) mkdirSync(directory,{recursive:!render,mode:0o700});
  const store=createStore(demo?':memory:':join(directory,'appointments.sqlite'),()=>bot.enabled());
  const { db }=store;
  const bot=telegram(db,demo?null:join(directory,'telegram.json'),store.subscribe);
  const activation=join(directory,'activation.txt');
  const account=()=>db.prepare('SELECT * FROM account WHERE id=1').get();
  if (!demo && !account() && !existsSync(activation)) {
    writeFileSync(activation,secret()+'\n',{mode:0o600,flag:'wx'});
  }
  store.clean();
  const backup=()=>{
    if (!render || !account()) return;
    try { dailyBackup(db,directory); }
    catch { console.error('MedSite: не вдалося створити або перевірити резервну копію SQLite.'); }
  };
  backup();
  const sessions=new Map(),limits=new Map();
  const cleanup=setInterval(()=>{
    for(const [key,expires] of sessions) if(expires<=Date.now()) sessions.delete(key);
    for(const [key,value] of limits) if(value.until<=Date.now()) limits.delete(key);
    bot.expire();
  },60000);
  const maintenance=setInterval(()=>{ store.clean(); backup(); },hour);
  const polling=setInterval(()=>void bot.poll(),8000);
  const delivery=setInterval(()=>void bot.flush(),3000);
  function limit(key,count,period) {
    let entry=limits.get(key);
    demand(entry || limits.size<4096,'Забагато запитів. Повторіть пізніше.',429);
    if (!entry || entry.until<=Date.now()) {
      entry={count:0,until:Date.now()+period};
      limits.set(key,entry);
    }
    demand(++entry.count<=count,'Забагато спроб. Спробуйте пізніше.',429);
  }

  const cookieName = publicOrigin ? '__Host-medsite' : demo?'meddemo':'medsite';
  function cookie(res,id='',age=0) {
    res.setHeader('Set-Cookie',cookieName+'='+id+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age+(publicOrigin?'; Secure':''));
  }
  let loggingIn=false;
  async function api(req,res,path) {
    const token=(req.headers.cookie||'').split('; ').find(c=>c.startsWith(cookieName+'='))?.split('=')[1]||'';
    const session=digest(token);
    const admin=sessions.get(session)>Date.now();
    const setup=!demo && !account();
    const ip=clientIp(req,render,publicOrigin);
    const available=bookingsOpen && (!render || !setup);
    if (req.method==='GET') {
      if (path==='/api/calendar') return available ? {...store.list(false),demo,telegramAvailable:bot.enabled()} : {closed:true,demo};
      if (path==='/api/doctor') return admin
        ? {...store.list(true),admin,demo,telegram:bot.status()} : {admin:false,demo,setup};
      demand(false,'Не знайдено.',404);
    }

    demand(req.method==='POST','Метод недоступний.',405);
    const input=await readJSON(req);
    if (path==='/api/login') {
      if (!demo) {
        limit('login'+ip,8,15*60000);
        limit('login',80,15*60000);
        demand(!loggingIn,'Спробуйте за кілька секунд.',429);
        loggingIn=true;
        try {
          const record=account();
          const { password }=input;
          const denied='Перевірте пароль або код активації.';
          demand(typeof password==='string' && password.length<=256,denied,401);
          if (!record) {
            demand(typeof input.code==='string' && timingSafeEqual(Buffer.from(digest(input.code.trim())),
              Buffer.from(digest(readFileSync(activation,'utf8').trim()))),denied,401);
            demand(password.trim().length>=12,'Створіть пароль щонайменше з 12 символів.');
            const salt=secret();
            const hash=await derive(password,salt);
            db.prepare('INSERT INTO account VALUES(1,?,?)').run(salt,hash.toString('hex'));
            unlinkSync(activation);
          } else {
            demand(timingSafeEqual(await derive(password,record.salt),Buffer.from(record.hash,'hex')),denied,401);
          }
        } finally { loggingIn=false; }
      }
      const id=secret();
      sessions.delete(session);
      if (sessions.size>=16) sessions.delete(sessions.keys().next().value);
      sessions.set(digest(id),Date.now()+8*hour);
      cookie(res,id,28800);
      return {ok:true};
    }
    if (path==='/api/receipt') {
      limit('receipt'+ip,60,60000);
      demand(typeof input.receipt==='string','Перевірте посилання.');
      const row=db.prepare(`SELECT s.*,a.confirmed,(a.chat IS NOT NULL OR (a.pairing IS NOT NULL AND a.expires>?)) AS telegramActive FROM appointments a JOIN slots s ON s.id=a.slot
        WHERE a.receipt=?`).get(Date.now(),digest(input.receipt));
      demand(row,'Запис недоступний або вже скасований.',404);
      return {slot:row, demo};
    }
    if (path==='/api/book' || path==='/api/cancel' || path==='/api/unsubscribe') {
      limit('public'+ip,30,15*60000);
      demand(Number.isSafeInteger(input.slot),'Оберіть час.');
      if (path==='/api/book') {
        demand(available,'Онлайн-запис тимчасово закрито.',503);
        limit('reserve'+ip,12,hour);
        const {slot,receipt,key}=store.reserve(input);
        return {slot,receipt,telegram:key ? 'https://t.me/'+bot.status().username+'?start='+key : null};
      }
      return store.change({...input,action:path==='/api/unsubscribe'?'unsubscribe':'cancel'},false);
    }
    demand(admin,'Увійдіть у кабінет ще раз.',401);
    switch(path) {
      case '/api/logout':
        sessions.delete(session);
        cookie(res);
        return {ok:true};
      case '/api/schedule': return store.schedule(input);
      case '/api/telegram':
        limit('bot'+ip,20,600000);
        return bot.connect(input);
      case '/api/manage':
        demand(Number.isSafeInteger(input.slot),'Оберіть час.');
        if (input.action==='manual') return store.reserve(input,true);
        return store.change(input,true);
      default: demand(false,'Не знайдено.',404);
    }
  }

  const server=createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    if (publicOrigin) res.setHeader('Strict-Transport-Security','max-age=31536000');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader('Content-Type','application/json; charset=utf-8');
    try {
      // Render can check either its own hostname or a verified custom domain.
      if (req.url==='/healthz' && (req.method==='GET' || req.method==='HEAD')) {
        db.prepare('SELECT 1 FROM account LIMIT 1').get();
        res.end('{"ok":true}');
        return;
      }
      const host=req.headers.host;
      const port=server.address().port;
      demand(publicOrigin ? host===new URL(publicOrigin).host : ['127.0.0.1:'+port,'localhost:'+port].includes(host),
        'Невідома адреса.',403);
      if (req.method!=='GET' && req.method!=='HEAD') {
        demand(req.headers.origin===(publicOrigin||'http://'+host),'Перевірте адресу сайту.',403);
      }
      const path=decodeURIComponent(req.url.split('?')[0]).normalize();
      if (path.startsWith('/api/')) {
        const output=await api(req,res,path);
        res.end(JSON.stringify(output));
      } else {
        demand((req.method==='GET'||req.method==='HEAD') && files.has(path),'Не знайдено.',404);
        const file=files.get(path);
        const body=readFileSync(file);
        res.setHeader('Content-Type',types[extname(file)]);
        res.end(body);
      }
    } catch(error) {
      res.statusCode=error.status||500;
      res.end(JSON.stringify({error:error.status ? error.message : 'Помилка сервера. Спробуйте пізніше.'}));
    }
  });
  server.maxConnections=100;
  server.requestTimeout=15000;
  server.headersTimeout=10000;
  const timers=[cleanup,maintenance,delivery,polling];
  for(const timer of timers) timer.unref();
  server.on('close',()=>{
    for(const timer of timers) clearInterval(timer);
    db.close();
  });
  return server;
}

if (resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const options=settings(process.env,process.argv.includes('--demo'));
  const {port,host,demo,publicOrigin}=options;
  const app=application(options);
  app.listen(port,host,()=>console.log(demo?'Демо':'MedSite',publicOrigin||'http://127.0.0.1:'+port));
  process.once('SIGTERM',()=>app.close());
}
