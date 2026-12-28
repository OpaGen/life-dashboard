import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeFeeds,normalizeFeeds} from '../src/feeds.mjs';
import {memoryReader} from '../src/photos.mjs';
import {mkdtemp,writeFile,utimes,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('RSS safely filters links and caches requests',async()=>{
  let calls=0;
  const read=makeFeeds(async()=>{
    calls++;
    return new Response('<rss><channel><item><title>Тест</title><link>https://habr.com/</link></item><item><title>X</title><link>javascript:x</link></item></channel></rss>');
  });
  assert.equal(await read({}, {}, 'news'),null);
  for (let i=0;i<2;i++) assert.deepEqual(await read({},{news:true},'news'),[{title:'Тест',url:'https://habr.com/',date:null}]);
  assert.equal(calls,1);
  assert.throws(()=>normalizeFeeds({city:'Тула',rss:'random'}));
});
test('weather and sun share a forecast and respect visibility',async()=>{
  let calls=0;
  const read=makeFeeds(async url=>{
    calls++;
    return Response.json(url.includes('geocoding')?{results:[{latitude:51,longitude:30,name:'Город'}]}:{
      current:{temperature_2m:1},hourly:{time:[10],temperature_2m:[5],precipitation_probability:[20]},
      daily:{time:[0],sunrise:[10],sunset:[60]},timezone:'UTC'});
  });
  const weather=await read({},{weather:true},'weather');
  const sun=await read({},{sun:true},'weather');
  assert.equal(calls,2);
  assert.equal(sun.days[0].rise,10);
  assert.equal(weather.hours[0].rain,20);
});
test('YouTube loads newest entry and enriches it with official statistics',async()=>{
  const read=makeFeeds(async url=>url.includes('googleapis')?
    Response.json({items:[{statistics:{viewCount:'45',likeCount:'10',commentCount:'3'}}]}):
    new Response('<feed><entry><yt:videoId>ABCDEFGHIJK</yt:videoId><title>Видео</title><media:group><media:community><media:statistics views="40"/><media:starRating count="9"/></media:community></media:group></entry></feed>'));
  const state={channels:[{platform:'youtube',source:'UC1234567890123456789012'}],snapshots:{},credentials:{}};
  const get=async()=> (await read(state,{videos:true},'videos'))[0].video;
  assert.equal((await get()).views,40);
  state.credentials.youtube='test';
  const video=await get();
  assert.deepEqual([video.likes,video.comments,video.views],[10,3,45]);
});
test('memories match the day in a previous year and exclude current year',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'memories-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  for (const [name,date] of [['then',new Date(2024,5,10,12)],['now',new Date(2026,5,10,12)],['other',new Date(2024,5,11,12)]]) {
    const file=join(folder,name+'.jpg');
    await writeFile(file,name);
    await utimes(file,date,date);
  }
  const photo=await memoryReader()({folder},new Date(2026,5,10));
  assert.equal(photo.year,2024);
  assert.equal(photo.body.toString(),'then');
});
test('saved video can refresh exact social counters when the channel feed is offline',async()=>{
  const id='UC1234567890123456789012';
  const read=makeFeeds(async url=>{
    if (url.includes('www.youtube.com')) throw new Error();
    return Response.json({counters:{api:{viewCount:500,likeCount:7,commentCount:0}}});
  });
  const state={channels:[{platform:'youtube',source:id}],snapshots:{},credentials:{},videoRefs:{[id]:{id:'ABCDEFGHIJK',title:'Видео',time:Date.now()}}};
  const [{video}]=await read(state,{videos:true},'videos');
  assert.deepEqual([video.stale,video.views,video.likes,video.comments],[true,500,7,0]);
});
