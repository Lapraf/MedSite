import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { application, settings } from '../server.mjs';
import { dailyBackup } from '../booking/backup.mjs';
import { secret } from '../booking/store.mjs';

const env={RENDER:'true', RENDER_EXTERNAL_URL:'https://medsite.example.org',
  MEDSITE_DIR:'/var/data/medsite', PORT:'10000'};

function temp(t) {
  const path=mkdtempSync(join(tmpdir(),'medsite-render-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  return path;
}

test('Render uses its port, a single HTTPS origin and private disk, local stays on loopback',()=>{
  const options=settings(env);
  assert.equal(options.port,10000);
  assert.equal(options.host,'0.0.0.0');
  assert.equal(options.publicOrigin,env.RENDER_EXTERNAL_URL);
  assert.equal(options.bookingsOpen,false);
  assert.equal(settings({}).host,'127.0.0.1');
  assert.throws(()=>settings({...env,MEDSITE_DIR:''}));
  assert.throws(()=>settings(env,true));
  assert.throws(()=>application({...options,publicOrigin:'http://example.org'}));
  assert.equal(settings({...env,PUBLIC_ORIGIN:'https://example.org'}).publicOrigin,'https://example.org');
});

test('Render readiness, protected setup, booking gate and restart on the same disk',async t=>{
  const directory=temp(t);
  const host='medsite.example.org';
  let server;
  async function start(open) {
    server=application({...settings({...env,BOOKINGS_OPEN:String(open)}),directory});
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
  }
  const stop=()=>new Promise(done=>server.close(done));
  const call=(path,input,headers={})=>new Promise((resolve,reject)=>{
    const req=request({
      hostname:'127.0.0.1',port:server.address().port,method:input?'POST':'GET',path,
      headers:{host,origin:env.RENDER_EXTERNAL_URL,'content-type':'application/json',...headers}
    },res=>{
      let body='';
      res.setEncoding('utf8');
      res.on('data',chunk=>body+=chunk);
      res.on('end',()=>resolve({status:res.statusCode,cookie:res.headers['set-cookie']?.[0],body:JSON.parse(body)}));
    });
    req.on('error',reject);
    req.end(input && JSON.stringify(input));
  });
  await start(true);
  t.after(async()=>{if(server.listening) await stop()});
  assert.deepEqual((await call('/healthz',null,{host:'another.example.org'})).body,{ok:true});
  assert.equal((await call('/api/calendar',null,{host:'another.example.org'})).status,403);
  assert.equal((await call('/api/calendar')).body.closed,true);
  for (const path of ['/render.yaml','/.medsite/telegram.json','/backups/2026-01-01.sqlite','/server.mjs'])
    assert.equal((await call(path)).status,404);
  const password=secret();
  const login=await call('/api/login',{password,code:readFileSync(join(directory,'activation.txt'),'utf8')});
  assert.match(login.cookie,/^__Host-medsite=.*HttpOnly; SameSite=Strict.*Secure/);
  const slot=(await call('/api/calendar')).body.slots[0].id;
  await stop();
  await start(false);
  assert.equal((await call('/api/calendar')).body.closed,true);
  assert.equal((await call('/api/book',{slot})).status,503);
  assert.equal((await call('/api/login',{password},{origin:'https://another.example.org'})).status,403);
  assert.equal((await call('/api/login',{password})).status,200);
  await stop();
  await start(true);
  assert.equal((await call('/api/calendar')).body.slots[0].id,slot);
});

test('SQLite backups retain two verified daily copies and restore a consistent snapshot',t=>{
  const dir=temp(t);
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE visits(id INTEGER PRIMARY KEY)');
  for (const day of [1,2,2,3]) {
    db.exec('INSERT INTO visits DEFAULT VALUES');
    dailyBackup(db,dir,new Date(Date.UTC(2026,0,day)));
  }
  const backups=join(dir,'backups');
  assert.deepEqual(readdirSync(backups).sort(),['2026-01-02.sqlite','2026-01-03.sqlite']);
  const restored=new DatabaseSync(join(backups,'2026-01-02.sqlite'),{readOnly:true});
  t.after(()=>restored.close());
  assert.equal(restored.prepare('SELECT count(*) AS n FROM visits').get().n,2);
});
