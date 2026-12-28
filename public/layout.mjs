import {packPanels} from './pack.mjs';
import {gridStep, mountPositions} from './positions.mjs';
import {counterPanelKeys, panelKeys as sections} from './panels.mjs';

const storageKey = 'life-dashboard-layout-v1';

export function resizeScale(start, dx, dy, corner) {
  const vertical = corner === 'top' ? -dy : dy;
  const change = (dx * start.width + vertical * start.height) / (start.width ** 2 + start.height ** 2);
  return Math.max(Math.min(.5,start.scale), Math.min(2, Math.round(start.scale * (1 + change) * 1000) / 1000));
}

export function readLayout(raw) {
  try {
    const data = JSON.parse(raw);
    const valid = value => Number.isFinite(value) && value >= .35 && value <= 2;
    return Object.fromEntries(sections.flatMap(key => {
      const value = data?.[key] ?? (counterPanelKeys.includes(key) ? data?.counters : undefined);
      return valid(value) ? [[key, value]] : [];
    }));
  } catch { return {}; }
}

export function mountLayout({editable = true, onClose = async () => {}} = {}) {
  const board = document.getElementById('dashboard');
  const panels = new Map();
  let saved = {};
  try { saved = readLayout(localStorage.getItem(storageKey)); } catch {}
  let active = null;
  let frame = 0;
  let positioner = null;
  const closeButtons = [];

  function persist() {
    try { localStorage.setItem(storageKey, JSON.stringify(saved)); } catch {}
  }
  function naturalWidth(key, available) {
    if (counterPanelKeys.includes(key)) {
      return available < 440 ? available : Math.max(192, available < 640 ? (available - 16) / 2 : (available - 48) / 4);
    }
    const format = document.body.dataset.displayFormat;
    const ratio = format === '21:9' ? 21 / 9 : format === '4:3' ? 4 / 3 : format === '5:4' ? 5 / 4 : format === '16:9' ? 16 / 9 : window.innerWidth / window.innerHeight;
    if (available < 640) return available;
    if (['weather','sun','pet'].includes(key)) return Math.max(300,available/3-12);
    if (['photos','clock','news','videos','memories'].includes(key)) return Math.max(280, available * .5 - 10);
    if (key === "calendar") return Math.max(288, available * .5 - 10);
    const columns = ratio > 2 ? {life:.42, channels:.28, income:.28, metrics:.5}
      : ratio < 1.5 ? {life:1, channels:.5, income:.5, metrics:1}
      : {life:.58, channels:.4, income:.4, metrics:1};
    return Math.max(260, available * columns[key] - (columns[key] < 1 ? 10 : 0));
  }
  function apply(key, available = board.clientWidth) {
    const {panel, content, output} = panels.get(key);
    if (!available) return;
    const base = naturalWidth(key, available);
    const requested = saved[key] ?? 1;
    const scale = requested;
    panel.style.width = `${Math.max(1, Math.floor(Math.min(available, base * scale) / gridStep) * gridStep)}px`;
    content.style.zoom = String(scale);
    output.value = `${Math.round(scale * 100)}%`;
    panel.dataset.scale = String(scale);
    panel.style.setProperty('--panel-scale', String(scale));
  }
  function applyAll() {
    for (const key of panels.keys()) apply(key);
    positioner?.refresh();
  }
  function cancelDrag() {
    if (!active) return;
    const {key, previous} = active;
    if (previous === undefined) delete saved[key]; else saved[key] = previous;
    active = null;
    document.body.classList.remove('resizing');
    applyAll();
    positioner?.cancelResize();
  }

  for (const key of sections) {
    const panel = document.getElementById(key);
    const content = document.createElement('div');
    content.className = 'panel-content';
    content.append(...panel.childNodes);
    panel.append(content);
    panel.classList.add('resizable-panel');
    const output = document.createElement('output');
    output.className = 'scale-output';
    output.setAttribute('aria-hidden', 'true');
    panel.append(output);
    panels.set(key, {panel, content, output});
    const title = panel.querySelector('h2').textContent;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'close-panel';
    close.textContent = '×';
    close.setAttribute('aria-label', `Скрыть блок «${title}»`);
    close.title = 'Скрыть блок. Вернуть можно в настройках дашборда.';
    close.hidden = !editable;
    close.addEventListener('click', async () => {
      close.disabled = true;
      try {await onClose(key);} finally {close.disabled = false;}
    });
    panel.append(close);
    closeButtons.push(close);
    for (const corner of ['top', 'bottom']) {
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = `resize-handle resize-${corner}`;
      handle.setAttribute('aria-label', `Масштаб блока «${title}», ${corner === 'top' ? 'верхний' : 'нижний'} правый угол`);
      handle.title = 'Тяни для масштаба · двойной щелчок — сброс · стрелки — ±5%';
      handle.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault();
        const rect = panel.getBoundingClientRect();
        positioner?.beginResize();
        active = {key, corner, x:event.clientX, y:event.clientY, width:rect.width, height:rect.height, scale:Number(panel.dataset.scale), previous:saved[key], pointerId:event.pointerId};
        handle.setPointerCapture(event.pointerId);
        document.body.classList.add('resizing');
      });
      handle.addEventListener('pointermove', event => {
        if (!active || active.key !== key || active.pointerId !== event.pointerId) return;
        saved[key] = resizeScale(active, event.clientX - active.x, event.clientY - active.y, corner);
        if (!frame) frame = requestAnimationFrame(() => {frame = 0; apply(key);});
      });
      handle.addEventListener('pointerup', event => {
        if (!active || active.pointerId !== event.pointerId) return;
        active = null;
        document.body.classList.remove('resizing');
        apply(key);
        positioner?.commitResize();
        persist();
      });
      handle.addEventListener('pointercancel', cancelDrag);
      handle.addEventListener('lostpointercapture', cancelDrag);
      handle.addEventListener('dblclick', () => {delete saved[key]; apply(key); persist();});
      handle.addEventListener('keydown', event => {
        if (event.key === 'Escape') {cancelDrag(); return;}
        if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home'].includes(event.key)) return;
        event.preventDefault();
        if (event.key === 'Home') delete saved[key];
        else saved[key] = Math.max(Math.min(.5,saved[key] ?? 1), Math.min(2, (saved[key] ?? 1) + (['ArrowUp','ArrowRight'].includes(event.key) ? .05 : -.05)));
        apply(key);
        persist();
      });
      panel.append(handle);
    }
  }
  document.body.classList.add('custom-layout');
  new ResizeObserver(applyAll).observe(board);
  window.addEventListener('resize', applyAll);
  document.addEventListener('dashboard-format-change', applyAll);
  document.addEventListener('keydown', event => {if (event.key === 'Escape') cancelDrag();});
  document.getElementById('reset-layout').addEventListener('click', () => {cancelDrag(); saved = {}; persist(); applyAll();});
  applyAll();
  positioner = mountPositions(board, panels, () => {
    for (const key of panels.keys()) apply(key);
  });
  const result = document.getElementById('fit-result');
  let timeout;
  document.getElementById('fit-layout').addEventListener('click', () => {
    cancelDrag();
    const keys = [...panels.keys()].filter(key => !panels.get(key).panel.hidden);
    const width = board.clientWidth;
    if (!width || !keys.length) return;
    const previous = {...saved};
    const footer = document.getElementById('refresh-label');
    const available = window.innerHeight - board.getBoundingClientRect().top - window.scrollY;
    const target = available - (footer.hidden ? 0 : footer.offsetHeight + 32)
      - parseFloat(getComputedStyle(board.parentElement).paddingBottom);
    let best;
    // Measure real content at each size, since wrapping changes the heights.
    for (let percent=keys.length<=3 ? 150 : 100;percent>=35;percent-=5) {
      for (const key of keys) {
        const minimum = Math.min(1,112/naturalWidth(key,width));
        saved[key] = Math.max(minimum,percent/100);
        apply(key,width);
      }
      const sizes = keys.map(key => {
        const rect = panels.get(key).panel.getBoundingClientRect();
        return {key,width:Math.ceil(rect.width),height:Math.ceil(rect.height)};
      });
      const packed = packPanels(sizes,width);
      if (!best || (best.height>available && packed.height<best.height) || packed.height<=target) {
        best = {...packed, scales:{...saved}};
      }
      if (packed.height<=target) break;
    }
    saved = best.scales;
    const undo = positioner.arrange(best.items);
    persist();
    window.scrollTo(0,0);
    clearTimeout(timeout);
    result.querySelector('span').textContent = best.height<=available
      ? 'Блоки размещены на экране' : 'Блоки размещены компактно. Нужна прокрутка.';
    result.hidden = false;
    result.querySelector('button').onclick = () => {
      saved = previous;
      persist();
      undo();
      result.hidden = true;
    };
    timeout = setTimeout(()=>{result.hidden = true;},8000);
  });
  return {setEditable(value) {for (const close of closeButtons) close.hidden = !value;}};
}
