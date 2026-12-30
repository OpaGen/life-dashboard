import assert from 'node:assert/strict';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

const base = {
  channels: [], metrics: [], intervalMinutes: 60,
  profile: { birthDate: '', country: '', sex: 'both' },
  visibility: { life: true, channels: true, counters: true, metrics: true, income: true },
  screenVisibility: { life: true, channels: true, counters: true, metrics: true, income: false },
};

function request(app, method, url, body, overrides = {}) {
  return app.handle({
    method, url, body, peer: '127.0.0.1',
    headers: { host: '127.0.0.1:8787', 'content-type': 'application/json' },
    ...overrides,
  });
}

test('saves concurrent counter changes and starts a new count in January', async (t) => {
  const { createDashboard } = await import('../src/server.mjs');
  let date = new Date(2026, 11, 31, 23, 59);
  const dir = mkdtempSync(join(tmpdir(), 'life-dashboard-'));
  const dataPath = join(dir, 'data.sqlite');
  let app = createDashboard({ dataPath, now: () => date });
  t.after(async () => { await app.close(); unlinkSync(dataPath); rmdirSync(dir); });

  const adjust = (counter, delta) => request(app, 'POST', '/api/counters', { counter, delta });
  assert.equal((await adjust('games', -1)).body.counters.games, 0);
  const changes = await Promise.all(Array.from({ length: 12 }, () => adjust('books', 1)));
  assert.ok(changes.every((change) => change.status === 200));
  await adjust('films', 1);
  await adjust('series', 1);
  await adjust('books', -1);
  await app.close();
  app = createDashboard({ dataPath, now: () => date });
  assert.deepEqual((await request(app, 'GET', '/api/dashboard')).body.counters,
    { books: 11, games: 0, films: 1, series: 1 });

  date = new Date(2027, 0, 1, 0, 1);
  const next = (await request(app, 'GET', '/api/dashboard')).body;
  assert.equal(next.counterYear, 2027);
  assert.deepEqual(next.counters, { books: 0, games: 0, films: 0, series: 0 });
  assert.equal((await adjust('unknown', 1)).status, 400);
  assert.equal((await adjust('books', 2)).status, 400);
});

test('keeps owner controls and hidden finances outside the LAN screen API', async (t) => {
  const { createDashboard } = await import('../src/server.mjs');
  const app = createDashboard({ dataPath: ':memory:', lan: true });
  t.after(() => app.close());
  const local = await request(app, 'GET', '/api/settings');
  assert.equal(local.status, 200);
  const token = new URL(local.body.screenUrls[0]).hash.slice(1);
  const headers = { host: '192.168.0.10:8787', authorization: `Bearer ${token}` };
  const remote = { peer: '192.168.0.24', headers };
  const csv = Buffer.from('date,amount\n2026-11-15,1250\n').toString('base64');
  const income = await request(app, 'POST', '/api/income/import', {
    name: 'private.csv', base64: csv, mapping: { date: 0, amount: 1 }, defaultCurrency: 'RUB',
  });
  assert.equal(income.status, 200);
  assert.equal((await request(app, 'GET', '/api/screen', undefined,
    { ...remote, headers: { host: headers.host } })).status, 401);
  assert.equal((await request(app, 'GET', '/api/settings', undefined, remote)).status, 403);
  assert.equal((await request(app, 'POST', '/api/counters', { counter: 'books', delta: 1 }, remote)).status, 403);
  assert.equal((await request(app, 'GET', '/api/screen', undefined, { ...remote, peer: '203.0.113.5' })).status, 403);
  const screen = await request(app, 'GET', '/api/screen', undefined, remote);
  assert.equal(screen.status, 200);
  assert.equal(screen.body.income, null);
  assert.ok(!JSON.stringify(screen.body).includes('private.csv'));
  assert.equal((await request(app, 'GET', '/api/dashboard')).body.income.months[0].total, 1250);

  const enabled = await request(app, 'PUT', '/api/settings', {
    ...base, screenVisibility: { ...base.screenVisibility, income: true },
  });
  assert.equal(enabled.status, 200);
  const shown = await request(app, 'GET', '/api/screen', undefined, remote);
  assert.equal(shown.body.income.months[0].total, 1250);
  assert.equal(shown.body.income.fileName, '');
});

test('rejects foreign hosts, cross-origin writes and non-JSON writes', async (t) => {
  const { createDashboard } = await import('../src/server.mjs');
  const app = createDashboard({ dataPath: ':memory:' });
  t.after(() => app.close());
  const patch = { counter: 'books', delta: 1 };
  const host = '127.0.0.1:8787';
  assert.equal((await request(app, 'GET', '/api/settings', undefined, { headers: { host: 'external.example:8787' } })).status, 403);
  assert.equal((await request(app, 'POST', '/api/counters', patch, { headers: { host, origin: 'http://external.example', 'content-type': 'application/json' } })).status, 403);
  assert.equal((await request(app, 'POST', '/api/counters', patch, { headers: { host, 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await request(app, 'GET', '/api/dashboard')).body.counters.books, 0);
});

test('refreshes multiple channels and retains their measurements during an upstream error', async (t) => {
  const { createDashboard } = await import('../src/server.mjs');
  let outage = false;
  let incomplete = false;
  let changed = false;
  let date = new Date(2026, 11, 1, 12);
  const fetcher = async (url, options) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (outage) return Response.json({}, { status: 503 });
    if (hostname === 'www.googleapis.com') {
      const handle = searchParams.get('forHandle');
      const statistics = handle === '@first'
        ? { subscriberCount: changed ? '100' : '102', viewCount: changed ? '321' : '302' }
        : { subscriberCount: '4', viewCount: '29' };
      return Response.json({ items: [{ snippet: { title: handle }, statistics: incomplete ? {} : statistics }] });
    }
    const { chat_id } = JSON.parse(options.body);
    if (pathname.endsWith('/getChat')) return Response.json({ ok: true, result: { title: chat_id } });
    return Response.json({ ok: true, result: chat_id === '@public1' ? 40 : 5 });
  };
  const app = createDashboard({ dataPath: ':memory:', fetcher, now: () => date });
  t.after(() => app.close());
  const settings = await request(app, 'PUT', '/api/settings', {
    ...base,
    intervalMinutes: 120,
    channels: [
      { platform: 'youtube', source: 'https://www.youtube.com/@First', name: '' },
      { platform: 'youtube', source: '@second', name: 'Дороги' },
      { platform: 'telegram', source: 'https://t.me/Public1', name: '' },
      { platform: 'telegram', source: '@public2', name: '' },
    ],
    credentials: { youtube: 'test-key', telegram: '1234:test-secret' },
  });
  assert.equal(settings.status, 200);
  assert.deepEqual(settings.body.credentials, { youtube: true, telegram: true });
  const first = (await request(app, 'POST', '/api/refresh', {})).body;
  assert.deepEqual(first.channels.map(({ subscribers, views }) => [subscribers, views]),
    [[102, 302], [4, 29], [40, null], [5, null]]);
  assert.equal(new Date(first.nextRefreshAt) - new Date(first.lastRefreshAt), 7_200_000);

  incomplete = true;
  const malformed = (await request(app, 'POST', '/api/refresh', {})).body;
  assert.equal(malformed.channels[0].subscribers, 102);
  assert.ok(malformed.channels[0].status);

  outage = true;
  date = new Date(2026, 11, 1, 14);
  const failed = (await request(app, 'POST', '/api/refresh', {})).body;
  assert.equal(failed.channels[0].subscribers, 102);
  assert.ok(failed.channels[0].status);
  assert.equal(failed.channels[0].updatedAt, first.channels[0].updatedAt);
  assert.equal(first.channels[0].subscribersDelta, null);
  outage = incomplete = false;
  changed = true;
  const updated = (await request(app, 'POST', '/api/refresh', {})).body.channels[0];
  assert.equal(updated.subscribersDelta, -2);
  assert.equal(updated.viewsDelta, 19);
  assert.equal(updated.comparedAt, first.channels[0].updatedAt);
  outage = true;
  assert.ok(!JSON.stringify(failed).includes('test-secret'));

  date = new Date(2027, 0, 3);
  const aged = (await request(app, 'GET', '/api/dashboard')).body;
  assert.equal(aged.channels[0].subscribers, null);
  assert.equal(aged.channels[0].views, null);
  assert.equal(aged.channels[2].subscribers, 40);
});

test('serves the real dashboard and preserves the preceding import if a file is invalid', async (t) => {
  const { createDashboard } = await import('../src/server.mjs');
  const app = createDashboard({ dataPath: ':memory:', port: 0 });
  t.after(() => app.close());
  const url = `http://127.0.0.1:${await app.listen()}`;
  const send = (path, options) => fetch(url + path, { signal: AbortSignal.timeout(5000), ...options });

  const page = await send('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Дашборд жизни/);
  assert.match((await send('/styles.css')).headers.get('content-type'), /^text\/css/);
  assert.match((await send('/app.mjs')).headers.get('content-type'), /^text\/javascript/);
  assert.equal((await send('/src/main.mjs')).status, 404);
  assert.equal((await send('/api/screen')).status, 401);

  const settings = await (await send('/api/settings')).json();
  const token = new URL(settings.screenUrls[0]).hash.slice(1);
  const screen = await send('/api/screen', { headers: { authorization: `Bearer ${token}` } });
  assert.equal(screen.status, 200);
  assert.equal((await screen.json()).visibility.income, false);

  function submit(csv) {
    return send('/api/income/import', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'income.csv', base64: Buffer.from(csv).toString('base64'),
        mapping: { date: 0, amount: 1 }, defaultCurrency: 'RUB',
      }),
    });
  }
  const accepted = await submit('date,amount\n2026-11-15,1700\n');
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).rowCount, 1);
  const rejected = await submit('date,amount\n2026-11-31,100\n');
  assert.equal(rejected.status, 400);
  assert.ok((await rejected.json()).error);
  const saved = await (await send('/api/dashboard')).json();
  assert.equal(saved.income.months[0].total, 1700);
  await request(app, 'PUT', '/api/settings', { ...base, visibility: { ...base.visibility, income: false } });
  const hidden = await (await send('/api/dashboard')).json();
  assert.equal(hidden.visibility.income, false);
  assert.equal(hidden.income.rowCount, 1);
});

test('saving channels schedules their first refresh without a manual request', async (t) => {
  const { createDashboard } = await import('../src/server.mjs');
  const app = createDashboard({
    dataPath: ':memory:', port: 0,
    fetcher: async () => Response.json({ items: [{
      snippet: { title: 'Example' }, statistics: { subscriberCount: '3', viewCount: '75' },
    }] }),
  });
  t.after(() => app.close());
  await app.listen();
  const configured = await request(app, 'PUT', '/api/settings', {
    ...base,
    channels: [{ platform: 'youtube', source: '@test', name: '' }],
    credentials: { youtube: 'test-key' },
  });
  assert.equal(configured.status, 200);
  const deadline = Date.now() + 2000;
  let snapshot;
  do {
    snapshot = (await request(app, 'GET', '/api/dashboard')).body;
    if (snapshot.channels[0].updatedAt) break;
    await delay(20);
  } while (Date.now() < deadline);
  assert.equal(snapshot.channels[0].subscribers, 3);
  assert.equal(new Date(snapshot.nextRefreshAt) - new Date(snapshot.lastRefreshAt), 3_600_000);
});

test('custom dashboard title is validated, preserved by settings updates and shared with screen views', async t => {
  const {createDashboard} = await import('../src/server.mjs');
  const app = createDashboard({dataPath:':memory:',lan:true});
  t.after(() => app.close());
  const initial = await request(app, 'GET', '/api/settings');
  assert.equal(initial.body.title, 'Дашборд жизни');
  const token = new URL(initial.body.screenUrls[0]).hash.slice(1);
  const title = 'Моя жизнь — мой маршрут';
  const saved = await request(app, 'PUT', '/api/title', {title:`  ${title}  `});
  assert.equal(saved.status, 200);
  assert.equal(saved.body.title, title);
  assert.equal((await request(app,'GET','/api/dashboard')).body.title,title);
  const remote = {peer:'192.168.0.24',headers:{host:'192.168.0.10:8787',authorization:`Bearer ${token}`}};
  assert.equal((await request(app,'GET','/api/screen',undefined,remote)).body.title,title);
  assert.equal((await request(app,'PUT','/api/title',{title:'Другой'},remote)).status,403);
  for (const invalid of ['', '   ', 123, null, 'a'.repeat(121)]) {
    assert.equal((await request(app,'PUT','/api/title',{title:invalid})).status,400);
  }
  assert.equal((await request(app,'PUT','/api/settings',base)).status,200);
  assert.equal((await request(app,'GET','/api/settings')).body.title,title);
});

test('custom dashboard title survives restarting the server', async t => {
  const {createDashboard} = await import('../src/server.mjs');
  const dir = mkdtempSync(join(tmpdir(),'life-dashboard-title-'));
  const dataPath = join(dir,'data.sqlite');
  let app = createDashboard({dataPath});
  t.after(async () => {await app.close(); unlinkSync(dataPath); rmdirSync(dir);});
  await request(app,'PUT','/api/title',{title:'Сегодня есть время для важного',phrases:['Моя первая фраза','Моя вторая фраза']});
  await app.close();
  app = createDashboard({dataPath});
  assert.equal((await request(app,'GET','/api/dashboard')).body.title,'Сегодня есть время для важного');
  assert.deepEqual((await request(app,'GET','/api/settings')).body.titlePhrases,['Моя первая фраза','Моя вторая фраза']);
});

test('title rotation settings persist without resetting the cycle on title saves', async t => {
  const {createDashboard} = await import('../src/server.mjs');
  let date = new Date('2026-12-28T12:00:00Z');
  const app = createDashboard({dataPath:':memory:',now:()=>date});
  t.after(()=>app.close());
  const first = await request(app,'PUT','/api/title',{title:'Мой маршрут',rotationIntervalSeconds:10});
  assert.equal(first.status,200);
  assert.deepEqual(first.body.titleRotation,{intervalSeconds:10,startedAt:'2026-12-28T12:00:00.000Z'});
  date = new Date('2026-12-28T12:00:25Z');
  const next = await request(app,'PUT','/api/title',{title:'Свой заголовок',rotationIntervalSeconds:10});
  assert.deepEqual(next.body.titleRotation,first.body.titleRotation);
  assert.deepEqual((await request(app,'GET','/api/dashboard')).body.titleRotation,first.body.titleRotation);
  assert.equal((await request(app,'PUT','/api/title',{title:'Свой',rotationIntervalSeconds:11})).status,400);
  const disabled = await request(app,'PUT','/api/title',{title:'Свой',rotationIntervalSeconds:0});
  assert.deepEqual(disabled.body.titleRotation,{intervalSeconds:0,startedAt:null});
});

test('individual panels can be hidden and restored without losing counter data or hiding other panels', async t => {
  const {createDashboard} = await import('../src/server.mjs');
  const app = createDashboard({dataPath:':memory:',lan:true});
  t.after(()=>app.close());
  await request(app,'POST','/api/counters',{counter:'books',delta:1});
  await request(app,'POST','/api/counters',{counter:'games',delta:1});
  const hide = await request(app,'PUT','/api/panel-visibility',{panel:'books',visible:false,scope:'visibility'});
  assert.equal(hide.status,200);
  const hidden = (await request(app,'GET','/api/dashboard')).body;
  assert.equal(hidden.visibility.books,false);
  assert.equal(hidden.visibility.games,true);
  assert.equal(hidden.counters.games,1);
  assert.equal(hidden.counters.books,undefined);
  const settings = (await request(app,'GET','/api/settings')).body;
  assert.equal(settings.visibility.books,false);
  assert.equal(settings.screenVisibility.books,true);
  await request(app,'PUT','/api/panel-visibility',{panel:'books',visible:true,scope:'visibility'});
  assert.equal((await request(app,'GET','/api/dashboard')).body.counters.books,1);
  await request(app,'PUT','/api/settings',{...base,visibility:{...base.visibility,counters:false,books:true}});
  const migrated = (await request(app,'GET','/api/dashboard')).body.visibility;
  assert.equal(migrated.books,true);
  assert.equal(migrated.games,false);
  assert.equal((await request(app,'PUT','/api/panel-visibility',{panel:'unknown',visible:false})).status,400);
  assert.equal((await request(app,'PUT','/api/panel-visibility',{panel:'books',visible:'yes'})).status,400);
  assert.equal((await request(app,'PUT','/api/panel-visibility',{panel:'books',visible:false,scope:'profile'})).status,400);
  assert.equal((await request(app,'PUT','/api/panel-visibility',{panel:'books',visible:false},{peer:'192.168.0.24',headers:{host:'192.168.0.10:8787'}})).status,403);
});

test('user phrases replace defaults, restart the cycle only when edited and reach screen views', async t => {
  const {createDashboard} = await import('../src/server.mjs');
  let date = new Date('2026-12-28T12:00:00Z');
  const app = createDashboard({dataPath:':memory:',lan:true,now:()=>date});
  t.after(()=>app.close());
  const original = (await request(app,'GET','/api/settings')).body;
  assert.equal(original.titlePhrases.length,10);
  const first = await request(app,'PUT','/api/title',{title:'Мой маршрут',phrases:['  Моя\nцель  ','Мой следующий шаг'],rotationIntervalSeconds:10});
  assert.equal(first.status,200);
  assert.deepEqual(first.body.titlePhrases,['Моя цель','Мой следующий шаг']);
  date = new Date('2026-12-28T12:00:25Z');
  const same = await request(app,'PUT','/api/title',{title:'Свой',phrases:['Моя цель','Мой следующий шаг'],rotationIntervalSeconds:10});
  assert.equal(same.body.titleRotation.startedAt,first.body.titleRotation.startedAt);
  const edited = await request(app,'PUT','/api/title',{title:'Свой',phrases:['Новая фраза'],rotationIntervalSeconds:10});
  assert.equal(edited.body.titleRotation.startedAt,date.toISOString());
  const legacy = await request(app,'PUT','/api/title',{title:'Другой заголовок'});
  assert.deepEqual(legacy.body.titlePhrases,['Новая фраза']);
  const token = new URL(original.screenUrls[0]).hash.slice(1);
  const screen = await request(app,'GET','/api/screen',undefined,{peer:'192.168.0.24',headers:{host:'192.168.0.10:8787',authorization:`Bearer ${token}`}});
  assert.deepEqual(screen.body.titlePhrases,['Новая фраза']);
  for (const phrases of [null,'text',[''],[12],['x'.repeat(121)],Array(51).fill('Фраза')]) {
    assert.equal((await request(app,'PUT','/api/title',{title:'Свой',phrases})).status,400);
  }
  assert.deepEqual((await request(app,'GET','/api/settings')).body.titlePhrases,['Новая фраза']);
  const empty = await request(app,'PUT','/api/title',{title:'Свой',phrases:[],rotationIntervalSeconds:10});
  assert.deepEqual(empty.body.titlePhrases,[]);
  assert.deepEqual(empty.body.titleRotation,{intervalSeconds:0,startedAt:null});
});

test('calendar normalizes links, hides secrets and caches public events', async t => {
  const {createDashboard} = await import('../src/server.mjs');
  let calls = 0;
  const app = createDashboard({dataPath:':memory:',fetcher:async(url,options)=>{
    calls++;
    assert.equal(url.pathname,'/calendar/v3/calendars/demo%40example.com/events');
    assert.equal(options.headers['X-Goog-Api-Key'],'secret-key-123');
    assert.equal(url.searchParams.get('singleEvents'),'true');
    return Response.json({items:[{summary:'Встреча',start:{date:'2027-01-01'},end:{date:'2027-01-02'}},{status:'cancelled'}]});
  }});
  t.after(()=>app.close());
  const calendar = {id:'https://calendar.google.com/calendar/embed?src=demo%40example.com',key:'secret-key-123'};
  const saved = await request(app,'PUT','/api/settings',{...base,calendar});
  assert.deepEqual(saved.body.calendar,{id:'demo@example.com',hasKey:true});
  assert.equal(saved.body.screenVisibility.calendar,false);
  assert.ok(!JSON.stringify(saved.body).includes(calendar.key));
  await request(app,'PUT','/api/settings',{...base,calendar:{id:calendar.id,key:''}});
  for(let i=0;i<2;i++){
    const result = await request(app,'GET','/api/calendar');
    assert.equal(result.body.calendar.events.length,1);
  }
  assert.equal(calls,1);
  assert.equal((await request(app,'PUT','/api/settings',{...base,calendar:{...calendar,id:'https://example.com/?src=a@b'}})).status,400);
  await request(app,'PUT','/api/settings',{...base,calendar:{id:'',key:''}});
  assert.equal((await request(app,'GET','/api/calendar')).body.calendar,null);
});

test('photo rotation, interval, privacy and visibility defaults', async t=>{
  const {createDashboard}=await import('../src/server.mjs');
  const {writeFileSync,symlinkSync,rmSync}=await import('node:fs');
  const folder=mkdtempSync(join(tmpdir(),'dashboard-gallery-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const app=createDashboard({dataPath:':memory:'});
  t.after(()=>app.close());
  const initial=(await request(app,'GET','/api/settings')).body;
  const token=new URL(initial.screenUrls[0]).hash.slice(1);
  const screen={headers:{host:'localhost',authorization:'Bearer '+token}};
  const save=seconds=>request(app,'PUT','/api/settings',{...base,photos:{folder,seconds}});
  assert.equal((await save(10)).status,400);
  writeFileSync(join(folder,'A.JPG'),'one');
  writeFileSync(join(folder,'b.png'),'two');
  writeFileSync(join(folder,'other.txt'),'skip');
  symlinkSync(join(folder,'other.txt'),join(folder,'ignore.jpg'));
  assert.equal((await save(1)).status,400);
  const saved=(await save(5)).body;
  assert.equal(saved.visibility.clock,true);
  assert.equal(saved.visibility.photos,true);
  assert.equal(saved.screenVisibility.photos,false);
  const view=(await request(app,'GET','/api/dashboard')).body;
  assert.equal(view.photos.seconds,5);
  assert.ok(!JSON.stringify(view).includes(folder));
  const first=await request(app,'GET','/api/photo');
  const second=await request(app,'GET','/api/photo');
  assert.deepEqual([first.body.toString(),second.body.toString()].sort(),['one','two']);
  assert.equal((await request(app,'GET','/api/screen/photo',null,screen)).status,404);
  await request(app,'PUT','/api/panel-visibility',{panel:'photos',scope:'screenVisibility',visible:true});
  assert.equal((await request(app,'GET','/api/screen/photo')).status,401);
  assert.equal((await request(app,'GET','/api/screen/photo',null,screen)).status,200);
});

test('photo frame accepts nested-only collections, skips loops and detects new files',async t=>{
  const {photoSettings,photoReader}=await import('../src/photos.mjs');
  const {mkdirSync,writeFileSync,symlinkSync,rmSync}=await import('node:fs');
  const folder=mkdtempSync(join(tmpdir(),'gallery-tree-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const nested=join(folder,'Путешествия','2026','Лето');
  mkdirSync(nested,{recursive:true});
  mkdirSync(join(folder,'.hidden'));
  writeFileSync(join(folder,'.hidden','private.jpg'),'hidden');
  symlinkSync(folder,join(nested,'loop'),'dir');
  const input={folder,seconds:10};
  await assert.rejects(photoSettings(input),/подпапках/);
  writeFileSync(join(nested,'pic.JPG'),'nested');
  const config=await photoSettings(input);
  const read=photoReader();
  assert.equal((await read(config)).body.toString(),'nested');
  writeFileSync(join(folder,'pic.JPG'),'root');
  assert.equal((await read(config)).body.toString(),'root');
});

test('channel polling backs off on network loss and resumes normal cadence after recovery',async t=>{
  const {createDashboard}=await import('../src/server.mjs');
  let offline=true;
  const app=createDashboard({dataPath:':memory:',fetcher:async()=>{
    if(offline) throw new TypeError('connection reset');
    return Response.json({items:[{snippet:{title:'Demo'},statistics:{subscriberCount:'7',viewCount:'75'}}]});
  }});
  t.after(()=>app.close());
  await request(app,'PUT','/api/settings',{...base,channels:[{platform:'youtube',source:'@demo',name:''}],credentials:{youtube:'test-key'}});
  for(const minutes of [1,2,4,5,5,60]){
    offline=minutes!==60;
    const {body}=await request(app,'POST','/api/refresh',{});
    assert.equal(Date.parse(body.nextRefreshAt)-Date.parse(body.lastRefreshAt),minutes*60000);
    if(!offline) assert.equal(body.channels[0].subscribers,7);
  }
});
