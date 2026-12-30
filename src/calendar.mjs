import ical from 'node-ical';

export function calendarSettings(input, previous) {
  if (typeof input?.id !== 'string' || typeof input.key !== 'string') throw new Error('Проверь поля календаря.');
  let id = input.id.trim().replace(/\\&/g, '&').replace(/&amp;/g, '&');
  const secret = input.ics?.trim() || '';
  let token;
  if (secret || id.includes('/private-')) {
    const match = (secret || id).match(/^https:\/\/calendar\.google\.com\/calendar\/ical\/([^/]+)\/private-([\w-]+)\/basic\.ics$/);
    if (!match) throw new Error('Проверь секретную ссылку Google в формате iCal.');
    id = decodeURIComponent(match[1]);
    token = match[2];
  }
  const key = input.key.trim() || previous?.key;
  if (!id && !input.key.trim()) return null;
  if (id.startsWith('https://')) {
    try {
      const url = new URL(id);
      if (url.hostname !== 'calendar.google.com') throw new Error();
      const cid = url.searchParams.get('cid');
      id = url.searchParams.get('src') ||
        (cid ? (cid.includes('@') ? cid : Buffer.from(cid, 'base64url').toString()) :
          decodeURIComponent(url.pathname.match(/^\/calendar\/ical\/([^/]+)\/public\/basic.ics$/)?.[1] || ''));
    } catch { id = ''; }
  }
  if (id.length > 320 || !/^[^@\s/?&:]+@[-\w.]+$/.test(id)) throw new Error('Укажи ID Google Календаря или публичную ссылку с src или cid.');
  if (token) return {id, token};
  if (!input.key.trim() && previous?.token && previous.id === id) return previous;
  if (!key) return {id};
  if (!/^[\w-]{10,200}$/.test(key)) throw new Error('Введи API-ключ Google Calendar.');
  return {id, key};
}

export function calendarReader(fetcher) {
  let cached;
  return (config, now) => {
    if (!config) return null;
    const day = now.toDateString();
    if (cached?.id === config.id && cached.key === config.key && cached.token === config.token && cached.day === day && now < cached.until) return cached.result;
    const backup = cached?.id === config.id && cached.key === config.key && cached.token === config.token
      && cached.last?.at > now.getTime()-86400000 ? cached.last : null;
    const entry = {...config, day, until: now.getTime() + 300000};
    entry.result = load(config, now, fetcher).then(result => {
      entry.last = {at:now.getTime(),events:result.events};
      return result;
    }).catch(error => {
      entry.until = now.getTime() + 60000;
      if (backup && (!error.status || error.status>=500)) {
        entry.last = backup;
        return {events:backup.events,stale:true};
      }
      return {error: error.status === 404 && !config.key ? (config.token ? 'Секретная ссылка iCal недействительна. Замени её в настройках.' : 'Публичная лента недоступна. Проверь ID или вставь секретную ссылку iCal в настройках.')
        : error.status === 404 ? 'Календарь не найден. Проверь ID и публичный доступ.'
        : [400,401,403].includes(error.status) ? 'Проверь API-ключ, доступ к календарю и включение Google Calendar API.'
        : 'Не удалось загрузить календарь. Повторим через минуту.'};
    });
    cached = entry;
    return entry.result;
  };
}

async function load({id,key,token}, now, fetcher) {
  if (!key) {
    const visibility = token ? 'private-' + token : 'public';
    const url = new URL('https://calendar.google.com/calendar/ical/' + encodeURIComponent(id) + '/' + visibility + '/basic.ics');
    const response = await fetcher(url, {redirect:'error',signal:AbortSignal.timeout(12000)});
    if (!response.ok) throw Object.assign(new Error(), {status:response.status});
    const text = await response.text();
    if (!text.includes('BEGIN:VCALENDAR')) throw new Error();
    const calendar = await ical.async.parseICS(text);
    const range = {
      from:new Date(now.getFullYear(),now.getMonth(),-7),
      to:new Date(now.getFullYear(),now.getMonth()+1,9), expandOngoing:true
    };
    const events = [];
    for (const entry of Object.values(calendar)) {
      if (entry.type !== 'VEVENT' || entry.status === 'CANCELLED' || !entry.start) continue;
      for (const item of ical.expandRecurringEvent(entry,range)) {
        if (item.event.status === 'CANCELLED') continue;
        const format = date => item.isFullDay
          ? [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')
          : date.toISOString();
        events.push({title:item.summary?.val || item.summary || 'Без названия',
          start:format(item.start),end:format(item.end),allDay:item.isFullDay});
      }
    }
    events.sort((a,b) => a.start.localeCompare(b.start));
    return {events};
  }
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(id) + '/events');
  // Include weeks crossing a month boundary and clients in other time zones.
  url.search = new URLSearchParams({
    timeMin: new Date(now.getFullYear(),now.getMonth(),-7).toISOString(),
    timeMax: new Date(now.getFullYear(),now.getMonth()+1,9).toISOString(),
    singleEvents:'true', orderBy:'startTime', maxResults:'2500',
    fields:'nextPageToken,items(status,summary,start,end)'
  });
  const events = [];
  const signal = AbortSignal.timeout(12000);
  for (let page = 0; page < 5; page++) {
    const response = await fetcher(url, {headers:{'X-Goog-Api-Key':key}, redirect:'error', signal});
    if (!response.ok) throw Object.assign(new Error(), {status:response.status});
    const data = await response.json();
    for (const event of data.items ?? []) {
      if (event.status === 'cancelled') continue;
      const start = event.start?.date || event.start?.dateTime;
      const end = event.end?.date || event.end?.dateTime;
      if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) continue;
      events.push({title:event.summary || 'Без названия',start,end,allDay:Boolean(event.start.date)});
    }
    if (!data.nextPageToken) return {events};
    url.searchParams.set('pageToken',data.nextPageToken);
  }
  throw new Error();
}
