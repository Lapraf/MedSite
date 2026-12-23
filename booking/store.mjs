import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';

export function demand(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
export const privacyVersion = '2026-12-23';
export const secret = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');

const kyiv = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Kyiv', dateStyle: 'short', timeStyle: 'short'
});
export function addDays(day, delta) {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}
export const clock = minutes => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
export function bounds() {
  const [today, time] = kyiv.format(new Date()).split(' ');
  return { today, until: addDays(today, 119), time };
}

function contact(input) {
  const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  demand(/^[\p{L}][\p{L}\p{M} .’ʼ'\-]{1,79}$/u.test(name), 'Вкажіть ім’я та прізвище літерами.');
  const number = typeof input.phone === 'string' ? input.phone.replace(/[\s()-]/g, '') : '';
  demand(/^(?:\+?38)?0[1-9]\d{8}$/.test(number), 'Вкажіть український номер, наприклад +380 67 123 45 67.');
  return { name, phone: '+38' + number.slice(-10) };
}

export function createStore(filename, notifyEnabled) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;
    PRAGMA secure_delete=ON;
    PRAGMA cache_size=-512;
    PRAGMA temp_store=MEMORY;
    CREATE TABLE IF NOT EXISTS generated (day TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, time TEXT NOT NULL,
      minutes INTEGER NOT NULL, UNIQUE(day,time)
    );
    CREATE TABLE IF NOT EXISTS appointments (
      slot INTEGER PRIMARY KEY REFERENCES slots(id), name TEXT NOT NULL, phone TEXT NOT NULL,
      receipt TEXT UNIQUE NOT NULL, confirmed INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, pairing TEXT UNIQUE, expires INTEGER, chat TEXT
    );
    CREATE TABLE IF NOT EXISTS notices (
      id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL, chat TEXT, attempts INTEGER DEFAULT 0,
      next INTEGER DEFAULT 0, slot INTEGER, expires INTEGER
    );
    CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY CHECK (id=1), salt TEXT, hash TEXT);
  `);

  if (!db.prepare('PRAGMA table_info(notices)').all().some(column=>column.name==='expires')) {
    db.exec('BEGIN; ALTER TABLE notices ADD COLUMN slot INTEGER; ALTER TABLE notices ADD COLUMN expires INTEGER DEFAULT 0; COMMIT;');
  }

  const columns = db.prepare('PRAGMA table_info(appointments)').all().map(column=>column.name);
  for (const column of ['consent_version TEXT', 'consent_source TEXT', 'telegram_consent INTEGER']) {
    if (!columns.includes(column.split(' ')[0])) db.exec('ALTER TABLE appointments ADD COLUMN '+column);
  }

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function notice(label, slot, chat=null) {
    if (!notifyEnabled()) return;
    const date = slot.day.split('-').reverse().join('.');
    db.prepare('INSERT INTO notices(message,chat,slot,expires) VALUES(?,?,?,?)')
      .run(label + ' • ' + date + ', ' + slot.time + ' (Київ)' + (chat ? '' : '\nДеталі в кабінеті лікаря.'),chat,slot.id,Date.now()+86400000);
  }

  // Seed each local date just once. Deleting a free slot is a persistent exception.
  let through;
  function extend() {
    const {today,until}=bounds();
    if (through===until) return;
    transaction(() => {
      const mark=db.prepare('INSERT OR IGNORE INTO generated VALUES(?)');
      const insert=db.prepare('INSERT INTO slots(day,time,minutes) VALUES(?,?,15)');
      for(let day=today; day<=until; day=addDays(day,1)) {
        if (!mark.run(day).changes) continue;
        const weekday=new Date(day+'T12:00:00Z').getUTCDay();
        if (weekday<1 || weekday>5) continue;
        const starts=weekday===2 || weekday===3 ? [510,840] : [510];
        for (const start of starts) {
          for(let minute=start; minute<start+60; minute+=15) insert.run(day,clock(minute));
        }
      }
    });
    through=until;
  }

  function list(admin) {
    extend();
    const range = bounds();
    const slots = admin
      ? db.prepare(`SELECT s.*,a.name,a.phone,a.confirmed,a.created,a.consent_version,a.consent_source,a.telegram_consent,a.chat IS NOT NULL AS subscribed FROM slots s LEFT JOIN appointments a ON s.id=a.slot
          WHERE day BETWEEN ? AND ? ORDER BY day,time`).all(addDays(range.today,-30), range.until)
      : db.prepare(`SELECT s.* FROM slots s LEFT JOIN appointments a ON s.id=a.slot
          WHERE a.slot IS NULL AND (day>? OR (day=? AND time>?)) AND day<=? ORDER BY day,time`)
          .all(range.today,range.today,range.time,range.until);
    return { ...range, slots };
  }

  function schedule({ day, from, to, minutes, weeks }) {
    extend();
    const { today, until, time } = bounds();
    demand(typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day)
      && day >= today && day <= until && !isNaN(Date.parse(day)) && addDays(day,0) === day, 'Перевірте дату.');
    demand([15,20,30,45,60,90].includes(minutes) && Number.isInteger(weeks) && weeks>=1 && weeks<=12,
      'Перевірте тривалість і кількість тижнів.');
    demand(Number.isInteger(from) && Number.isInteger(to) && from>=360 && to<=1320 && from<to
      && (to-from)%minutes===0, 'Оберіть проміжок з 06:00 до 22:00, що вміщує цілу кількість прийомів.');
    demand(addDays(day,7*(weeks-1))<=until, 'Оберіть менше тижнів. Розклад доступний на 120 днів.');
    demand(day>today || clock(from)>time,'Вкажіть майбутній час.');
    return transaction(() => {
      const select = db.prepare('SELECT time,minutes FROM slots WHERE day=?');
      const insert = db.prepare('INSERT INTO slots(day,time,minutes) VALUES(?,?,?)');
      for (let w=0; w<weeks; w++) {
        const date = addDays(day,w*7);
        for (const other of select.all(date)) {
          const [h,m] = other.time.split(':').map(Number);
          const start = h*60+m;
          demand(start>=to || start+other.minutes<=from,
            'Час перетинається з прийомом ' + date + ' о ' + other.time + '. Розклад не змінено.', 409);
        }
        for (let start=from; start<to; start+=minutes) insert.run(date,clock(start),minutes);
      }
      return { count:(to-from)/minutes*weeks };
    });
  }

  const available = 'Цей час уже недоступний. Оберіть інший.';
  function reserve(input, manual=false) {
    const { name,phone } = contact(input);
    demand(input.consent===true && input.privacyVersion===privacyVersion, 'Підтвердьте згоду за актуальною політикою конфіденційності.');
    return transaction(() => {
      const slot = db.prepare('SELECT * FROM slots WHERE id=?').get(input.slot);
      const { today, time } = bounds();
      demand(slot && (slot.day>today || (slot.day===today && slot.time>time)), available,409);
      if (!manual) {
        const { total } = db.prepare(`SELECT count(*) AS total FROM appointments a JOIN slots s ON s.id=a.slot
          WHERE phone=? AND (day>? OR (day=? AND time>?))`).get(phone,today,today,time);
        demand(total<2, 'Для цього номера вже є два майбутні записи.',429);
      }
      const receipt = secret();
      const key = !manual && input.telegramConsent===true && notifyEnabled() ? secret() : null;
      const result = db.prepare(`INSERT OR IGNORE INTO appointments(slot,name,phone,receipt,confirmed,created,pairing,expires,consent_version,consent_source)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(input.slot,name,phone,digest(receipt),Number(manual),Date.now(),key && digest(key),Date.now()+900000,privacyVersion,manual?'doctor':'patient');
      demand(result.changes===1,available,409);
      if (!manual) notice('Новий запис',slot);
      return { slot, receipt, key };
    });
  }

  function change({ action, slot, receipt, created, name, phone }, admin) {
    return transaction(() => {
      const row = db.prepare(`SELECT s.*,a.receipt,a.created,a.chat,a.confirmed FROM slots s LEFT JOIN appointments a ON a.slot=s.id
        WHERE s.id=?`).get(slot);
      demand(row, available,409);
      if (action==='remove' && admin) {
        demand(!row.receipt,'Час уже заброньовано. Оновіть розклад.',409);
        db.prepare('DELETE FROM slots WHERE id=?').run(slot);
      } else {
        demand(row.receipt && (admin ? row.created===created : typeof receipt==='string' && digest(receipt)===row.receipt),
          'Запис недоступний або вже скасований.',409);
        if (action==='unsubscribe') {
          db.prepare('DELETE FROM notices WHERE slot=? AND chat IS NOT NULL').run(slot);
          db.prepare('UPDATE appointments SET chat=NULL,pairing=NULL,telegram_consent=NULL WHERE slot=?').run(slot);
        } else if (action==='correct' && admin) {
          const details=contact({name,phone});
          db.prepare('UPDATE appointments SET name=?,phone=? WHERE slot=?').run(details.name,details.phone,slot);
        } else if (action==='erase' && admin) {
          db.prepare('DELETE FROM notices WHERE slot=?').run(slot);
          db.prepare('DELETE FROM appointments WHERE slot=?').run(slot);
          if (row.day>bounds().today || (row.day===bounds().today && row.time>bounds().time)) db.prepare('DELETE FROM slots WHERE id=?').run(slot);
        } else if (action==='confirm' && admin) {
          demand(!row.confirmed,'Запис уже підтверджено.',409);
          if (row.chat) notice('Лікар підтвердив прийом',row,row.chat);
          db.prepare('UPDATE appointments SET confirmed=1 WHERE slot=?').run(slot);
        } else {
          demand(action==='cancel','Невідома дія.');
          const {today,time}=bounds();
          demand(row.day>today || (row.day===today && row.time>time),'Прийом уже почався.');
          db.prepare('DELETE FROM appointments WHERE slot=?').run(slot);
          if (admin) db.prepare('DELETE FROM slots WHERE id=?').run(slot);
          db.prepare('DELETE FROM notices WHERE slot=?').run(slot);
          if (row.chat) notice('Прийом скасовано',row,row.chat);
          notice(admin ? 'Лікар скасував прийом' : 'Пацієнт скасував запис',row);
        }
      }
      return {ok:true};
    });
  }

  function subscribe(key,chat) {
    transaction(() => {
      const row=db.prepare(`SELECT s.*,a.confirmed FROM appointments a JOIN slots s ON a.slot=s.id
        WHERE a.pairing=? AND a.expires>?`).get(digest(key),Date.now());
      if (!row) return;
      db.prepare('UPDATE appointments SET chat=?, pairing=NULL, telegram_consent=? WHERE slot=?').run(String(chat),Date.now(),row.id);
      notice(row.confirmed?'Прийом підтверджено':'Запис отримано. Очікуйте підтвердження лікаря',row,String(chat));
    });
  }

  function clean() {
    extend();
    db.prepare('DELETE FROM notices WHERE expires<=?').run(Date.now());
    db.prepare('UPDATE appointments SET pairing=NULL WHERE pairing IS NOT NULL AND expires<=?').run(Date.now());
    db.prepare('DELETE FROM generated WHERE day < ?').run(addDays(bounds().today,-30));
    db.prepare('DELETE FROM appointments WHERE slot IN (SELECT id FROM slots WHERE day < ?)').run(addDays(bounds().today,-30));
    db.prepare('DELETE FROM slots WHERE day < ?').run(addDays(bounds().today,-30));
  }
  return { db, list, schedule, reserve, change, clean, subscribe };
}
