import {readdir, open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join, dirname, isAbsolute, resolve, extname} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';

// exifr caches options by object identity. Reuse one key across files and scans.
const memoryTags = ['DateTimeOriginal','CreateDate'];
const formats = new Map(Object.entries({'.jpg':'jpeg','.jpeg':'jpeg','.png':'png','.webp':'webp','.avif':'avif'}));

function folderPath(value) {
  if (typeof value !== 'string' || !isAbsolute(value)) throw new Error('Укажи полный путь к папке с фотографиями.');
  return resolve(value);
}

export async function browsePhotos(value) {
  const folder = folderPath(value === '' ? homedir() : value);
  const entries = await readdir(folder,{withFileTypes:true});
  const folders = entries.filter(e=>e.isDirectory() && !e.name.startsWith('.'))
    .map(e=>e.name).sort((a,b)=>a.localeCompare(b,'ru')).map(name=>({name,path:join(folder,name)}));
  return {folder,parent:dirname(folder),folders};
}

async function images(folder, firstOnly = false) {
  const pending = [folder];
  const files = [];
  while (pending.length) {
    const directory = pending.pop();
    let entries;
    try {
      entries = await readdir(directory, {withFileTypes:true});
    } catch (error) {
      if (directory === folder) throw error;
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile() && formats.has(extname(entry.name).toLowerCase())) {
        files.push(path);
        if (firstOnly) return files;
      }
    }
  }
  return files;
}

export async function photoSettings(input,previous) {
  if (typeof input?.folder !== 'string' || !Number.isInteger(input.seconds) || input.seconds<5 || input.seconds>86400)
    throw new Error('Выбери интервал смены фото от 5 до 86 400 секунд.');
  const folder = input.folder.trim() ? folderPath(input.folder.trim()) : '';
  if (folder && folder !== previous?.folder) {
    const files = await images(folder,true).catch(()=>null);
    if (!files) throw new Error('Не удалось открыть папку с фотографиями. Проверь путь и доступ.');
    if (!files.length) throw new Error('В папке и её подпапках нет фотографий JPG, PNG, WebP или AVIF.');
  }
  return {folder,seconds:input.seconds,revision:folder === previous?.folder ? previous.revision : randomUUID()};
}

export function photoReader() {
  let last;
  return async (config,selection) => {
    if (!config?.folder) return {status:404,body:{}};
    try {
      const files = selection ?? await images(config.folder);
      const alternatives = files.filter(path=>path!==last);
      const pool = alternatives.length ? alternatives : files;
      while (pool.length) {
        const index = Math.floor(Math.random()*pool.length);
        const [path] = pool.splice(index,1);
        const file = await open(path,constants.O_RDONLY | (constants.O_NOFOLLOW || 0)).catch(()=>null);
        if (!file) continue;
        try {
          const stat = await file.stat();
          if (!stat.isFile() || !stat.size || stat.size>32*1024*1024) continue;
          const body = await file.readFile();
          last = path;
          return {status:200,body,path,type:'image/'+formats.get(extname(path).toLowerCase())};
        } catch { continue; } finally { await file.close(); }
      }
    } catch {}
    return {status:404,body:{error:'Нет доступных фотографий.'}};
  };
}

export function memoryReader() {
  let cached;
  return async (config,now) => {
    if (!config?.folder) return {status:404,body:{}};
    const day=now.toDateString();
    if (cached?.folder!==config.folder || cached.day!==day || cached.until<now.getTime()) {
      cached={folder:config.folder,day,until:now.getTime()+900000,read:photoReader(),matches:findMemories(config.folder,now)};
    }
    const entry=cached;
    const matches=await entry.matches;
    const result=await entry.read(config,[...matches.keys()]);
    if (result.status===200) result.year=matches.get(result.path);
    return result;
  };
}

async function findMemories(folder,now) {
  const matches=new Map();
  const files=await images(folder).catch(()=>[]);
  const {default:exifr}=await import('exifr');
  for (const path of files) {
    let file;
    try {
      file=await open(path,constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
      const stat=await file.stat();
      if (!stat.isFile() || stat.size>32*1024*1024) continue;
      const buffer=Buffer.alloc(Math.min(stat.size,128*1024));
      await file.read(buffer,0,buffer.length,0);
      const tags=await exifr.parse(buffer,memoryTags).catch(()=>null);
      const date=tags?.DateTimeOriginal ?? tags?.CreateDate ?? stat.mtime;
      if (date.getMonth()===now.getMonth() && date.getDate()===now.getDate() && date.getFullYear()<now.getFullYear())
        matches.set(path,date.getFullYear());
    } catch { /* Skip unreadable files. */ }
    finally { await file?.close(); }
  }
  return matches;
}
