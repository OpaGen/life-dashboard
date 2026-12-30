import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import {makeFeeds,defaults,normalizeFeeds} from './feeds.mjs';
import {memoryReader,browsePhotos,photoReader,photoSettings} from './photos.mjs';
import { calendarReader, calendarSettings } from './calendar.mjs';
import { channelKey, collectChannels } from './channels.mjs';
import { importIncome, previewIncome } from './income.mjs';
import { estimateLife, lifeCountries } from './life.mjs';
import { isRecord, normalizeSettings, normalizeTitle, normalizeRotationInterval, normalizeTitlePhrases, readVisibility } from './settings.mjs';
import {counterPanelKeys, panelKeys} from '../public/panels.mjs';
import {motivationalTitles} from '../public/title-options.mjs';
import { emptyCounters, openState } from './state.mjs';

const minute = 60_000;
const youtubeRetention = 30 * 24 * 60 * minute;
const loopbacks = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const ownerHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const publicDir = new URL('../public/', import.meta.url);
const inputLimit = 128 * 1024;
const importLimit = 14 * 1024 * 1024;
const media = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function response(status, body) {
  return { status, body };
}

function isOwner(peer, host) {
  return loopbacks.has(peer) && ownerHost.test(host ?? '');
}

function sameOrigin(headers) {
  if (headers['sec-fetch-site'] === 'cross-site') return false;
  return headers.origin === undefined || headers.origin === `http://${headers.host}`;
}

function canReadScreen(header, token) {
  if (typeof header !== 'string' || !/^Bearer [a-f0-9]{64}$/.test(header)) return false;
  return timingSafeEqual(Buffer.from(header.slice(7)), Buffer.from(token));
}

function cachedStatsExpired(key, value, date) {
  return key.startsWith('youtube:') && value.updatedAt && date - Date.parse(value.updatedAt) >= youtubeRetention;
}

function counterValues(state, year) {
  return { ...emptyCounters, ...state.counters[year] };
}

function channelInterval(state) {
  return Math.min(state.intervalMinutes, state.networkRetryMinutes ?? Infinity) * minute;
}

function dashboard(state, date, screen = false) {
  const visibility = readVisibility(screen ? state.screenVisibility : state.visibility, !screen);
  const counterYear = date.getFullYear();
  const channels = visibility.channels ? state.channels.map((channel) => {
    const snapshot = state.snapshots[channelKey(channel)];
    return {
      platform: channel.platform,
      source: screen ? '' : channel.source,
      name: channel.name || snapshot?.name || (screen && channel.source.startsWith('-') ? 'Канал Telegram' : channel.source),
      subscribers: snapshot?.subscribers ?? null,
      subscribersDelta: snapshot?.subscribersDelta ?? null,
      viewsDelta: snapshot?.viewsDelta ?? null,
      comparedAt: snapshot?.comparedAt ?? null,
      views: snapshot?.views ?? null,
      updatedAt: snapshot?.updatedAt ?? null,
      status: snapshot?.status ?? null,
      provider: snapshot?.provider ?? null,
      providerUrl: snapshot?.providerUrl ?? null,
    };
  }) : [];
  const lastRefreshAt = visibility.channels ? state.lastRefreshAt : null;
  const nextRefreshAt = visibility.channels && state.channels.length
    ? new Date(lastRefreshAt ? Date.parse(lastRefreshAt) + channelInterval(state) : date.getTime()).toISOString()
    : null;
  const income = !screen || visibility.income ? state.income : null;
  return {
    title: state.title ?? 'Дашборд жизни',
    titleRotation: state.titleRotation ?? {intervalSeconds:0,startedAt:null},
    titlePhrases: state.titlePhrases ?? motivationalTitles,
    life: visibility.life ? estimateLife(state.profile, date) : null,
    channels,
    income: income && screen ? { ...income, fileName: '' } : income,
    memories: visibility.memories && state.photos?.folder ? {seconds:state.photos.seconds,revision:state.photos.revision} : null,
    photos: visibility.photos && state.photos?.folder ? {seconds:state.photos.seconds,revision:state.photos.revision} : null,
    metrics: visibility.metrics ? state.metrics : [],
    counters: Object.fromEntries(counterPanelKeys.filter(key => visibility[key]).map(key => [key, counterValues(state, counterYear)[key]])),
    counterYear, lastRefreshAt, nextRefreshAt, intervalMinutes: state.intervalMinutes, visibility,
  };
}

function allowedLanAddress(ip) {
  return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip?.replace(/^::ffff:/, '') ?? '');
}

function screenUrls(state, port, lan) {
  const addresses = ['127.0.0.1'];
  if (lan) {
    for (const bindings of Object.values(networkInterfaces())) {
      for (const entry of bindings ?? []) {
        if (entry.family === 'IPv4' && !entry.internal && allowedLanAddress(entry.address)) addresses.push(entry.address);
      }
    }
  }
  return [...new Set(addresses)].map((address) => `http://${address}:${port}/screen#${state.screenToken}`);
}

async function bodyFrom(request, limit) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Для этого действия нужны данные в формате JSON.');
  }
  const body = request.getBody ? await request.getBody(limit) : request.body;
  if (!isRecord(body)) throw new HttpError(400, 'Проверь данные запроса.');
  return body;
}

async function jsonFromStream(request, limit) {
  if (Number(request.headers['content-length']) > limit) throw new HttpError(413, 'Файл или запрос слишком большой.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Файл или запрос слишком большой.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Не удалось прочитать JSON.');
  }
}

function fileFor(path, owner, canSeeDisplay) {
  if (path === '/') return owner ? 'index.html' : null;
  if (path === '/screen' || path === '/screen/') return canSeeDisplay ? 'index.html' : null;
  if (!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.[a-z0-9]+$/i.test(path)) return null;
  const ext = path.split('.').at(-1);
  return Object.hasOwn(media, ext) && ext !== 'html' ? path.slice(1) : null;
}

function pathFrom(url) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || url.includes('\\')) {
    throw new HttpError(400, 'Проверь адрес запроса.');
  }
  return url.split('?')[0];
}

export function createDashboard({ dataPath, lan = false, port = 8787, now = () => new Date(), fetcher = fetch }) {
  const readFeeds=makeFeeds(fetcher,(channelId,ref)=>store.update(state=>{
    state.videoRefs ??= {};
    for (const [id,item] of Object.entries(state.videoRefs)) {
      if (Date.now()-item.time>=86400000) delete state.videoRefs[id];
    }
    state.videoRefs[channelId]=ref;
  }));
  const readMemory=memoryReader();
  const readPhoto = photoReader();
  const readCalendar = calendarReader(fetcher);
  const store = openState(dataPath);
  const countries = lifeCountries();
  let timer;
  let activeRefresh;
  let closing;
  let started = false;
  let actualPort = port;
  let refreshRetryAt = 0;

  function currentState(date) {
    const state = store.read();
    if (!Object.entries(state.snapshots).some(([key, stats]) => cachedStatsExpired(key, stats, date))) return state;
    return store.update((stored) => {
      for (const [key, stats] of Object.entries(stored.snapshots)) {
        if (!cachedStatsExpired(key, stats, date)) continue;
        stored.snapshots[key] = { status: 'Данные устарели. Требуется обновление.' };
      }
    });
  }

  function settingsView(state) {
    return {
      title: state.title ?? 'Дашборд жизни',
      titleRotation: state.titleRotation ?? {intervalSeconds:0,startedAt:null},
      titlePhrases: state.titlePhrases ?? motivationalTitles,
      feeds:state.feeds ?? defaults,
      photos: {folder:state.photos?.folder ?? '',seconds:state.photos?.seconds ?? 30},
      calendar: {id:state.calendar?.id ?? '', hasKey:Boolean(state.calendar?.key), ...(state.calendar?.token ? {hasIcs:true} : {})},
      profile: state.profile, countries, channels: state.channels, metrics: state.metrics,
      intervalMinutes: state.intervalMinutes, visibility: readVisibility(state.visibility), screenVisibility: readVisibility(state.screenVisibility, false),
      credentials: { youtube: Boolean(state.credentials.youtube), telegram: Boolean(state.credentials.telegram) },
      screenUrls: screenUrls(state, actualPort, lan), lanEnabled: lan,
    };
  }

  function schedule() {
    clearTimeout(timer);
    if (!started || closing) return;
    const date = now();
    const state = currentState(date);
    const lastRefresh = state.lastRefreshAt ? Date.parse(state.lastRefreshAt) : null;
    const refreshAt = state.channels.length && !activeRefresh
      ? Math.max(refreshRetryAt, lastRefresh === null ? date.getTime() : lastRefresh + channelInterval(state))
      : Infinity;
    const retirements = Object.entries(state.snapshots)
      .filter(([key, stats]) => key.startsWith('youtube:') && stats.updatedAt)
      .map(([, stats]) => Date.parse(stats.updatedAt) + youtubeRetention);
    const due = Math.min(refreshAt, ...retirements);
    if (!Number.isFinite(due)) return;
    timer = setTimeout(() => {
      if (refreshAt <= now().getTime()) {
        refresh().catch(() => console.error('Не удалось сохранить результат обновления каналов.'));
      } else {
        schedule();
      }
    }, Math.min(Math.max(0, due - date.getTime()), 2_147_483_647));
    timer.unref();
  }

  // Timers may resume late after the host wakes up.
  function dashboardSnapshot(state,date,screen=false) {
    if (started && !closing && !activeRefresh && state.channels.length &&
        date.getTime()>=refreshRetryAt && state.lastRefreshAt &&
        date.getTime()>=Date.parse(state.lastRefreshAt)+channelInterval(state)) schedule();
    return response(200,dashboard(state,date,screen));
  }

  async function refresh() {
    if (activeRefresh) return activeRefresh;
    clearTimeout(timer);
    const previous = currentState(now());
    if (!previous.channels.length) return;
    activeRefresh = (async () => {
      const results = await collectChannels(previous.channels, previous.credentials, fetcher);
      const stamp = now().toISOString();
      store.update((next) => {
        if (next.channelRevision !== previous.channelRevision) return;
        next.lastRefreshAt = stamp;
        // Retry a disconnected host early without repeatedly polling healthy channels.
        if (results.every(result => result.networkFailure)) {
          next.networkRetryMinutes = Math.min(5, (next.networkRetryMinutes ?? 0.5) * 2);
        } else {
          delete next.networkRetryMinutes;
        }
        for (const { key, stats, error } of results) {
          const previousStats = next.snapshots[key];
          const delta = field => stats[field] == null || previousStats?.[field] == null
            ? null : stats[field] - previousStats[field];
          next.snapshots[key] = stats
            ? {
              ...stats, status: null, updatedAt: stamp, comparedAt: previousStats?.updatedAt ?? null,
              subscribersDelta: delta('subscribers'), viewsDelta: delta('views'),
            }
            : { ...next.snapshots[key], status: error };
        }
      });
    })();
    try {
      schedule();
      await activeRefresh;
      refreshRetryAt = 0;
    } catch (error) {
      refreshRetryAt = now().getTime() + minute;
      throw error;
    } finally {
      activeRefresh = null;
      schedule();
    }
  }

  async function handle(request) {
    try {
      const { method, headers, peer } = request;
      const path = pathFrom(request.url);
      const owner = isOwner(peer, headers.host);
      if (!sameOrigin(headers)) return response(403, { error: 'Запрос с другого сайта отклонён.' });
      const extra = path.match(/^\/api(\/screen)?\/(weather|videos|news|memories)$/);
      if (extra && method==='GET') {
        const screen=Boolean(extra[1]);
        if (!owner && (!screen || !lan || !allowedLanAddress(peer))) return response(403,{error:'Нет доступа.'});
        const date=now();
        const state=currentState(date);
        if (screen && !canReadScreen(headers.authorization,state.screenToken)) return response(401,{error:'Нет доступа.'});
        const visible=readVisibility(screen ? state.screenVisibility : state.visibility,!screen);
        if (extra[2]==='memories') return await readMemory(visible.memories ? state.photos : null,date);
        return response(200,{data:await readFeeds(state,visible,extra[2])});
      }
      if (['/api/screen','/api/screen/calendar','/api/screen/photo'].includes(path) && method === 'GET') {
        if (!owner && (!lan || !allowedLanAddress(peer))) return response(403, { error: 'Доступ к экрану ограничен.' });
        const date = now();
        const state = currentState(date);
        if (!canReadScreen(headers.authorization, state.screenToken)) {
          return response(401, { error: 'Открой полную ссылку на экран из настроек.' });
        }
        if (path === '/api/screen/photo') return readPhoto(state.screenVisibility.photos ? state.photos : null);
        if (path === '/api/screen/calendar') {
          return response(200, {calendar:state.screenVisibility.calendar ? await readCalendar(state.calendar,date) : null});
        }
        return dashboardSnapshot(state,date,true);
      }
      if (!owner) return response(403, { error: 'Открой эту страницу на компьютере, где запущен дашборд.' });

      const date = now();
      if (method === 'GET' && path === '/api/photo') {
        const state = currentState(date);
        return readPhoto(state.visibility.photos === false ? null : state.photos);
      }
      if (method === 'POST' && path === '/api/photo-folders') {
        const input = await bodyFrom(request,inputLimit);
        try { return response(200,await browsePhotos(input.folder)); }
        catch { return response(400,{error:'Не удалось открыть папку. Проверь путь и права доступа.'}); }
      }
      if (method === 'GET' && path === '/api/calendar') {
        const state = currentState(date);
        return response(200, {calendar:state.visibility.calendar === false ? null : await readCalendar(state.calendar,date)});
      }
      if (method === 'GET' && path === '/api/dashboard') return dashboardSnapshot(currentState(date),date);
      if (method === 'GET' && path === '/api/settings') return response(200, settingsView(currentState(date)));
      if (method === 'PUT' && path === '/api/title') {
        const input = await bodyFrom(request, inputLimit);
        let title;
        let interval;
        let phrases;
        try {
          title = normalizeTitle(input.title);
          if (Object.hasOwn(input, 'rotationIntervalSeconds')) interval = normalizeRotationInterval(input.rotationIntervalSeconds);
          if (Object.hasOwn(input, 'phrases')) phrases = normalizeTitlePhrases(input.phrases);
        }
        catch (error) { return response(400, {error:error.message}); }
        const state = store.update(saved => {
          const previous = saved.titleRotation ?? {intervalSeconds:0,startedAt:null};
          const previousPhrases = saved.titlePhrases ?? motivationalTitles;
          const nextPhrases = phrases ?? previousPhrases;
          const changedPhrases = JSON.stringify(nextPhrases) !== JSON.stringify(previousPhrases);
          const seconds = nextPhrases.length ? interval ?? previous.intervalSeconds : 0;
          saved.title = title;
          saved.titlePhrases = nextPhrases;
          saved.titleRotation = {intervalSeconds:seconds, startedAt:seconds === 0 ? null
            : !changedPhrases && seconds === previous.intervalSeconds && Number.isFinite(Date.parse(previous.startedAt)) ? previous.startedAt : date.toISOString()};
        });
        return response(200, {title, titleRotation:state.titleRotation, titlePhrases:state.titlePhrases});
      }
      if (method === 'PUT' && path === '/api/panel-visibility') {
        const {panel, visible, scope = 'visibility'} = await bodyFrom(request, inputLimit);
        if (!panelKeys.includes(panel) || typeof visible !== 'boolean' || !['visibility','screenVisibility'].includes(scope)) {
          return response(400, {error:'Проверь блок и настройку видимости.'});
        }
        store.update(saved => {saved[scope] = {...readVisibility(saved[scope], scope === 'visibility'), [panel]:visible};});
        return response(200, {panel, visible, scope});
      }
      if (method === 'PUT' && path === '/api/settings') {
        const input = await bodyFrom(request, inputLimit);
        let settings;
        try {
          settings = normalizeSettings(input, date, countries);
          if (input.feeds !== undefined) settings.feeds=normalizeFeeds(input.feeds);
          if (input.photos !== undefined) settings.photos = await photoSettings(input.photos,currentState(date).photos);
          if (input.calendar !== undefined) settings.calendar = calendarSettings(input.calendar, currentState(date).calendar);
        } catch (error) {
          return response(400, { error: error.message });
        }
        const state = store.update((saved) => {
          const credentials = { ...saved.credentials, ...settings.credentials };
          const changed = JSON.stringify(saved.channels) !== JSON.stringify(settings.channels) ||
            JSON.stringify(saved.credentials) !== JSON.stringify(credentials);
          const activeKeys = new Set(settings.channels.map(channelKey));
          const snapshots = Object.fromEntries(Object.entries(saved.snapshots).filter(([key]) => activeKeys.has(key)));
          Object.assign(saved, settings, { credentials, snapshots });
          if (changed) {
            saved.channelRevision++;
            saved.lastRefreshAt = null;
            delete saved.networkRetryMinutes;
          }
        });
        schedule();
        return response(200, settingsView(state));
      }
      if (method === 'POST' && path === '/api/counters') {
        const { counter, delta } = await bodyFrom(request, inputLimit);
        if (typeof counter !== 'string' || !Object.hasOwn(emptyCounters, counter) || ![1, -1].includes(delta)) {
          return response(400, { error: 'Выбери счётчик и изменение на единицу.' });
        }
        const counterYear = now().getFullYear();
        const saved = store.update((state) => {
          const counters = counterValues(state, counterYear);
          counters[counter] = Math.max(0, counters[counter] + delta);
          state.counters[counterYear] = counters;
        });
        return response(200, { counterYear, counters: counterValues(saved, counterYear) });
      }
      if (method === 'POST' && path === '/api/refresh') {
        await bodyFrom(request, inputLimit);
        await refresh();
        const stamp = now();
        return response(200, dashboard(currentState(stamp), stamp));
      }
      if (method === 'POST' && ['/api/income/preview', '/api/income/import'].includes(path)) {
        const input = await bodyFrom(request, importLimit);
        let income;
        try {
          if (path === '/api/income/preview') return response(200, await previewIncome(input));
          income = await importIncome(input);
        } catch (error) {
          return response(400, { error: error.message });
        }
        store.update((state) => { state.income = income; });
        return response(200, income);
      }
      if (method === 'DELETE' && path === '/api/income') {
        store.update((state) => { state.income = null; });
        return response(200, null);
      }
      return response(404, { error: 'Такого действия нет.' });
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message });
      console.error('Ошибка при обработке запроса дашборда.');
      return response(500, { error: 'Ошибка сервера. Попробуй снова.' });
    }
  }

  function writeJson(res, { status, body }) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (status === 413) res.setHeader('Connection', 'close');
    res.end(JSON.stringify(body));
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob: https://i.ytimg.com; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
    try {
      const path = pathFrom(req.url);
      const peer = req.socket.remoteAddress;
      const owner = isOwner(peer, req.headers.host);
      if (path.startsWith('/api/')) {
        const result = await handle({ method: req.method, url: req.url, headers: req.headers, peer, getBody: (limit) => jsonFromStream(req, limit) });
        if (Buffer.isBuffer(result.body)) {
          if (result.year) res.setHeader('X-Memory-Year',String(result.year));
          res.setHeader('Content-Type',result.type);
          res.setHeader('Cross-Origin-Resource-Policy','same-origin');
          return res.end(result.body);
        }
        return writeJson(res, result);
      }
      const canSeeDisplay = owner || (lan && allowedLanAddress(peer));
      const file = canSeeDisplay ? fileFor(path, owner, canSeeDisplay) : null;
      if (!file || !['GET', 'HEAD'].includes(req.method)) {
        return writeJson(res, response(path === '/' && !owner ? 403 : 404, { error: 'Страница недоступна.' }));
      }
      const content = await readFile(fileURLToPath(new URL(file, publicDir)));
      res.setHeader('Content-Type', media[file.split('.').at(-1)]);
      res.setHeader('Content-Length', content.length);
      return res.end(req.method === 'HEAD' ? undefined : content);
    } catch (error) {
      if (error instanceof HttpError) return writeJson(res, response(error.status, { error: error.message }));
      return writeJson(res, response(404, { error: 'Страница недоступна.' }));
    }
  });
  // Incoming uploads are finite. Channel refresh may involve several paced batches.
  server.requestTimeout = 60_000;

  async function listen() {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    actualPort = server.address().port;
    started = true;
    schedule();
    return actualPort;
  }

  function close() {
    if (!closing) {
      closing = (async () => {
        clearTimeout(timer);
        started = false;
        if (server.listening) await new Promise((resolve) => server.close(resolve));
        if (activeRefresh) await activeRefresh.catch(() => {});
        store.close();
      })();
    }
    return closing;
  }

  return { handle, listen, close };
}
