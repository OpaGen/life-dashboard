export const defaultTitle = 'Дашборд жизни';
export const motivationalTitles = [
  'Каждый день — возможность стать сильнее',
  'Маленькие шаги складываются в большую жизнь',
  'Сегодня есть время для важного',
  'Создавай жизнь, к которой хочется возвращаться',
  'Твой следующий шаг начинается сейчас',
  'Делай место для того, что тебя вдохновляет',
  'Береги время для людей и любимых дел',
  'Двигайся в своём ритме, но двигайся',
  'Пусть сегодняшний день станет твоим выбором',
  'Замечай прогресс и продолжай свой путь',
];

export const rotationIntervals = [0, 10, 30, 60, 300, 900, 3600];

export function titleAt(value, rotation, now = Date.now(), phrases = motivationalTitles) {
  const fallback = typeof value === 'string' && value.trim() ? value : defaultTitle;
  const interval = rotation?.intervalSeconds;
  const start = typeof rotation?.startedAt === 'string' ? Date.parse(rotation.startedAt) : NaN;
  if (!rotationIntervals.includes(interval) || interval === 0 || !Number.isFinite(start) || !Number.isFinite(now) || !Array.isArray(phrases) || phrases.length === 0) return fallback;
  const step = Math.floor(Math.max(0, now - start) / (interval * 1000));
  return phrases[step % phrases.length];
}
