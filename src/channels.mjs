const youtubeId = /^UC[A-Za-z0-9_-]{22}$/;
const youtubeHandle = /^@[\p{L}\p{N}\p{M}_.·–-]{1,100}$/u;
const telegramName = /^@[a-z][a-z0-9_]{3,31}$/i;
const telegramId = /^-100\d{5,19}$/;
const youtubeHosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com'];
const telegramHosts = ['t.me', 'www.t.me', 'telegram.me', 'www.telegram.me'];

function identifier(platform, input) {
  if (!input.includes('/')) return input;
  const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return '';
  const sections = url.pathname.replace(/^\/|\/$/g, '').split('/').map(decodeURIComponent);
  if (platform === 'youtube' && youtubeHosts.includes(url.hostname)) {
    if (sections[0] === 'channel') return sections[1] || '';
    return sections[0] || '';
  }
  if (platform === 'telegram' && telegramHosts.includes(url.hostname)) {
    const name = sections[0] === 's' ? sections[1] : sections[0];
    return name ? `@${name.replace(/^@/, '')}` : '';
  }
  return '';
}

export function normalizeChannel(platform, value) {
  const input = value.trim();
  try {
    const source = identifier(platform, input);
    if (platform === 'youtube') {
      if (youtubeId.test(source)) return source;
      if (youtubeHandle.test(source)) return source.toLowerCase();
    }
    if (platform === 'telegram' && (telegramName.test(source) || telegramId.test(source))) {
      return source.toLowerCase();
    }
  } catch {
    // Report malformed links and identifiers with the same platform-specific guidance.
  }
  throw new Error(platform === 'youtube'
    ? 'Для YouTube укажи @имя, ссылку на канал с @именем или идентификатор UC…'
    : 'Для Telegram укажи @имя, ссылку t.me или числовой ID канала, начинающийся с −100.');
}

export function channelKey({ platform, source }) {
  return `${platform}:${source}`;
}

async function getResponse(fetcher, url, options = {}, notFound) {
  let response;
  try {
    response = await fetcher(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(8000) });
  } catch {
    throw Object.assign(new Error('Сервис недоступен или не ответил вовремя.'), {networkFailure:true});
  }
  if (!response.ok) {
    if (response.status === 404 && notFound) throw new Error(notFound);
    if (response.status === 429) throw new Error('Сервис ограничил частоту запросов.');
    if (response.status >= 500) throw new Error('Сервис временно недоступен.');
    if (response.status === 403 && new URL(url).hostname === 'www.googleapis.com') {
      const reply = await response.json().catch(() => null);
      const reasons = reply?.error?.errors;
      if (Array.isArray(reasons) && reasons.some((entry) => ['quotaExceeded', 'dailyLimitExceeded'].includes(entry?.reason))) {
        throw new Error('Исчерпан лимит запросов YouTube Data API.');
      }
    }
    throw new Error(`Сервис отклонил запрос (HTTP ${response.status}). Проверь адрес канала и способ подключения.`);
  }
  return response;
}

async function getJson(fetcher, url, options = {}, notFound) {
  const response = await getResponse(fetcher, url, options, notFound);
  try {
    return await response.json();
  } catch {
    throw new Error('Сервис вернул ответ в неожиданном формате.');
  }
}

function count(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function youtubeStats(item) {
  const hidden = item.statistics?.hiddenSubscriberCount === true;
  const subscribers = hidden ? null : count(item.statistics?.subscriberCount);
  const views = count(item.statistics?.viewCount);
  if (views === null || (!hidden && subscribers === null)) throw new Error('Источник вернул неполную статистику YouTube.');
  return {
    name: typeof item.snippet?.title === 'string' ? item.snippet.title : '',
    subscribers, views,
  };
}

async function getPublicYoutube({ source }, fetcher) {
  const base = 'https://api.socialcounts.org/youtube-live-subscriber-count/';
  let id = source;
  let name = '';
  if (source.startsWith('@')) {
    const reply = await getJson(fetcher, new URL(base + 'search/' + encodeURIComponent(source.slice(1))));
    if (!Array.isArray(reply?.items)) throw new Error('SocialCounts не вернул результаты поиска.');
    const item = reply.items.find(entry => typeof entry?.handle === 'string' && entry.handle.toLowerCase() === source);
    if (!item || !youtubeId.test(item.id)) throw new Error('В SocialCounts нет точного совпадения. Попробуй ID канала UC…');
    id = item.id;
    if (typeof item.title === 'string') name = item.title;
  }
  const reply = await getJson(fetcher, new URL(base + id));
  return {
    ...youtubeStats({ statistics: reply?.counters?.api }), name, provider: 'SocialCounts',
    providerUrl: 'https://socialcounts.org/youtube-live-subscriber-count/' + id,
  };
}

async function getPublicTelegram({ source }, fetcher) {
  if (!telegramName.test(source)) throw new Error('Без токена укажи публичное @имя Telegram-канала.');
  const url = `https://t.me/${source.slice(1)}`;
  const response = await getResponse(fetcher, url, { headers: { 'accept-language': 'en' } },
    'Публичная страница Telegram-канала не найдена.');
  const html = await response.text();
  // Read only Telegram's channel counter from the public landing page.
  const markup = /<(?:div|span)\b[^>]*\sclass=(["'])([^"']*)\1[^>]*>([^<]{1,128})</gi;
  const counter = [...html.matchAll(markup)].find((match) => match[2].split(/\s+/).includes('tgme_page_extra'));
  const label = counter?.[3].replace(/&(?:nbsp|#160|#x0*a0|#8239);/gi, ' ').replace(/\s+/g, ' ').trim();
  const number = /^(\d+|\d{1,3}(?:[ ,]\d{3})+) subscribers?$/i.exec(label ?? '')?.[1];
  const subscribers = count(number?.replace(/[ ,]/g, ''));
  if (subscribers === null) throw new Error('На публичной странице Telegram нет числа подписчиков канала.');
  return { name: '', subscribers, views: null, provider: 't.me', providerUrl: url };
}

async function getYoutube(channel, key, fetcher) {
  if (!key) return getPublicYoutube(channel, fetcher);
  const url = new URL('https://www.googleapis.com/youtube/v3/channels');
  url.searchParams.set('key', key);
  url.searchParams.set('part', 'snippet,statistics');
  url.searchParams.set(channel.source.startsWith('@') ? 'forHandle' : 'id', channel.source);
  const reply = await getJson(fetcher, url);
  const item = reply?.items?.[0];
  if (!item) throw new Error('Канал YouTube не найден. Проверь его адрес.');
  return {...youtubeStats(item),channelId:item.id};
}

async function getTelegram(channel, key, fetcher) {
  if (!key) return getPublicTelegram(channel, fetcher);
  const options = {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: channel.source }),
  };
  const url = `https://api.telegram.org/bot${key}`;
  const [members, chat] = await Promise.all([
    getJson(fetcher, `${url}/getChatMemberCount`, options),
    channel.name ? null : getJson(fetcher, `${url}/getChat`, options).catch(() => null),
  ]);
  const subscribers = count(members?.result);
  if (!members?.ok || subscribers === null) throw new Error('Telegram не вернул число подписчиков. Проверь доступ бота.');
  return { name: typeof chat?.result?.title === 'string' ? chat.result.title : '', subscribers, views: null };
}

export async function collectChannels(channels, credentials, fetcher) {
  const results = [];
  for (let start = 0; start < channels.length; start += 6) {
    const batch = channels.slice(start, start + 6);
    results.push(...await Promise.all(batch.map(async (channel) => {
      const implementation = channel.platform === 'youtube' ? getYoutube : getTelegram;
      try {
        const stats = await implementation(channel, credentials[channel.platform], fetcher);
        return { key: channelKey(channel), stats };
      } catch (error) {
        return { key: channelKey(channel), error: error.message, networkFailure: Boolean(error.networkFailure) };
      }
    })));
  }
  return results;
}
