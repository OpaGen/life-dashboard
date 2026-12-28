import {counterLabels} from './counters.mjs';

export const counterPanelKeys = Object.keys(counterLabels);
export const panelKeys = ['life', 'channels', 'income', ...counterPanelKeys, 'metrics', 'calendar', 'photos', 'clock', 'weather','sun','news','videos','pet','memories'];
export const panelLabels = {
  life:'Жизнь в неделях', channels:'Каналы', income:'Доход',
  ...Object.fromEntries(Object.entries(counterLabels).map(([key, [label]]) => [key, label])),
  metrics:'Мои показатели', calendar:'Google Календарь', photos:'Фотографии', clock:'Часы',
  weather:'Погода', sun:'Световой день', news:'Новости', videos:'Последние видео', pet:'Питомец', memories:'В этот день',
};
