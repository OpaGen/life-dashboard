import {mountFeeds,mountPet} from './feeds.mjs';
import {mountPhotos,tickClock} from './widgets.mjs';
import {mountAgenda} from './agenda.mjs';
import {$, api, date, message, setText} from './ui.mjs';
import {createCounters} from './counters.mjs';
import {mountDashboard} from './dashboard.mjs';
import {mountSettings} from './settings.mjs';
import {mountLayout} from './layout.mjs';
import {mountDisplay} from './display.mjs';
import {applyTitle, tickTitle} from './title.mjs';
import {counterPanelKeys} from './panels.mjs';

const readOnly = /^\/screen\/?$/.test(location.pathname);
const pageError = $('#page-error');
const pageMessage = $('#page-message');
const dashboard = $('#dashboard');
const agenda = mountAgenda();
const photos = mountPhotos(readOnly);
const memories = mountPhotos(readOnly,true);
const feeds = mountFeeds(readOnly);
mountPet();
let data = null;
let lastRead = 0;
let manualRefresh = false;
let canEditCounters = !readOnly;

if (readOnly) document.body.classList.add('screen-mode');
setText($('#today'), date.format(new Date()));

const view = mountDashboard(readOnly, (counter, delta) => {
  message(pageError);
  counters.change(counter, delta);
});
const counters = createCounters(
  (counter, delta) => api('/api/counters', {method: 'POST', body: {counter, delta}}),
  view.renderCounters,
  error => message(pageError, `Не удалось сохранить счётчик. ${error.message}`),
);

const settings = readOnly ? null : mountSettings({
  onSaved: () => void loadDashboard(),
  onIncomeChange: () => void loadDashboard(),
  getIncome: () => data?.income,
});

function accept(next, counterRevision) {
  applyTitle(next.title, next.titleRotation, next.titlePhrases);
  view.renderDashboard(next);
  photos(next.photos);
  memories(next.memories);
  tickClock();
  if (!canEditCounters) view.renderCounters(next);
  else if (counterPanelKeys.some(key => next.visibility[key])) counters.accept({counters: next.counters, counterYear: next.counterYear}, counterRevision);
  data = next;
  settings?.updateIncome(next.income);
  dashboard.hidden = false;
  message(pageMessage);
}

async function loadDashboard() {
  const currentRead = ++lastRead;
  const counterRevision = counters.revision;
  const token = readOnly ? location.hash.slice(1) : '';
  if (readOnly && !/^[A-Za-z0-9_-]+$/u.test(token)) {
    dashboard.hidden = true;
    message(pageMessage, 'Откройте полную ссылку для режима экрана из настроек дашборда.');
    return;
  }
  try {
    const next = await api(readOnly ? '/api/screen' : '/api/dashboard', {token});
    if (currentRead !== lastRead) return;
    accept(next, counterRevision);
    feeds(next.visibility,token);
    if (next.visibility.calendar) {
      try {
        const result = await api(readOnly ? "/api/screen/calendar" : "/api/calendar", {token});
        if (currentRead === lastRead) agenda(result.calendar);
      } catch {
        if (currentRead === lastRead) agenda({error:"Календарь временно недоступен."});
      }
    }
  } catch (error) {
    if (currentRead !== lastRead) return;
    if (readOnly && (error.status === 401 || error.status === 403)) {
      dashboard.hidden = true;
      data = null;
      message(pageMessage, 'Ссылка для режима экрана недействительна. Откройте актуальную ссылку из настроек.');
    } else {
      message(pageMessage, data ? `Данные не обновились. ${error.message}` : `Дашборд не загрузился. ${error.message}`);
    }
  }
}

if (readOnly) {
  // Only the local owner can return to editing; the LAN settings API denies access.
  api('/api/settings').then(() => {
    $('#screen-settings-link').hidden = false;
    canEditCounters = true;
    view.setEditable(true);
    layout.setEditable(true);
    if (data) counters.accept(data, counters.revision);
  }).catch(() => {});
}
{
  const fullscreen = $('#fullscreen');
  fullscreen.hidden = !document.fullscreenEnabled;
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
      message(pageError);
    } catch {
      message(pageError, 'Браузер не смог переключить полноэкранный режим.');
    }
  });
  document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement);
    const label = active ? 'Выйти из полноэкранного режима' : 'На весь экран';
    fullscreen.classList.toggle('is-fullscreen', active);
    fullscreen.setAttribute('aria-label', label);
    fullscreen.setAttribute('aria-pressed', String(active));
    fullscreen.title = label;
  });
}
if (readOnly) {
  window.addEventListener('hashchange', () => {
    data = null;
    dashboard.hidden = true;
    message(pageMessage, 'Загрузка дашборда…');
    void loadDashboard();
  });
} else {
  $('#owner-controls').hidden = false;
  for (const button of document.querySelectorAll('[data-open-settings]')) {
    button.addEventListener('click', () => void settings.open(button.dataset.openSettings));
  }
  const settingsUrl = new URL(location.href);
  const settingsTab = settingsUrl.searchParams.get('settings');
  if (['dashboard', 'appearance'].includes(settingsTab)) {
    settingsUrl.searchParams.delete('settings');
    history.replaceState(history.state, '', settingsUrl);
    void settings.open(settingsTab);
  }
  const refresh = $('#refresh');
  refresh.addEventListener('click', async () => {
    if (manualRefresh) return;
    manualRefresh = true;
    refresh.setAttribute('aria-disabled', 'true');
    setText(refresh, 'Обновление…');
    message(pageError);
    const currentRead = ++lastRead;
    const counterRevision = counters.revision;
    try {
      const next = await api('/api/refresh', {method: 'POST', body: {}});
      if (currentRead === lastRead) accept(next, counterRevision);
    } catch (error) {
      message(pageError, `Не удалось обновить каналы. ${error.message}`);
    } finally {
      manualRefresh = false;
      refresh.removeAttribute('aria-disabled');
      setText(refresh, 'Обновить');
    }
  });
}

mountDisplay();
const layout = mountLayout({editable:!readOnly, onClose:async panel => {
  message(pageError);
  try {
    await api('/api/panel-visibility', {method:'PUT',body:{panel,visible:false,scope:readOnly ? 'screenVisibility' : 'visibility'}});
    await loadDashboard();
  } catch (error) {message(pageError, `Не удалось скрыть блок. ${error.message}`);}
}});
document.addEventListener('dashboard-theme-change', () => {
  view.refreshTheme();
  if (data) view.renderDashboard(data);
});
void loadDashboard();
window.setInterval(() => { if (!document.hidden) {view.tickCountdown(); tickTitle(); tickClock();} }, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) {view.tickCountdown(); tickTitle(); tickClock();} });
window.setInterval(() => { if (!manualRefresh) void loadDashboard(); }, 15_000);
