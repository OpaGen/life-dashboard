import { normalizeChannel, channelKey } from './channels.mjs';
import { sections } from './state.mjs';
import {counterPanelKeys} from '../public/panels.mjs';
import {rotationIntervals} from '../public/title-options.mjs';

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeTitle(value) {
  if (typeof value !== 'string') throw new Error('Введи заголовок дашборда.');
  const title = value.trim().replace(/\s+/gu, ' ');
  if (!title || title.length > 120) throw new Error('Заголовок должен содержать от 1 до 120 символов.');
  return title;
}

export function normalizeRotationInterval(value) {
  if (!rotationIntervals.includes(value)) throw new Error('Выбери интервал смены фраз из списка.');
  return value;
}

export function normalizeTitlePhrases(value) {
  if (!Array.isArray(value) || value.length > 50) throw new Error('Можно сохранить до 50 фраз.');
  return value.map(normalizeTitle);
}

function text(value, limit, message) {
  if (typeof value !== 'string' || value.trim().length > limit) throw new Error(message);
  return value.trim();
}

function readProfile(input, now, countries) {
  if (!isRecord(input)) throw new Error('Проверь данные профиля.');
  const { birthDate, sex, country } = input;
  if (typeof birthDate !== 'string') throw new Error('Введи дату рождения.');
  if (birthDate) {
    const date = new Date(`${birthDate}T00:00:00.000Z`);
    const today = [String(now.getFullYear()).padStart(4, '0'),
      String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(birthDate) || !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== birthDate || birthDate > today) {
      throw new Error('Проверь дату рождения. Она должна быть сегодняшней или более ранней.');
    }
  }
  if (!['male', 'female', 'both'].includes(sex)) throw new Error('Выбери пол для демографической таблицы.');
  if (country !== '' && !countries.some(({ code }) => code === country)) throw new Error('Выбери страну из списка.');
  return { birthDate, sex, country };
}

export function readVisibility(value, localDefault = true) {
  if (!isRecord(value)) throw new Error('Проверь настройки видимости блоков.');
  const result = Object.fromEntries(sections.map(name => [name, Object.hasOwn(value, name) ? value[name] : name === 'clock' ? true : ['photos','calendar','weather','sun','news','videos','pet','memories'].includes(name) ? localDefault : counterPanelKeys.includes(name) ? value.counters : undefined]));
  if (sections.some(name => typeof result[name] !== 'boolean')) {
    throw new Error('Проверь настройки видимости блоков.');
  }
  return result;
}

function readChannels(value) {
  if (!Array.isArray(value) || value.length > 100) throw new Error('Можно добавить до 100 каналов.');
  const keys = new Set();
  return value.map((channel) => {
    if (!isRecord(channel) || !['youtube', 'telegram'].includes(channel.platform)) throw new Error('Выбери платформу канала.');
    const { platform } = channel;
    const source = normalizeChannel(platform, text(channel.source, 320, 'Проверь адрес канала.'));
    const name = text(channel.name ?? '', 120, 'Название канала должно быть короче 121 символа.');
    const key = channelKey({ platform, source });
    if (keys.has(key)) throw new Error(`Канал ${source} уже добавлен.`);
    keys.add(key);
    return { platform, source, name };
  });
}

function readMetrics(value) {
  if (!Array.isArray(value) || value.length > 50) throw new Error('Можно добавить до 50 своих показателей.');
  return value.map((metric) => {
    if (!isRecord(metric)) throw new Error('Проверь свой показатель.');
    const name = text(metric.name, 100, 'Проверь название показателя.');
    const unit = text(metric.unit ?? '', 40, 'Проверь единицу измерения.');
    const { value: reading, goal = null } = metric;
    if (!name || !Number.isFinite(reading) || (goal !== null && !Number.isFinite(goal))) {
      throw new Error('Укажи название и числовое значение показателя. Цель можно оставить пустой.');
    }
    return { name, unit, value: reading, goal };
  });
}

function readCredentials(value) {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error('Проверь ключи API.');
  const result = {};
  if (Object.hasOwn(value, 'youtube')) {
    result.youtube = text(value.youtube, 160, 'Проверь ключ YouTube.');
    if (!/^[\w-]*$/.test(result.youtube)) throw new Error('Проверь формат ключа YouTube.');
  }
  if (Object.hasOwn(value, 'telegram')) {
    result.telegram = text(value.telegram, 160, 'Проверь токен Telegram-бота.');
    if (result.telegram && !/^\d+:[\w-]+$/.test(result.telegram)) throw new Error('Проверь формат токена Telegram-бота.');
  }
  return result;
}

export function normalizeSettings(input, now, countries) {
  if (!isRecord(input)) throw new Error('Проверь настройки.');
  const { intervalMinutes } = input;
  if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440) {
    throw new Error('Интервал обновления должен быть от 1 до 1440 минут.');
  }
  return {
    intervalMinutes,
    profile: readProfile(input.profile, now, countries),
    channels: readChannels(input.channels),
    metrics: readMetrics(input.metrics),
    visibility: readVisibility(input.visibility),
    screenVisibility: readVisibility(input.screenVisibility, false),
    credentials: readCredentials(input.credentials),
  };
}
