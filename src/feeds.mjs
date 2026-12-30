import {XMLParser} from 'fast-xml-parser';
import {channelKey} from './channels.mjs';

const sources = {
  habr:'https://habr.com/ru/rss/articles/',
  lenta:'https://lenta.ru/rss/news',
  kommersant:'https://www.kommersant.ru/rss/news.xml'
};
export const defaults = {city:'Москва',rss:'habr'};
export function normalizeFeeds(value) {
  if (typeof value?.city !== 'string' || !value.city.trim() || value.city.length>80 ||
      typeof value.rss!=='string' || !Object.hasOwn(sources,value.rss)) throw new Error('Проверь город и источник новостей.');
  return {city:value.city.trim(),rss:value.rss};
}

const xml = new XMLParser({ignoreAttributes:false,parseTagValue:false});
const array = value => value == null ? [] : [value].flat();
const numeric = value => /^\d+$/.test(value) ? Number(value) : null;

export function makeFeeds(fetcher,remember=()=>{},clock=Date.now) {
  const cache = new Map();
  function cached(key,minutes,load) {
    const hit = cache.get(key);
    if (hit?.until>clock()) return hit.value;
    if (cache.size>100) cache.delete(cache.keys().next().value);
    const record = {until:clock()+minutes*60000};
    record.value = load().then(value=>{
      if (key.startsWith('weather:')) {
        const midnight=value.days?.[1]?.time*1000;
        if (midnight>clock()) record.until=midnight;
        else record.until=clock()+15*60000;
      }
      if (value?.stale) record.until=clock()+60000;
      record.last=value;
      record.at=clock();
      return value;
    }).catch(()=>{
      record.until=clock()+60000;
      if (key.startsWith('weather:') && hit?.last?.hours.at(-1)?.time+3600>clock()/1000) {
        record.last=hit.last;
        return {...hit.last,stale:true};
      }
      if (key.startsWith('rss:') && hit?.last && clock()-hit.at<3600000) {
        record.last=hit.last;
        record.at=hit.at;
        return hit.last.map(item=>({...item,stale:true}));
      }
      if (key.startsWith('video:') && hit?.last && clock()-hit.at<86400000) {
        record.last=hit.last;
        record.at=hit.at;
        return {...hit.last,stale:true};
      }
      return null;
    });
    cache.set(key,record);
    return record.value;
  }
  async function request(url,key) {
    const res = await fetcher(url,{signal:AbortSignal.timeout(12000),headers:key ? {'X-Goog-Api-Key':key} : {}});
    if (!res.ok) throw new Error();
    return res;
  }
  async function feed(url) {
    const text = await (await request(url)).text();
    if (text.length>3000000 || /<!DOCTYPE/i.test(text)) throw new Error();
    return xml.parse(text);
  }
  function forecast(city) {
    return cached('weather:'+city,1440,async()=>{
      const query = new URLSearchParams({name:city,count:'1',language:'ru'});
      const geo = await (await request('https://geocoding-api.open-meteo.com/v1/search?'+query)).json();
      const place = geo.results?.[0];
      if (!place) return {error:'Город не найден. Проверь название в настройках.'};
      const params = new URLSearchParams({
        latitude:place.latitude, longitude:place.longitude,timezone:'auto',forecast_days:'2',timeformat:'unixtime',
        current:'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
        hourly:'temperature_2m,precipitation_probability,apparent_temperature,weather_code,wind_speed_10m',daily:'sunrise,sunset',wind_speed_unit:'ms'
      });
      const data = await (await request('https://api.open-meteo.com/v1/forecast?'+params)).json();
      const {current,hourly,daily,timezone}=data;
      return {city:place.name,timezone,current,
        days:daily.time.map((time,i)=>({time,rise:daily.sunrise[i],set:daily.sunset[i]})),
        hours:hourly.time.map((time,i)=>({time,temp:hourly.temperature_2m[i],rain:hourly.precipitation_probability[i],code:hourly.weather_code?.[i],apparent:hourly.apparent_temperature?.[i],wind:hourly.wind_speed_10m?.[i]}))};
    });
  }
  function news(source) {
    return cached('rss:'+source,15,async()=>{
      const data = await feed(sources[source]);
      return array(data.rss.channel.item).flatMap(item=>{
        if (typeof item.title!=='string' || typeof item.link!=='string' || !/^https?:\/\//i.test(item.link)) return [];
        return [{title:item.title,url:item.link,date:Date.parse(item.pubDate)||null}];
      }).slice(0,12);
    });
  }
  async function latest(channel,state) {
    const snapshot=state.snapshots[channelKey(channel)];
    const key=state.credentials.youtube;
    const name=channel.name || snapshot?.name || channel.source;
    const id=snapshot?.channelId || snapshot?.providerUrl?.split('/').at(-1) || channel.source;
    const video=await cached('video:'+id+':'+Boolean(key),10,async()=>{
      let channelId=id;
      if (!/^UC[\w-]{22}$/.test(channelId)) {
        if (!key) return null;
        const result=await (await request('https://www.googleapis.com/youtube/v3/channels?part=id&forHandle='+encodeURIComponent(channel.source),key)).json();
        channelId=result.items[0].id;
      }
      const saved=state.videoRefs?.[channelId];
      let video;
      try {
        const data = await feed('https://www.youtube.com/feeds/videos.xml?channel_id='+channelId);
        const entry=array(data.feed.entry)[0];
        const stats=entry['media:group']['media:community'];
        video={id:entry['yt:videoId'],title:entry.title,date:entry.published,
          views:numeric(stats?.['media:statistics']?.['@_views']),ratings:numeric(stats?.['media:starRating']?.['@_count'])};
      } catch {
        if (saved && clock()-saved.time<86400000) {
          video={id:saved.id,title:saved.title,stale:true};
        } else {
        if (!key) throw new Error();
        const list=await (await request('https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=1&playlistId=UU'+channelId.slice(2),key)).json();
        const item=list.items[0].snippet;
        video={id:item.resourceId.videoId,title:item.title,date:item.publishedAt};
        }
      }
      if (!/^[\w-]{11}$/.test(video.id)) throw new Error();
      if (!video.stale) remember(channelId,{id:video.id,title:video.title,time:clock()});
      if (key) {
        try {
          const result=await (await request('https://www.googleapis.com/youtube/v3/videos?part=statistics&id='+video.id,key)).json();
          const stats=result.items[0].statistics;
          video.views=numeric(stats.viewCount) ?? video.views;
          video.likes=numeric(stats.likeCount);
          video.comments=numeric(stats.commentCount);
        } catch {video.error=true;}
      }
      if (!key || video.error) {
        try {
          const result=await (await request('https://api.socialcounts.org/youtube-video-live-view-count/'+video.id)).json();
          const stats=result.counters.api;
          video.views=numeric(stats.viewCount) ?? video.views;
          video.likes=numeric(stats.likeCount);
          video.comments=numeric(stats.commentCount);
          video.social=true;
        } catch { /* Keep the measurements supplied by the channel feed. */ }
      }
      return video;
    });
    return {name,video};
  }
  return async (state,visible,kind)=>{
    const {city,rss}=state.feeds ?? defaults;
    if (kind==='weather' && (visible.weather || visible.sun)) return forecast(city);
    if (kind==='news' && visible.news) return news(rss);
    if (kind==='videos' && visible.videos) return Promise.all(state.channels.filter(c=>c.platform==='youtube').map(c=>latest(c,state)));
    return null;
  };
}
