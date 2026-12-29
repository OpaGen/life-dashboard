import {$, date, message, node, number, setText} from './ui.mjs';
import {counterLabels} from './counters.mjs';
import {splitCountdown} from './countdown.mjs';
import {counterPanelKeys, panelLabels} from './panels.mjs';

export const sections = panelLabels;

const yearRules = new Intl.PluralRules('ru-RU');
const clock = new Intl.DateTimeFormat('ru-RU', {dateStyle: 'short', timeStyle: 'short'});
const monthLong = new Intl.DateTimeFormat('ru-RU', {month: 'long', year: 'numeric', timeZone: 'UTC'});
const monthShort = new Intl.DateTimeFormat('ru-RU', {month: 'short', timeZone: 'UTC'});

export function dateTime(value) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? clock.format(timestamp) : '';
}

function years(value) {
  return {one: 'год', few: 'года', many: 'лет', other: 'года'}[yearRules.select(value)];
}

function renderCountdown(life, now = Date.now()) {
  const parts = splitCountdown(life?.countdownUntil, now);
  $('#life-countdown').hidden = !parts;
  if (!parts) return;
  for (const key of ['days', 'hours', 'minutes', 'seconds']) {
    setText($(`#life-${key}`), key === 'days' ? number.format(parts[key]) : String(parts[key]).padStart(2, '0'));
  }
  const roundedYears = Math.round(parts.totalSeconds / (365.2425 * 86400));
  setText($('#life-years'), `≈ ${number.format(roundedYears)}`);
  setText($('#life-year-unit'), years(roundedYears));
}

function renderLife(life) {
  $('#life-data').hidden = !life;
  $('#life-empty').hidden = Boolean(life);
  $('#life-age').hidden = !life;
  if (!life) return;

  const {age, weeksLived, horizonWeeks, remainingYears, dataYear, sourceUrl, countryName} = life;
  const roundedYears = Number.isFinite(remainingYears) ? Math.round(remainingYears) : null;
  const weeks = number.format(weeksLived);
  setText($('#life-age'), `${number.format(age)} ${years(age)} · ${weeks} нед.`);
  setText($('#life-years'), roundedYears === null ? '—' : `≈ ${number.format(roundedYears)}`);
  setText($('#life-year-unit'), roundedYears === null ? '' : years(roundedYears));
  renderCountdown(life);

  const grid = $('#weeks');
  const columns = 104;
  const total = Math.max(horizonWeeks, weeksLived);
  grid.width = columns * 6;
  grid.height = Math.ceil(total / columns) * 9;
  grid.setAttribute('aria-label', `Календарь жизни. Прожито недель: ${weeks}. Статистический горизонт в неделях: ${number.format(horizonWeeks)}.`);
  const context = grid.getContext('2d');
  if (context) {
    const palette = getComputedStyle(document.documentElement);
    const livedColor = palette.getPropertyValue('--weeks-lived').trim() || '#95c7a5';
    const futureColor = palette.getPropertyValue('--weeks-future').trim() || '#476354';
    for (let week = 0; week < total; week += 1) {
      context.fillStyle = week < weeksLived ? livedColor : futureColor;
      context.fillRect((week % columns) * 6, Math.floor(week / columns) * 9, 4, 6);
    }
  }

  const sourceInfo = [countryName, dataYear].filter(Boolean).join(' · ');
  setText($('#life-source-info'), sourceInfo ? `${sourceInfo} · ` : '');
  const link = $('#life-source-link');
  if (typeof sourceUrl === 'string' && sourceUrl.startsWith('https://')) {
    if (link.href !== sourceUrl) link.href = sourceUrl;
  } else {
    link.removeAttribute('href');
  }
}

function renderChannels(channels) {
  $('#channels-empty').hidden = channels.length > 0;
  $('#refresh').hidden = channels.length === 0;
  const articles = channels.map(channel => {
    const article = node('article', 'channel');
    const details = node('div', 'channel-details');
    const platform = channel.platform === 'youtube' ? 'YouTube' : 'Telegram';
    const source = node('p', 'label', platform);
    if (channel.providerUrl && ['SocialCounts', 't.me', 'SCTools', 'TGDirectory'].includes(channel.provider)) {
      const link = node('a', '', channel.provider);
      link.href = channel.providerUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      source.append(' · ', link);
    }
    details.append(node('p', 'channel-name', channel.name || channel.source), source);
    if (channel.status) details.append(node('p', 'label channel-status', channel.status + (channel.updatedAt ? ' Данные от ' + dateTime(channel.updatedAt) : '')));

    const counts = node('dl', 'counts');
    const values = [[channel.subscribers, 'подписчиков', channel.subscribersDelta]];
    if (channel.platform === 'youtube') values.push([channel.views, 'просмотров', channel.viewsDelta]);
    for (const [value, label, delta] of values) {
      const count = node('div');
      const description = node('dt', 'label', label);
      const amount = node('dd', '', value == null ? '—' : number.format(value));
      if (value == null) amount.setAttribute('aria-label', 'Данные недоступны');
      if (delta) {
        const badge = node('span', 'change ' + (delta > 0 ? 'gain' : 'loss'),
          (delta > 0 ? '+' : '−') + number.format(Math.abs(delta)));
        badge.title = 'Изменение с ' + dateTime(channel.comparedAt);
        amount.append(badge);
      }
      count.append(description, amount);
      counts.append(count);
    }
    if (channel.updatedAt) counts.title = `Снимок: ${dateTime(channel.updatedAt)}`;
    article.append(details, counts);
    return article;
  });
  $('#channel-list').replaceChildren(...articles);
}

function renderIncome(income) {
  const container = $('#income-groups');
  const existing = [...container.querySelectorAll('details')];
  const openGroups = new Set(existing.filter(element => element.open).map(element => element.dataset.currency));
  const focusedCurrency = existing.find(element => element.contains(document.activeElement))?.dataset.currency;
  const {months = [], fileName} = income ?? {};
  message($('#income-file'), fileName || '');
  $('#income-empty').hidden = months.length > 0;

  const grouped = new Map();
  for (const entry of months) {
    if (!grouped.has(entry.currency)) grouped.set(entry.currency, []);
    grouped.get(entry.currency).push(entry);
  }

  const groups = [];
  let focusAfterRender;
  for (const [currency, entries] of grouped) {
    entries.sort((a, b) => a.month.localeCompare(b.month));
    const amount = new Intl.NumberFormat('ru-RU', {style: 'currency', currency, maximumFractionDigits: 2});
    const formattedMonths = entries.map(({month, total}) => {
      const at = new Date(`${month}-01T00:00:00Z`);
      return {total, amount: amount.format(total), label: monthLong.format(at), short: monthShort.format(at)};
    });

    const group = node('section', 'income-currency');
    group.setAttribute('aria-label', `Валюта ${currency}`);
    const latest = formattedMonths.at(-1);
    const heading = node('div', 'income-total');
    heading.append(node('p', 'money', latest.amount), node('p', 'label', latest.label));
    group.append(heading);

    const recent = formattedMonths.slice(-6);
    const maxAmount = Math.max(1, ...recent.map(({total}) => Math.abs(total)));
    const bars = node('div', recent.some(({total}) => total < 0) ? 'bars with-negative' : 'bars');
    bars.setAttribute('aria-hidden', 'true');
    for (const entry of recent) {
      const bar = node('div', 'bar');
      bar.title = `${entry.label} · ${entry.amount}`;
      const track = node('div', 'bar-track');
      const fill = node('i', entry.total < 0 ? 'bar-fill negative' : 'bar-fill');
      fill.style.setProperty('--amount', `${100 * Math.abs(entry.total) / maxAmount}%`);
      track.append(fill);
      bar.append(track, node('span', 'label', entry.short));
      bars.append(bar);
    }
    group.append(bars);

    const details = node('details', 'income-months');
    const summary = node('summary', 'text-button', `Помесячно · ${currency}`);
    details.dataset.currency = currency;
    details.open = openGroups.has(currency);
    if (currency === focusedCurrency) focusAfterRender = summary;
    details.append(summary);
    const list = node('dl');
    for (const entry of [...formattedMonths].reverse()) {
      const row = node('div');
      row.append(node('dt', 'label', entry.label), node('dd', '', entry.amount));
      list.append(row);
    }
    details.append(list);
    groups.push(group);
  }
  container.replaceChildren(...groups);
  focusAfterRender?.focus({preventScroll: true});
}

function renderMetrics(metrics) {
  $('#metrics-empty').hidden = metrics.length > 0;
  $('#metric-list').replaceChildren(...metrics.map(({name, value, unit, goal}) => {
    const article = node('article');
    const formatted = [number.format(value), unit].filter(Boolean).join(' ');
    article.append(node('p', 'label', name), node('strong', '', formatted));
    if (goal != null) {
      const formattedGoal = [number.format(goal), unit].filter(Boolean).join(' ');
      article.append(node('p', 'note', `Цель ${formattedGoal}`));
    }
    return article;
  }));
}

export function mountDashboard(readOnly, onCounter) {
  const rendered = new Map();
  const counterCards = new Map();
  let currentLife = null;

  for (const [key, [title, description]] of Object.entries(counterLabels)) {
    const article = node('section', 'panel counter-panel');
    article.id = key;
    article.setAttribute('aria-labelledby', `${key}-title`);
    const heading = node('div', 'panel-heading');
    const titleElement = node('h2', '', title);
    titleElement.id = `${key}-title`;
    const year = node('p', 'label year');
    heading.append(titleElement, year);
    const body = node('div', 'counter-body');
    const amount = node('strong', 'counter-amount');
    amount.id = `${key}-value`;
    if (!readOnly) {
      amount.setAttribute('aria-live', 'polite');
      amount.setAttribute('aria-atomic', 'true');
    }
    const measure = node('p', 'counter-measure');
    measure.append(amount, node('span', 'label', description));
    body.append(measure);
    article.append(heading, body);

    let decrease;
    let controls;
    {
      controls = node('div', 'counter-actions');
      controls.hidden = readOnly;
      for (const [symbol, delta, label] of [['−', -1, 'Уменьшить'], ['+', 1, 'Увеличить']]) {
        const button = node('button', `button counter-button ${delta > 0 ? 'primary' : ''}`, symbol);
        button.type = 'button';
        button.setAttribute('aria-label', `${label} счётчик «${title}»`);
        button.setAttribute('aria-describedby', amount.id);
        if (delta < 0) decrease = button;
        button.addEventListener('click', () => onCounter(key, delta));
        controls.append(button);
      }
      body.append(controls);
    }
    counterCards.set(key, {amount, decrease, controls, year});
    $('#counter-list').append(article);
  }

  function renderIfChanged(key, value, render) {
    const signature = JSON.stringify(value);
    if (signature === rendered.get(key)) return;
    rendered.set(key, signature);
    render(value);
  }

  function renderCounters(snapshot) {
    if (!snapshot) return;
    const {counters, counterYear} = snapshot;
    for (const [key, {amount, decrease, year}] of counterCards) {
      setText(year, String(counterYear ?? ''));
      const value = counters[key];
      setText(amount, value == null ? '—' : number.format(value));
      if (decrease) decrease.setAttribute('aria-disabled', String(!value));
    }
  }

  function renderDashboard(data) {
    const visibility = data.visibility;
    currentLife = visibility.life ? data.life : null;
    for (const key of Object.keys(sections)) $(`#${key}`).hidden = !visibility[key];
    $('#counters').hidden = !counterPanelKeys.some(key => visibility[key]);
    $('#board').hidden = !visibility.life && !visibility.channels && !visibility.income;
    $('#stack').hidden = !visibility.channels && !visibility.income;
    $('#board').classList.toggle('single-column', !visibility.life || $('#stack').hidden);
    $('#all-hidden').hidden = Object.keys(sections).some(key => visibility[key]);

    if (visibility.life) renderIfChanged('life', data.life, renderLife);
    if (visibility.channels) renderIfChanged('channels', data.channels, renderChannels);
    if (visibility.income) renderIfChanged('income', data.income, renderIncome);
    if (visibility.metrics) renderIfChanged('metrics', data.metrics, renderMetrics);

    const footer = [];
    if (visibility.channels && data.channels.length) {
      if (data.lastRefreshAt) footer.push(`Проверка каналов ${dateTime(data.lastRefreshAt)}`);
      if (data.nextRefreshAt) footer.push(`Следующее обновление ${dateTime(data.nextRefreshAt)}`);
      if (!footer.length) footer.push(`Обновление каналов каждые ${number.format(data.intervalMinutes)} мин`);
    }
    const stamp = value => new Date(value).toLocaleTimeString('ru-RU');
    message($('#channel-check'), visibility.channels && data.channels.length && data.lastRefreshAt
      ? 'Проверка в ' + stamp(data.lastRefreshAt) + (data.nextRefreshAt ? ' · Следующая в ' + stamp(data.nextRefreshAt) : '') : '');
    message($('#refresh-label'), footer.join(' · '));
    setText($('#today'), date.format(new Date()));
  }

  function setEditable(editable) {
    for (const {amount, controls} of counterCards.values()) {
      controls.hidden = !editable;
      if (editable) {
        amount.setAttribute('aria-live', 'polite');
        amount.setAttribute('aria-atomic', 'true');
      }
    }
  }
  return {renderCounters, renderDashboard, setEditable, tickCountdown() {renderCountdown(currentLife);}, refreshTheme() {rendered.delete('life');}};
}
