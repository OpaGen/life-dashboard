import {$,node} from './ui.mjs';

const periods = ['Сегодня','Завтра','Неделя','Месяц'];
const stamp = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',weekday:'short'});
const time = new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'});

function localDate(value) {
  return new Date(value.length === 10 ? value + 'T00:00:00' : value);
}

export function agendaDays(events, period, now = new Date()) {
  const day = new Date(now.getFullYear(),now.getMonth(),now.getDate());
  const shift = n => day.setDate(day.getDate()+n);
  if (period === 1) shift(1);
  if (period === 2) shift(-((day.getDay()+6)%7));
  if (period === 3) day.setDate(1);
  const length = [1,1,7,new Date(day.getFullYear(),day.getMonth()+1,0).getDate()][period];
  const entries = events.map(e => ({...e,from:localDate(e.start),to:localDate(e.end)}));
  const days = [];
  for (let i=0; i<length; i++) {
    const start = new Date(day);
    shift(1);
    const rows = entries.filter(e => e.from < day && (e.to > start || +e.from === +start))
      .map(e => ({
        title:e.title,
        when:e.allDay || (e.from <= start && e.to >= day) ? 'Весь день'
          : (e.from < start ? '00:00' : time.format(e.from)) + '–' + (e.to >= day ? '24:00' : time.format(e.to))
      }));
    if (rows.length) days.push({start,rows});
  }
  return days;
}

export function mountAgenda() {
  const list = $('#agenda-list');
  const connect = $('#agenda-connect');
  let period = 0;
  let data;
  let signature;
  const buttons = periods.map((label,index) => {
    const button = node('button','',label);
    button.type = 'button';
    button.onclick = () => { period = index; render(); list.scrollTop = 0; };
    $('#agenda-periods').append(button);
    return button;
  });
  function render() {
    buttons.forEach((button,i) => button.setAttribute('aria-pressed',String(i===period)));
    connect.hidden = Boolean(data?.events);
    if (!data?.events) {
      list.replaceChildren(node('p','note',data?.error || 'Календарь не подключён.'));
      return;
    }
    const days = agendaDays(data.events,period);
    const parts = [];
    for (const day of days) {
      parts.push(node('h3','',stamp.format(day.start)));
      for (const event of day.rows) {
        const row = node('div','agenda-row');
        row.append(node('strong','',event.when),node('span','',event.title));
        parts.push(row);
      }
    }
    list.replaceChildren(...(parts.length ? parts : [node('p','note','Нет событий за этот период.')]));
    if (data.stale) list.prepend(node('p','note','Календарь недоступен. Показаны сохранённые события.'));
  }
  return value => {
    const next = new Date().toDateString() + JSON.stringify(value);
    if (next === signature) return;
    signature = next;
    data = value;
    render();
  };
}
