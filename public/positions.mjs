import {counterPanelKeys, panelKeys as sections} from './panels.mjs';
const storageKey = 'life-dashboard-positions-v1';
const maxY = 20000;
export const gridStep = 16;

export function placeOnGrid(preferred, size, width, occupied) {
  const gap = gridStep;
  const maxX = Math.max(0, Math.floor((width - size.width) / gridStep) * gridStep);
  const snapX = value => Math.max(0, Math.min(maxX, Math.round(value / gridStep) * gridStep));
  const snapY = value => Math.max(0, Math.round(value / gridStep) * gridStep);
  const xs = new Set([0, maxX, snapX(preferred.x)]);
  const ys = new Set([0, snapY(preferred.y)]);
  for (const r of occupied) {
    xs.add(snapX(Math.floor((r.x - size.width - gap) / gridStep) * gridStep));
    xs.add(snapX(Math.ceil((r.x + r.width + gap) / gridStep) * gridStep));
    ys.add(snapY(Math.floor((r.y - size.height - gap) / gridStep) * gridStep));
    ys.add(snapY(Math.ceil((r.y + r.height + gap) / gridStep) * gridStep));
  }
  let best;
  let distance = Infinity;
  for (const x of xs) for (const y of ys) {
    if (occupied.some(r => x < r.x + r.width + gap && x + size.width + gap > r.x && y < r.y + r.height + gap && y + size.height + gap > r.y)) continue;
    const score = (x - preferred.x) ** 2 + (y - preferred.y) ** 2;
    if (score < distance || (score === distance && (y < best.y || (y === best.y && x < best.x)))) {
      best = {x, y};
      distance = score;
    }
  }
  return best ?? {x:0, y:Math.ceil(Math.max(0, ...occupied.map(r => r.y + r.height + gap)) / gridStep) * gridStep};
}

export function movePosition(start, dx, dy, width, panelWidth) {
  const left = Math.max(0, Math.min(Math.max(0, width - panelWidth), start.x + dx));
  return {x:width > 0 ? left / width : 0, y:Math.max(0, Math.min(maxY, start.y + dy))};
}

export function readPositions(raw) {
  try {
    const data = JSON.parse(raw);
    const result = Object.fromEntries([...sections, 'counters'].filter(key => {
      const p = data?.[key];
      return Number.isFinite(p?.x) && p.x >= 0 && p.x <= 1 && Number.isFinite(p?.y) && p.y >= 0 && p.y <= maxY;
    }).map(key => {
      const {x, y, z} = data[key];
      return [key, {x, y, ...(Number.isSafeInteger(z) && z >= 0 ? {z} : {})}];
    }));
    if (result.counters) {
      for (const key of counterPanelKeys) result[key] ??= {...result.counters};
      delete result.counters;
    }
    return result;
  } catch { return {}; }
}

export function mountPositions(board, panels, prepareSizes = () => {}) {
  let positions = {};
  try { positions = readPositions(localStorage.getItem(storageKey)); } catch {}
  // Window changes may displace panels temporarily. Only explicit edits commit them.
  let preferred = {...positions};
  let active = null;
  let frame = 0;
  let resizeBefore = null;
  let raised = Math.max(0, ...Object.values(positions).map(p => p.z ?? 0));
  const footer = document.getElementById('refresh-label');

  function persist() {
    preferred = {...positions};
    try { localStorage.setItem(storageKey, JSON.stringify(positions)); } catch {}
  }
  function visible() {
    return [...panels.entries()].filter(([, {panel}]) => !panel.hidden);
  }
  function refresh() {
    if (!board.clientWidth || board.hidden) return;
    // Visibility changes arrive before ResizeObserver: measure only after restoring scale.
    prepareSizes();
    const free = Object.keys(positions).length > 0;
    board.classList.toggle('free-layout', free);
    if (!free) {
      board.style.height = '';
      footer.style.top = '';
      for (const {panel} of panels.values()) {
        panel.style.left = '';
        panel.style.top = '';
        panel.style.zIndex = '';
      }
      return;
    }
    const width = board.clientWidth;
    let bottom = 0;

    const occupied = [];
    const entries = visible();
    // Reserve stationary blocks first: dragging must not displace the others.
    const moving = active?.started ? active.key : null;
    entries.sort(([a], [b]) => Number(a === moving) - Number(b === moving));
    for (const [key, {panel}] of entries) {
      const p = (active || resizeBefore ? positions : preferred)[key];
      const rect = panel.getBoundingClientRect();
      const size = {width:Math.ceil(rect.width), height:Math.ceil(rect.height)};
      const point = placeOnGrid(p ? {x:p.x * width, y:p.y} : {x:0, y:bottom ? bottom + gridStep : 0}, size, width, occupied);
      const next = {...p, x:point.x / width, y:point.y};
      positions[key] = next;
      panel.style.left = `${point.x}px`;
      panel.style.top = `${point.y}px`;
      panel.style.zIndex = String(p?.z ?? 0);
      occupied.push({...point, ...size});
      bottom = Math.max(bottom, point.y + size.height);
    }
    footer.style.top = `${bottom + 16}px`;
    board.style.height = `${bottom + (footer.hidden ? 0 : footer.offsetHeight + 32)}px`;
  }
  function ensureFree() {
    if (Object.keys(positions).length) return;
    const origin = board.getBoundingClientRect();
    for (const [key, {panel}] of visible()) {
      const rect = panel.getBoundingClientRect();
      positions[key] = {x:Math.max(0, (rect.left - origin.left) / board.clientWidth), y:Math.max(0, rect.top - origin.top)};
    }
    refresh();
  }
  function stop(cancel = false) {
    if (!active) return;
    const previous = active;
    active = null;
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (cancel && previous.started) positions = previous.before;
    previous.panel.classList.remove('moving-panel');
    previous.handle.setAttribute('aria-pressed', 'false');
    document.body.classList.remove('moving-block');
    if (previous.started && !cancel) persist();
    refresh();
  }
  function tick() {
    frame = 0;
    if (!active?.started) return;
    const {key, start, panel, x, y, lastX, lastY, scrollY} = active;
    positions[key] = {...positions[key], ...movePosition(start, lastX - x, lastY - y + window.scrollY - scrollY, board.clientWidth, panel.offsetWidth)};
    refresh();
    const beforeScroll = window.scrollY;
    if (lastY > window.innerHeight - 48) window.scrollBy(0, 14);
    else if (lastY < 48) window.scrollBy(0, -14);
    if (window.scrollY !== beforeScroll) frame = requestAnimationFrame(tick);
  }

  for (const [key, {panel}] of panels) {
    const title = panel.querySelector('h2').textContent;
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'move-handle';
    handle.textContent = '⠿';
    handle.setAttribute('aria-label', `Переместить блок «${title}»`);
    handle.setAttribute('aria-pressed', 'false');
    handle.title = 'Тяни по сетке · стрелки — сдвиг · Escape — отмена';
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      handle.focus({preventScroll:true});
      const rect = panel.getBoundingClientRect();
      const origin = board.getBoundingClientRect();
      active = {key, panel, handle, pointerId:event.pointerId, x:event.clientX, y:event.clientY, lastX:event.clientX, lastY:event.clientY, scrollY:window.scrollY, start:{x:rect.left-origin.left, y:rect.top-origin.top}, before:{...positions}, started:false};
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      if (!active || active.key !== key || active.pointerId !== event.pointerId) return;
      active.lastX = event.clientX;
      active.lastY = event.clientY;
      if (!active.started && Math.hypot(event.clientX-active.x, event.clientY-active.y) >= 4) {
        ensureFree();
        active.started = true;
        positions[key] = {...positions[key], z:++raised};
        panel.classList.add('moving-panel');
        handle.setAttribute('aria-pressed', 'true');
        document.body.classList.add('moving-block');
      }
      if (active.started && !frame) frame = requestAnimationFrame(tick);
    });
    handle.addEventListener('pointerup', event => {
      if (active?.pointerId !== event.pointerId) return;
      if (active.started) {
        active.lastX = event.clientX;
        active.lastY = event.clientY;
        if (frame) {cancelAnimationFrame(frame); frame = 0;}
        tick();
      }
      stop();
    });
    handle.addEventListener('pointercancel', () => stop(true));
    handle.addEventListener('lostpointercapture', () => stop(true));
    handle.addEventListener('keydown', event => {
      if (event.key === 'Escape') {stop(true); return;}
      if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      ensureFree();
      const current = positions[key];
      const step = event.shiftKey ? gridStep * 4 : gridStep;
      positions[key] = {...movePosition({x:current.x * board.clientWidth, y:current.y}, event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0, event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0, board.clientWidth, panel.offsetWidth), z:++raised};
      preferred = {...positions};
      refresh();
      persist();
    });
    panel.append(handle);
  }
  const observer = new ResizeObserver(refresh);
  for (const {panel} of panels.values()) observer.observe(panel);
  new MutationObserver(refresh).observe(board, {subtree:true, attributes:true, attributeFilter:['hidden']});
  document.addEventListener('keydown', event => {if (event.key === 'Escape') stop(true);});
  document.getElementById('reset-positions').addEventListener('click', () => {
    stop(true);
    positions = {};
    persist();
    refresh();
  });
  refresh();
  return {
    refresh,
    arrange(items) {
      stop(true);
      const before = {...preferred};
      for (const {key,x,y} of items) positions[key] = {x:x / board.clientWidth,y};
      persist();
      refresh();
      return () => {positions = before; persist(); refresh();};
    },
    beginResize() { resizeBefore = {...positions}; },
    commitResize() { refresh(); resizeBefore = null; persist(); },
    cancelResize() {
      if (!resizeBefore) return;
      positions = resizeBefore;
      resizeBefore = null;
      refresh();
    },
  };
}
