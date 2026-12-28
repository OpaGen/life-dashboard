import {$, api, message, node, setText} from './ui.mjs';

import {defaultTitle, motivationalTitles, rotationIntervals, titleAt} from './title-options.mjs';
export {defaultTitle, motivationalTitles, titleAt} from './title-options.mjs';

let currentTitle = defaultTitle;
let currentRotation = null;
let currentPhrases = motivationalTitles;

let observer;
function fitTitle(heading) {
  const width = heading.clientWidth;
  if (!width) return;
  heading.style.fontSize = '';
  const maximum = parseFloat(getComputedStyle(heading).fontSize);
  if (heading.scrollWidth <= width) return;
  let low = 0, high = maximum;
  for (let i=0; i<10; i++) {
    const size = (low + high) / 2;
    heading.style.fontSize = size + 'px';
    if (heading.scrollWidth > width) high = size;
    else low = size;
  }
  heading.style.fontSize = low + 'px';
}

export function tickTitle() {
  const title = titleAt(currentTitle, currentRotation, Date.now(), currentPhrases);
  const heading = $('#dashboard-title');
  if (!observer) {
    observer = new ResizeObserver(() => fitTitle(heading));
    observer.observe(heading.parentElement);
    document.fonts.ready.then(() => fitTitle(heading));
  }
  const changed = heading.textContent !== title;
  if (changed && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    heading.animate?.([{opacity: 0, transform: 'translateY(5px)'}, {opacity: 1, transform: 'none'}], 320);
  }
  setText(heading, title);
  if (changed) fitTitle(heading);
  if (document.title !== title) document.title = title;
}

export function applyTitle(value, rotation, phrases) {
  currentTitle = value;
  currentRotation = rotation ?? null;
  currentPhrases = Array.isArray(phrases) ? phrases : motivationalTitles;
  tickTitle();
}

export function mountTitle(onSaved) {
  const form = $('#title-form');
  const input = $('#dashboard-title-input');
  const presets = $('#title-preset');
  const save = $('#save-title');
  const interval = $('#title-rotation-interval');
  const status = $('#title-status');
  const error = $('#title-error');
  let busy = false;
  const rows = $('#phrase-list');
  const editor = $('#phrase-editor');
  const details = $('#phrase-details');
  const add = $('#add-phrase');
  let values = [];
  const readPhrases = () => [...rows.querySelectorAll('input')].map(field => field.value);
  interval.replaceChildren(...rotationIntervals.map(seconds => {
    const label = seconds === 0 ? 'Не менять автоматически' : seconds < 60 ? `Каждые ${seconds} секунд` : seconds === 60 ? 'Каждую минуту' : `Каждые ${seconds / 60} минут`;
    const option = node('option', '', label);
    option.value = String(seconds);
    return option;
  }));
  function syncPreset() { presets.value = values.includes(input.value) ? input.value : ''; }
  function clearMessages() { message(status); message(error); }
  function refreshEditor() {
    [...rows.children].forEach((row, index) => {
      row.querySelector('span').textContent = String(index + 1);
      row.querySelector('input').setAttribute('aria-label', `Фраза ${index + 1}`);
      row.querySelector('button').setAttribute('aria-label', `Удалить фразу ${index + 1}`);
    });
    add.disabled = rows.children.length >= 50;
    const phrases = readPhrases().map(value => value.trim().replace(/\s+/gu, ' ')).filter(Boolean);
    values = [...new Set(['', defaultTitle, ...phrases])];
    presets.replaceChildren(...values.map((title, index) => {
      const option = node('option', '', index === 0 ? 'Свой текст' : title);
      option.value = title;
      return option;
    }));
    syncPreset();
  }
  function addRow(value = '') {
    const row = node('div', 'phrase-row');
    const field = node('input');
    field.type = 'text';
    field.value = value;
    field.maxLength = 120;
    field.required = true;
    field.placeholder = 'Твоя мотивирующая фраза';
    field.addEventListener('input', () => {refreshEditor(); clearMessages();});
    const remove = node('button', 'button icon-button', '×');
    remove.type = 'button';
    remove.addEventListener('click', () => {
      const index = [...rows.children].indexOf(row);
      row.remove();
      refreshEditor();
      clearMessages();
      const fields = [...rows.querySelectorAll('input')];
      (fields[Math.min(index, fields.length - 1)] ?? add).focus();
    });
    row.append(node('span', 'phrase-number'), field, remove);
    rows.append(row);
    return field;
  }
  function fillPhrases(phrases) {
    rows.replaceChildren();
    for (const phrase of phrases) addRow(phrase);
    refreshEditor();
  }
  add.addEventListener('click', () => {
    if (rows.children.length >= 50) return;
    const field = addRow();
    refreshEditor();
    clearMessages();
    field.focus();
  });
  $('#reset-phrases').addEventListener('click', () => {fillPhrases(motivationalTitles); clearMessages();});
  form.addEventListener('invalid', event => {if (editor.contains(event.target)) details.open = true;}, true);
  fillPhrases(motivationalTitles);
  presets.addEventListener('change', () => {
    if (presets.value) input.value = presets.value;
    clearMessages();
  });
  interval.addEventListener('change', clearMessages);
  input.addEventListener('input', () => {syncPreset(); clearMessages();});
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !form.reportValidity()) return;
    const title = input.value.trim().replace(/\s+/gu, ' ');
    if (!title) {message(error,'Введи заголовок или выбери готовую фразу.'); return;}
    busy = true;
    editor.disabled = true;
    for (const control of [input, presets, interval, save]) control.disabled = true;
    message(error);
    message(status, 'Сохранение заголовка…');
    try {
      const result = await api('/api/title', {method:'PUT',body:{title,rotationIntervalSeconds:Number(interval.value),phrases:readPhrases()}});
      input.value = result.title;
      interval.value = String(result.titleRotation.intervalSeconds);
      fillPhrases(result.titlePhrases);
      onSaved(result.title, result.titleRotation, result.titlePhrases);
      message(status, result.titlePhrases.length ? 'Заголовок и фразы сохранены.' : 'Список пуст. Автосмена выключена, отображается свой заголовок.');
    } catch (reason) {
      message(status);
      message(error, reason.message);
    } finally {
      busy = false;
      editor.disabled = false;
      for (const control of [input, presets, interval, save]) control.disabled = false;
    }
  });
  return {
    get busy() {return busy;},
    fill(title, rotation, phrases) {input.value = title ?? defaultTitle; interval.value = String(rotation?.intervalSeconds ?? 0); fillPhrases(Array.isArray(phrases) ? phrases : motivationalTitles); clearMessages();},
  };
}
