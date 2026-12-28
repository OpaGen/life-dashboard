import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {panelKeys} from '../public/panels.mjs';
import {motivationalTitles} from '../public/title-options.mjs';

export const sections = panelKeys;
export const emptyCounters = { books: 0, games: 0, films: 0, series: 0 };

function initialState() {
  const visibility = Object.fromEntries(sections.map((section) => [section, true]));
  return {
    title: 'Дашборд жизни',
    titleRotation: {intervalSeconds:0, startedAt:null},
    titlePhrases: [...motivationalTitles],
    profile: { birthDate: '', sex: 'both', country: '' },
    channels: [], metrics: [], intervalMinutes: 60, visibility,
    screenVisibility: { ...visibility, income: false, calendar: false, photos: false, weather:false, sun:false, news:false, videos:false, pet:false, memories:false },
    credentials: { youtube: '', telegram: '' },
    screenToken: randomBytes(32).toString('hex'),
    income: null, counters: {}, snapshots: {}, lastRefreshAt: null, channelRevision: 0,
  };
}

export function openState(file) {
  if (file !== ':memory:') {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') {
      closeSync(openSync(file, 'a', 0o600));
      chmodSync(file, 0o600);
    }
  }
  const db = new DatabaseSync(file, { timeout: 5000 });
  db.exec('PRAGMA secure_delete = ON');
  db.exec('CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL) STRICT');
  db.prepare('INSERT OR IGNORE INTO settings (id, json) VALUES (1, ?)').run(JSON.stringify(initialState()));
  const get = db.prepare('SELECT json FROM settings WHERE id = 1');
  const put = db.prepare('UPDATE settings SET json = ? WHERE id = 1');

  function read() {
    return JSON.parse(get.get().json);
  }

  function update(change) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const state = read();
      change(state);
      put.run(JSON.stringify(state));
      db.exec('COMMIT');
      return state;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return { read, update, close: () => db.close() };
}
