import {mountFolders} from './widgets.mjs';
import {$, api, message, node} from './ui.mjs';
import {sections} from './dashboard.mjs';
import {mountIncomeSettings} from './income-settings.mjs';
import {applyTitle, mountTitle} from './title.mjs';

const credentialControls = [
  ['youtube', 'removeYoutube', 'Ключ сохранён'],
  ['telegram', 'removeTelegram', 'Токен сохранён'],
];

function option(label, value) {
  const element = node('option', '', label);
  element.value = value;
  return element;
}

function editable(label, key, value, {type = 'text', placeholder = '', required = false} = {}) {
  const field = node('input');
  field.type = type;
  field.placeholder = placeholder;
  field.dataset.field = key;
  field.value = value ?? '';
  field.required = required;
  if (type === 'number') field.step = 'any';
  const wrapper = node('label', '', label);
  wrapper.append(field);
  return wrapper;
}

function addRemoveButton(row, kind) {
  const button = node('button', 'button icon-button remove-row', '×');
  button.type = 'button';
  button.setAttribute('aria-label', `Удалить ${kind === 'channel' ? 'канал' : 'показатель'}`);
  button.addEventListener('click', () => {
    const nextField = $('[data-field]', row.nextElementSibling ?? row.previousElementSibling ?? row);
    row.remove();
    (nextField?.isConnected ? nextField : $(`#add-${kind}`)).focus();
  });
  row.append(button);
}

function channelRow({platform = 'youtube', source, name} = {}) {
  const row = node('div', 'settings-row channel-row');
  const platformLabel = node('label', '', 'Платформа');
  const platformSelect = node('select');
  platformSelect.dataset.field = 'platform';
  platformSelect.append(option('YouTube', 'youtube'), option('Telegram', 'telegram'));
  platformSelect.value = platform;
  platformLabel.append(platformSelect);
  row.append(
    platformLabel,
    editable('Источник', 'source', source, {placeholder: '@канал, ссылка или ID', required: true}),
    editable('Название (необязательно)', 'name', name),
  );
  addRemoveButton(row, 'channel');
  return row;
}

function metricRow({name, value, unit, goal} = {}) {
  const row = node('div', 'settings-row metric-row');
  row.append(
    editable('Название', 'name', name, {required: true}),
    editable('Значение', 'value', value, {type: 'number', required: true}),
    editable('Ед. измерения', 'unit', unit),
    editable('Цель', 'goal', goal, {type: 'number'}),
  );
  addRemoveButton(row, 'metric');
  return row;
}

function collectedRows(container) {
  return [...container.children].map(row => Object.fromEntries([...row.querySelectorAll('[data-field]')].map(field => {
    const value = field.type === 'number' ? (field.value === '' ? null : field.valueAsNumber) : field.value.trim();
    return [field.dataset.field, value];
  })));
}

export function screenLinks(settings) {
  return settings.screenUrls.flatMap(raw => {
    try {
      const url = new URL(raw);
      if (['http:', 'https:'].includes(url.protocol) && url.pathname === '/screen' && url.hash) return [url];
    } catch {
      return [];
    }
    return [];
  });
}

export function mountSettings({onSettings = () => {}, onSaved, onIncomeChange, getIncome}) {
  const dialog = $('#settings');
  const form = $('#settings-form');
  const channelFields = $('#channel-fields');
  const metricFields = $('#metric-fields');
  const visibility = $('#visibility-fields');
  const close = $('#close-settings');
  const cancel = $('#cancel-settings');
  const save = $('#save-settings');
  const body = $('.dialog-body', dialog);
  const tabs = [...dialog.querySelectorAll('[role="tab"]')];
  const field = name => form.elements.namedItem(name);
  const errorElement = $('#settings-error');
  const statusElement = $('#settings-message');
  let session = 0;
  let saving = false;

  function notify(value) {
    message(errorElement);
    message(statusElement, value);
  }

  function report(value) {
    message(statusElement);
    message(errorElement, value);
  }

  const hideFolders = mountFolders(field('photoFolder'),report);
  const income = mountIncomeSettings({notify, report, onChange: onIncomeChange});
  const title = mountTitle(applyTitle);

  function chooseTab(key, focus = false) {
    save.hidden = key === 'appearance';
    for (const tab of tabs) {
      const selected = tab.id === `tab-${key}`;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      $(`#${tab.getAttribute('aria-controls')}`).hidden = !selected;
      if (selected && focus) tab.focus();
    }
    body.scrollTop = 0;
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => chooseTab(tab.id.slice(4)));
    tab.addEventListener('keydown', event => {
      const next = {
        ArrowRight: (index + 1) % tabs.length,
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      chooseTab(tabs[next].id.slice(4), true);
    });
  });

  function fillVisibility(settings) {
    const elements = [node('span'), node('span', 'label', 'У меня'), node('span', 'label', 'На экране')];
    for (const [key, label] of Object.entries(sections)) {
      elements.push(node('span', '', label));
      for (const [scope, context] of [['visibility', 'Мой дашборд'], ['screenVisibility', 'Режим экрана']]) {
        const input = node('input');
        input.type = 'checkbox';
        input.name = `${scope}-${key}`;
        input.checked = Boolean(settings[scope][key]);
        input.setAttribute('aria-label', `${context}. ${label}`);
        elements.push(input);
      }
    }
    visibility.replaceChildren(...elements);
  }

  function fillScreenLinks(settings) {
    const links = screenLinks(settings);
    const lanNote = settings.lanEnabled
      ? 'Откройте сетевую ссылку на устройстве в домашней сети.'
      : 'Ссылка доступна на этом компьютере.';
    message($('#lan-note'), links.length ? lanNote : 'Ссылок для режима экрана пока нет.');
    $('#screen-urls').replaceChildren(...links.map((url, index) => {
      const line = node('div', 'screen-url');
      const label = index === 0 ? 'Этот компьютер' : url.host;
      const link = node('a', '', label);
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';

      const button = node('button', 'button', 'Копировать ссылку');
      button.type = 'button';
      button.setAttribute('aria-label', `Копировать ссылку. ${label}`);
      const fallback = node('input');
      fallback.type = 'text';
      fallback.value = url.href;
      fallback.readOnly = true;
      fallback.hidden = true;
      fallback.setAttribute('aria-label', `Ссылка для копирования. ${label}`);
      button.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(url.href);
          notify('Ссылка скопирована.');
        } catch {
          fallback.hidden = false;
          fallback.focus();
          fallback.select();
          notify('Скопируйте выделенную ссылку.');
        }
      });
      line.append(link, button, fallback);
      return line;
    }));
  }

  function fill(settings) {
    hideFolders();
    field('city').value=settings.feeds.city;
    field('rss').value=settings.feeds.rss;
    field('photoFolder').value = settings.photos?.folder || '';
    field('photoSeconds').value = settings.photos?.seconds ?? 30;
    field('calendarId').value = settings.calendar?.id || '';
    field('calendarIcs').value = '';
    field('calendarIcs').placeholder = settings.calendar?.hasIcs ? 'Ссылка сохранена' : 'https://calendar.google.com/calendar/ical/…';
    field('calendarKey').value = '';
    field('calendarKey').placeholder = settings.calendar?.hasKey ? 'Ключ сохранён' : 'Для подключения через API';
    title.fill(settings.title, settings.titleRotation, settings.titlePhrases);
    const {profile, countries, channels, metrics, intervalMinutes, credentials} = settings;
    const today = new Date();
    field('birthDate').max = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
    field('birthDate').value = profile.birthDate || '';
    field('sex').value = profile.sex || 'both';
    field('country').replaceChildren(option('Выберите страну', ''), ...countries.map(({code, name}) => option(name, code)));
    field('country').value = profile.country || '';
    if (field('country').selectedIndex < 0) field('country').selectedIndex = 0;
    field('intervalMinutes').value = intervalMinutes ?? 60;
    channelFields.replaceChildren(...channels.map(channelRow));
    metricFields.replaceChildren(...metrics.map(metricRow));

    for (const [name, removal, placeholder] of credentialControls) {
      const secret = field(name);
      secret.value = '';
      secret.placeholder = credentials[name] ? placeholder : '';
      secret.disabled = false;
      field(removal).checked = false;
      $(`#remove-${name}-label`).hidden = !credentials[name];
    }

    fillVisibility(settings);
    fillScreenLinks(settings);
    income.renderCurrent(getIncome());
  }

  function readVisibility(scope) {
    return Object.fromEntries(Object.keys(sections).map(key => [key, field(`${scope}-${key}`).checked]));
  }

  function readSettings() {
    const settings = {
      profile: {
        birthDate: field('birthDate').value,
        country: field('country').value,
        sex: field('sex').value,
      },
      feeds:{city:field('city').value,rss:field('rss').value},
      photos: {folder:field('photoFolder').value,seconds:field('photoSeconds').valueAsNumber},
      calendar: {id:field('calendarId').value, key:field('calendarKey').value, ics:field('calendarIcs').value},
      channels: collectedRows(channelFields),
      metrics: collectedRows(metricFields),
      intervalMinutes: field('intervalMinutes').valueAsNumber,
      visibility: readVisibility('visibility'),
      screenVisibility: readVisibility('screenVisibility'),
    };
    const credentials = {};
    for (const [name, removal] of credentialControls) {
      if (field(removal).checked) credentials[name] = '';
      else if (field(name).value.trim()) credentials[name] = field(name).value.trim();
    }
    if (Object.keys(credentials).length) settings.credentials = credentials;
    return settings;
  }

  function validate() {
    for (const input of dialog.querySelectorAll('[data-field][required][type="text"]')) {
      input.setCustomValidity(input.value.trim() ? '' : 'Заполните это поле.');
    }
    const invalid = $(':invalid', form);
    if (!invalid) return true;
    chooseTab(invalid.closest('.tab-panel').id.replace('settings-', ''));
    invalid.reportValidity();
    return false;
  }

  function setSaving(value) {
    saving = value;
    for (const control of [close, cancel, save]) control.disabled = value;
    body.inert = value;
  }

  async function open(key) {
    if (dialog.open) return;
    const request = ++session;
    income.reset();
    notify('Загрузка настроек…');
    body.inert = true;
    save.disabled = true;
    dialog.showModal();
    chooseTab(key, true);
    try {
      const settings = await api('/api/settings');
      if (!dialog.open || request !== session) return;
      fill(settings);
      onSettings(settings);
      body.inert = false;
      save.disabled = false;
      notify('');
    } catch (error) {
      if (dialog.open && request === session) report(error.message);
    }
  }

  function closeDialog() {
    if (!saving && !income.busy && !title.busy) dialog.close();
  }

  close.addEventListener('click', closeDialog);
  cancel.addEventListener('click', closeDialog);
  dialog.addEventListener('cancel', event => {
    if (saving || income.busy || title.busy) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    for (const [name] of credentialControls) field(name).value = '';
    income.reset();
  });

  for (const [key, removal] of credentialControls) {
    field(removal).addEventListener('change', () => {
      field(key).disabled = field(removal).checked;
    });
  }
  for (const [id, container, build] of [
    ['add-channel', channelFields, channelRow], ['add-metric', metricFields, metricRow],
  ]) {
    $(`#${id}`).addEventListener('click', () => {
      const row = build();
      container.append(row);
      $('input', row).focus();
    });
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled || income.busy) return;
    if (!validate()) return;
    notify('Сохранение…');
    const body = readSettings();
    setSaving(true);
    try {
      const settings = await api('/api/settings', {method: 'PUT', body});
      onSettings(settings);
      onSaved();
      dialog.close();
    } catch (error) {
      report(error.message);
    } finally {
      setSaving(false);
    }
  });

  return {
    open,
    updateIncome(value) { if (dialog.open) income.renderCurrent(value); },
  };
}
