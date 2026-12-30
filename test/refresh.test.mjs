import {test} from 'node:test';
import assert from 'node:assert/strict';
import {refreshReason,weatherAt} from '../public/refresh.mjs';
import {makeFeeds} from '../src/feeds.mjs';
import {memoryReader} from '../src/photos.mjs';
import {mkdtemp,writeFile,utimes,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('refresh after sleep, local midnight and clock correction',()=>{
  const start=+new Date(2026,11,31,23,59,59);
  assert.equal(refreshReason(start,start+1000),'day');
  assert.equal(refreshReason(start-20000,start),'wake');
  assert.equal(refreshReason(start,start-1000),'wake');
  assert.equal(refreshReason(start-1000,start),null);
});

test('weather selects hourly conditions without new requests until midnight in the city',async()=>{
  let now=Date.parse('2026-12-28T20:59:00Z'),count=0;
  const midnight=Date.parse('2026-12-28T21:00:00Z')/1000;
  const read=makeFeeds(async url=>{
    count++;
    return Response.json(url.includes('geocoding')?{results:[{name:'Москва',latitude:55,longitude:37}]}:{
      timezone:'Europe/Moscow',current:{temperature_2m:7},
      daily:{time:[midnight-86400,midnight],sunrise:[1,2],sunset:[3,4]},
      hourly:{time:[midnight-7200,midnight-3600],temperature_2m:[2,1],weather_code:[1,2],
        apparent_temperature:[0,-1],wind_speed_10m:[3,4],precipitation_probability:[0,5]}});
  },()=>{},()=>now);
  const get=()=>read({},{weather:true},'weather');
  const data=await get();
  assert.equal(weatherAt(data,midnight-4000).temperature_2m,2);
  assert.equal(weatherAt(data,midnight-10).apparent_temperature,-1);
  await get();
  assert.equal(count,2);
  now=midnight*1000;
  await get();
  assert.equal(count,4);
});

test('memories replace yesterday at midnight even while the folder cache is fresh',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'memory-date-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  for(const day of [28,29]){
    const path=join(folder,day+'.jpg');
    const date=new Date(2024,11,day,12);
    await writeFile(path,String(day));
    await utimes(path,date,date);
  }
  const read=memoryReader();
  for(const now of [new Date(2026,11,28,23,59),new Date(2026,11,29,0,0)]) {
    const result=await read({folder},now);
    assert.equal(result.body.toString(),String(now.getDate()));
  }
});

test('EXIF option cache has one key across 48 hours of repeated scans',async t=>{
  const {default:exifr}=await import('exifr');
  const parse=t.mock.method(exifr,'parse',async()=>null);
  const folder=await mkdtemp(join(tmpdir(),'memory-cache-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  for(const name of ['a.jpg','b.jpg']) await writeFile(join(folder,name),'photo');
  const read=memoryReader();
  for(let i=0;i<192;i++) await read({folder},new Date(2026,0,1,0,i*15));
  assert.ok(parse.mock.callCount()>=192);
  assert.equal(new Set(parse.mock.calls.map(c=>c.arguments[1])).size,1);
});

test('calendar uses a bounded backup on disconnect and replaces it on reconnect',async()=>{
  const {calendarReader}=await import('../src/calendar.mjs');
  let offline=false;
  const read=calendarReader(async()=>{
    if(offline) throw new TypeError('network down');
    return Response.json({items:[]});
  });
  const config={id:'demo@example.com',key:'demo'};
  const now=Date.now();
  assert.deepEqual(await read(config,new Date(now)),{events:[]});
  offline=true;
  assert.deepEqual(await read(config,new Date(now+300000)),{events:[],stale:true});
  offline=false;
  assert.deepEqual(await read(config,new Date(now+360000)),{events:[]});
  offline=true;
  assert.ok((await read(config,new Date(now+90000000))).error);
});

test('RSS retries after a minute and clears the stale flag',async()=>{
  let now=0,down=false;
  const read=makeFeeds(async()=>{
    if(down) throw new TypeError('no connection');
    return new Response('<rss><channel><item><title>Test</title><link>https://habr.com/</link></item></channel></rss>');
  },()=>{},()=>now);
  const news=()=>read({},{news:true},'news');
  const initial=await news();
  now+=900000;
  down=true;
  assert.equal((await news())[0].stale,true);
  down=false;
  now+=60000;
  assert.deepEqual(await news(),initial);
});
