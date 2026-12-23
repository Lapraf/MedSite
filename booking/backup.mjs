import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

// Small, consistent SQLite exports for recovery. Never copy the live database file.
export function dailyBackup(db,directory,now=new Date()) {
  const folder=join(directory,'backups');
  mkdirSync(folder,{recursive:true,mode:0o700});
  const name=now.toISOString().slice(0,10)+'.sqlite';
  const pending=join(folder,'pending.sqlite');
  const copies=readdirSync(folder).filter(file=>/^\d{4}-\d{2}-\d{2}\.sqlite$/.test(file));
  rmSync(pending,{force:true});
  if (!copies.includes(name)) {
    try {
      db.prepare('VACUUM INTO ?').run(pending);
      const copy=new DatabaseSync(pending,{readOnly:true});
      try {
        if (copy.prepare('PRAGMA quick_check').get().quick_check!=='ok') throw Error('SQLite backup failed');
      } finally { copy.close(); }
      renameSync(pending,join(folder,name));
      copies.push(name);
    } finally { rmSync(pending,{force:true}); }
  }
  const oldest = new Date(now.getTime()-86400000).toISOString().slice(0,10)+'.sqlite';
  for (const file of copies.sort().filter((file,index)=>file<oldest || index<copies.length-2)) rmSync(join(folder,file));
}
