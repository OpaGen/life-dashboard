import {weatherAt} from './refresh.mjs';
import {$,api,node,number} from './ui.mjs';

function link(url,title) {
  const a=node('a','',title);
  a.href=url;
  a.target='_blank';
  a.rel='noopener noreferrer';
  return a;
}
function renderNews(items) {
  const root=$('#news-data');
  if (!items?.length) {root.textContent='Лента недоступна. Попробуем снова позже.';return;}
  root.replaceChildren(...items.map(item=>{
    const row=node('article');
    const stamp=item.date ? new Date(item.date).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}) : '';
    row.append(node('div','note',new URL(item.url).hostname+' · '+stamp),link(item.url,item.title));
    return row;
  }));
  if (items[0].stale) root.prepend(node('p','note','Нет связи с лентой. Показаны сохранённые новости.'));
}
function renderVideos(items) {
  const root=$('#videos-data');
  if (!items?.length) {root.textContent=items?'Добавь YouTube-канал в настройках.':'YouTube временно недоступен.';return;}
  root.replaceChildren(...items.map(({name,video})=>{
    const row=node('article','latest');
    const detail=node('div');
    detail.append(node('strong','',name));
    if (!video) {
      detail.append(node('p','note','Не удалось получить последнее видео. Повторим позже.'));
    } else {
      const url='https://www.youtube.com/watch?v='+video.id;
      const cover=link(url,'');
      const img=node('img');
      img.alt=video.title;
      img.src='https://i.ytimg.com/vi/'+video.id+'/mqdefault.jpg';
      img.onerror=()=>cover.remove();
      cover.append(img);
      row.append(cover);
      const labels=[[video.views,'Просмотры'],video.likes!=null?[video.likes,'Лайки']:[video.ratings,'Оценки'],[video.comments,'Комментарии']];
      detail.append(link(url,video.title),node('p','note',labels.filter(([n])=>n!=null).map(([n,label])=>label+' '+number.format(n)).join(' · ')));
      if (video.social) detail.append(node('small','note','Статистика · SocialCounts'));
      if (video.stale) detail.append(node('p','note','Лента недоступна. Показан последний найденный ролик.'));
      if (video.error) detail.append(node('p','note','API YouTube не вернул полную статистику.'));
    }
    row.append(detail);
    return row;
  }));
  if (items.some(x=>x.video && x.video.likes==null && !x.video.error))
    root.append(node('p','note','Для лайков и комментариев добавь ключ YouTube в настройках каналов.'));
}

function condition(code) {
  if (code===0) return 'Ясно';
  if (code<=2) return 'Переменная облачность';
  if (code===3) return 'Пасмурно';
  if (code<=48) return 'Туман';
  if (code>=95) return 'Гроза';
  if ((code>=71 && code<=77) || code>=85) return 'Снег';
  return code<60?'Морось':'Дождь';
}
const temp=n=>n==null?'—':Math.round(n)+'°';
function renderWeather(data) {
  const weather=$('#weather-data'),sun=$('#sun-data');
  if (!data?.current) {
    weather.textContent=sun.textContent=data?.error || 'Нет данных погоды. Повторим позже.';
    return;
  }
  const now=Date.now()/1000;
  const {city,timezone,days,hours}=data;
  const current=weatherAt(data,now);
  const format=new Intl.DateTimeFormat('ru-RU',{timeZone:timezone,hour:'2-digit',minute:'2-digit'});
  const time=ts=>format.format(ts*1000);
  const strip=node('div','hour-strip');
  for(const hour of hours.filter(h=>h.time>now).slice(0,6)) {
    const cell=node('div');
    cell.append(node('small','',time(hour.time)),node('strong','',temp(hour.temp)),node('small','',hour.rain==null?'—':hour.rain+'%'));
    strip.append(cell);
  }
  const source=link('https://open-meteo.com/','Open-Meteo');
  const foot=node('p','note','Вероятность осадков · ');
  foot.append(source);
  if (data.stale) foot.prepend('Сохранённый прогноз · ');
  weather.replaceChildren(node('strong','',city+' · '+condition(current.weather_code)+' · '+time(current.time)),node('div','weather-temp',temp(current.temperature_2m)),
    node('p','note','Ощущается как '+temp(current.apparent_temperature)+' · '+Math.round(current.wind_speed_10m)+' м/с'),strip,foot);
  const day=days.filter(d=>d.time<=now).at(-1) || days[0];
  if (!day?.rise || !day.set) {sun.textContent='Нет данных о восходе и закате.';return;}
  const duration=day.set-day.rise;
  const progress=Math.min(1,Math.max(0,(now-day.rise)/duration));
  const track=node('div','sun-track');
  const fill=node('div');
  fill.style.width=progress*100+'%';
  track.append(fill);
  const labels=node('div','sun-labels');
  labels.append(node('span','','↑ '+time(day.rise)),node('span','','↓ '+time(day.set)));
  const status=now<day.rise?'До восхода':now>day.set?'После заката':Math.round(progress*100)+'% дня прошло';
  const minutes=Math.round(duration/60);
  sun.replaceChildren(node('strong','',city),labels,track,node('p','note',Math.floor(minutes/60)+' ч '+minutes%60+' мин света · '+status));
}

export function mountFeeds(readOnly) {
  let sequence=0, nextRequest=0, scope;
  const previous={};
  return (visibility,token,force=false)=>{
    const key=JSON.stringify([visibility,token]);
    if (!force && scope===key && Date.now()<nextRequest) return;
    scope=key;
    nextRequest=(Math.floor(Date.now()/60000)+1)*60000;
    const id=++sequence;
    for(const [kind,render] of Object.entries({weather:renderWeather,news:renderNews,videos:renderVideos})) {
      if (!visibility[kind] && !(kind==='weather' && visibility.sun)) continue;
      api((readOnly?'/api/screen/':'/api/')+kind,{token}).catch(()=>({data:null})).then(({data})=>{
        if (sequence!==id) return;
        const signature=JSON.stringify(data)+(kind==='weather'?Math.floor(Date.now()/60000):'');
        if (previous[kind]===signature) return;
        render(data);
        previous[kind]=signature;
      });
    }
  };
}

export function mountPet() {
  const stage=$('#pet-stage');
  const ctx=$('#pet-cat').getContext('2d');
  const sprite=[
    '   ##       ##','   #o#     #o#','   #oo#####oo#','   #ooooooooo#',
    '  #ooooooooooo#','  #oo##ooo##oo#','  #oo##ooo##oo#','  #oppow#woppo#',
    '   #oowwwwwoo#     ##','    ##ooooo###    #o#','    #wwwooooo##   #o#',
    '    #wwwooooooo###oo#','    #wwwooooooooooo#','    #owwooooooo####',
    '    #oo####ooo#','    ###    ###'
  ];
  function paint() {
    const style=getComputedStyle(stage);
    const colors={'#':style.getPropertyValue('--ink'),o:style.getPropertyValue('--green'),p:'#ff829a',w:style.getPropertyValue('--card')};
    ctx.clearRect(0,0,24,18);
    sprite.forEach((line,y)=>[...line].forEach((c,x)=>{
      if (!colors[c]) return;
      ctx.fillStyle=colors[c];
      ctx.fillRect(x,y+1,1,1);
    }));
  }
  paint();
  document.addEventListener('dashboard-theme-change',paint);
  stage.onclick=()=>{
    const heart=$('.pet-heart',stage);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {heart.classList.toggle('shown');return;}
    heart.animate([{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(-25px)'}],1100);
    $('#pet-cat').animate([{translate:'0 0'},{translate:'0 -12px'},{translate:'0 0'}],350);
  };
}
