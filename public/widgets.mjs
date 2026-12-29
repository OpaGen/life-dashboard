import {$,setText,api,node} from './ui.mjs';

const day = new Intl.DateTimeFormat('ru-RU',{weekday:'long',day:'numeric',month:'long'});
export function tickClock(now = new Date()) {
  const pad = number => String(number).padStart(2,'0');
  setText($('#clock-main'),pad(now.getHours())+':'+pad(now.getMinutes()));
  setText($('#clock-seconds'),':'+pad(now.getSeconds()));
  setText($('#clock-day'),day.format(now));
  $('#clock-progress').style.width = (now.getSeconds()+1)/60*100+'%';
}

export function mountPhotos(readOnly,memory=false) {
  const prefix=memory?'memory':'photo';
  const endpoint=memory?'memories':'photo';
  const empty = $(`#${prefix}-empty`);
  const note = $(`#${prefix}-note`);
  let slide = $(`#${prefix}-slide`);
  let signature, timer, controller;
  return (config,force=false) => {
    const token = readOnly ? location.hash.slice(1) : '';
    const key = JSON.stringify([config,token,memory ? new Date().toDateString() : null]);
    if (!force && key===signature) return;
    signature = key;
    if (memory) setText($('#memory-year'),'');
    controller?.abort();
    clearTimeout(timer);
    if (slide.src) URL.revokeObjectURL(slide.src);
    slide.removeAttribute('src');
    slide.hidden = true;
    empty.hidden = false;
    setText(note,config ? 'Загрузка фотографии…' : 'Папка не выбрана');
    if (!config) return;
    controller = new AbortController();
    const {signal} = controller;
    async function next() {
      let url;
      let delay=config.seconds*1000;
      if (document.hidden) return;
      try {
        const response = await fetch((readOnly ? '/api/screen/' : '/api/')+endpoint,{
          signal:AbortSignal.any([signal,AbortSignal.timeout(90000)]),cache:'no-store',headers:token ? {Authorization:'Bearer '+token} : {}
        });
        if (!response.ok) throw new Error(String(response.status));
        url = URL.createObjectURL(await response.blob());
        const image = new Image();
        image.src = url;
        await image.decode();
        if (signal.aborted) return;
        image.id = slide.id;
        image.alt = slide.alt;
        const old = slide;
        slide = image;
        old.replaceWith(image);
        if (old.src) URL.revokeObjectURL(old.src);
        url = null;
        empty.hidden = true;
        if (memory) setText($('#memory-year'),new Date().toLocaleDateString('ru-RU',{day:'numeric',month:'long'})+' '+(response.headers.get('X-Memory-Year') || ''));
      } catch (error) {
        if (!signal.aborted) {
          delay=memory && error.message==='404' ? 900000 : 60000;
          empty.hidden = false;
          slide.hidden = true;
          if (memory) setText($('#memory-year'),'');
          setText(note,memory && error.message==='404' ? 'Нет снимков за этот день прошлых лет.' : 'Фото недоступно. Проверь папку.');
        }
      } finally {
        if (url) URL.revokeObjectURL(url);
        if (!signal.aborted) timer = setTimeout(next,delay);
      }
    }
    void next();
  };
}

export function mountFolders(field,report) {
  const browser = $('#photo-browser');
  const browse = $('#browse-photos');
  let revision = 0;
  function button(label,action) {
    const control = node('button','text-button',label);
    control.type = 'button';
    control.onclick = action;
    return control;
  }
  async function show(folder) {
    const current = ++revision;
    try {
      const data = await api('/api/photo-folders',{method:'POST',body:{folder}});
      if (current!==revision) return;
      report('');
      const list = node('div','folder-list');
      const go = path => () => show(path);
      if (data.parent!==data.folder) list.append(button('↑ На уровень выше',go(data.parent)));
      for (const entry of data.folders) list.append(button(entry.name,go(entry.path)));
      browser.replaceChildren(node('strong','',data.folder),list,button('Выбрать эту папку',()=>{
        field.value = data.folder;
        hide();
      }));
      browser.hidden = false;
      browse.textContent = 'Закрыть обзор';
    } catch(error) { if (current===revision) report(error.message); }
  }
  function hide() {
    revision++;
    browser.hidden = true;
    browser.replaceChildren();
    browse.textContent = 'Обзор папок';
  }
  browse.onclick = () => browser.hidden ? show(field.value.trim()) : hide();
  return hide;
}
