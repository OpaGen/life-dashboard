import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('corner scaling is continuous, proportional, bounded and works from either right corner', async () => {
  const {resizeScale} = await import('../public/layout.mjs');
  assert.equal(resizeScale({width:400, height:200, scale:1}, 80, 40, 'bottom'), 1.2);
  assert.equal(resizeScale({width:400, height:200, scale:1}, 80, -40, 'top'), 1.2);
  assert.equal(resizeScale({width:400, height:200, scale:1}, 1, 0, 'bottom'), 1.002);
  assert.equal(resizeScale({width:400, height:200, scale:1}, -1000, -1000, 'bottom'), .5);
  assert.equal(resizeScale({width:400, height:200, scale:1}, 4000, 2000, 'bottom'), 2);
});

test('saved layout rejects corrupt sizes and preserves valid scales', async () => {
  const {readLayout} = await import('../public/layout.mjs');
  assert.deepEqual(readLayout('{oops'), {});
  assert.deepEqual(readLayout('{"life":1.25,"income":-4,"metrics":999,"unknown":1}'), {life:1.25});
  assert.deepEqual(readLayout('null'), {});
});

test('all six themes restore, switch immediately and survive storage being unavailable', () => {
  const source = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');
  for (const saved of ['light','dark','cyberpunk','neon','matrix','contrast','blocked']) {
    const handlers = {};
    const select = {value:'', addEventListener:(event, fn) => {handlers[event] = fn;}};
    const meta = {};
    const root = {dataset:{}};
    const document = {
      documentElement:root,
      addEventListener:(event, fn) => fn(),
      getElementById:id => {assert.equal(id, 'theme-select'); return select;},
      querySelector:() => meta,
      dispatchEvent(){},
    };
    const stored = [];
    vm.runInNewContext(source, {document, window:{addEventListener(){}}, Event:class {}, localStorage:{getItem:() => {if (saved === 'blocked') throw new Error('Blocked'); return saved;}, setItem:(...args) => {if (saved === 'blocked') throw new Error('Blocked'); stored.push(args);}}});
    assert.equal(root.dataset.theme, saved === 'blocked' ? 'light' : saved);
    select.value = 'matrix';
    handlers.change();
    assert.equal(root.dataset.theme, 'matrix');
    if (saved !== 'blocked') assert.deepEqual(stored.at(-1), ['life-dashboard-theme', 'matrix']);
  }
});

test('panel movement follows pointer freely and stays inside horizontal canvas bounds', async () => {
  const {movePosition} = await import('../public/positions.mjs');
  assert.deepEqual(movePosition({x:100,y:80}, 75, 40, 1000, 300), {x:.175,y:120});
  assert.deepEqual(movePosition({x:100,y:80}, -500, -200, 1000, 300), {x:0,y:0});
  assert.deepEqual(movePosition({x:100,y:80}, 2000, 700, 1000, 300), {x:.7,y:780});
  assert.deepEqual(movePosition({x:0,y:0}, 200, 100, 200, 300), {x:0,y:100});
});

test('saved positions reject corruption and keep normalized coordinates independently of scales', async () => {
  const {readPositions} = await import('../public/positions.mjs');
  assert.deepEqual(readPositions('{oops'), {});
  assert.deepEqual(readPositions('null'), {});
  assert.deepEqual(readPositions('{"life":{"x":0.25,"y":340},"income":{"x":-1,"y":20},"channels":{"x":0.2,"y":null},"metrics":{"x":0.8,"y":-1},"unknown":{"x":0,"y":0}}'), {life:{x:.25,y:340}});
});

test('overlapping panels restore saved stacking order and ignore invalid layers', async () => {
  const {readPositions} = await import('../public/positions.mjs');
  assert.deepEqual(readPositions('{"life":{"x":0.2,"y":80,"z":3},"channels":{"x":0,"y":200,"z":-4}}'), {
    life:{x:.2,y:80,z:3}, channels:{x:0,y:200},
  });
});

test('grid placement snaps coordinates, respects the right edge and leaves a gap', async () => {
  const {placeOnGrid} = await import('../public/positions.mjs');
  assert.deepEqual(placeOnGrid({x:77,y:45}, {width:100,height:80}, 500, []), {x:80,y:48});
  assert.deepEqual(placeOnGrid({x:490,y:45}, {width:100,height:80}, 500, []), {x:400,y:48});
  const obstacle = {x:0,y:0,width:100,height:80};
  assert.deepEqual(placeOnGrid({x:0,y:0}, {width:100,height:80}, 500, [obstacle]), {x:0,y:96});
});

test('grid placement avoids every occupied rectangle after resizing and on narrow screens', async () => {
  const {placeOnGrid} = await import('../public/positions.mjs');
  const occupied = [];
  for (const width of [180,260,100,400,240]) {
    const size = {width,height:137};
    const point = placeOnGrid({x:70,y:40}, size, 400, occupied);
    assert.equal(point.x % 16, 0);
    assert.equal(point.y % 16, 0);
    assert.ok(point.x >= 0 && point.x + width <= 400);
    assert.ok(occupied.every(r => point.x + width + 16 <= r.x || r.x + r.width + 16 <= point.x || point.y + size.height + 16 <= r.y || r.y + r.height + 16 <= point.y));
    occupied.push({...point,...size});
  }
  const narrow = placeOnGrid({x:500,y:0}, {width:326,height:100}, 326, [{x:0,y:0,width:326,height:200}]);
  assert.deepEqual(narrow, {x:0,y:224});
});

test('cancelling a resize restores displaced neighbours without persisting provisional positions', async t => {
  const {mountPositions} = await import('../public/positions.mjs');
  const names = ['document','localStorage','ResizeObserver','MutationObserver'];
  const original = Object.fromEntries(names.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => { for (const key of names) { if (original[key]) Object.defineProperty(globalThis, key, original[key]); else delete globalThis[key]; } });
  const style = () => ({});
  const classList = {toggle(){},remove(){}};
  let firstWidth = 160;
  const makePanel = (title, getWidth) => ({
    hidden:false, style:style(), classList, offsetHeight:100,
    querySelector:() => ({textContent:title}), append(){},
    getBoundingClientRect:() => ({width:getWidth(),height:100}),
  });
  const first = makePanel('Жизнь', () => firstWidth);
  const second = makePanel('Каналы', () => 160);
  const board = {clientWidth:400,hidden:false,style:style(),classList};
  const initial = JSON.stringify({life:{x:0,y:0},channels:{x:.44,y:0}});
  let stored = initial;
  globalThis.localStorage = {getItem:() => stored,setItem:(key,value) => {stored=value;}};
  globalThis.document = {
    getElementById:id => id === 'refresh-label' ? {style:style(),hidden:true} : {addEventListener(){}},
    createElement:() => ({setAttribute(){},addEventListener(){}}),
    addEventListener(){},
  };
  globalThis.ResizeObserver = class {observe(){}};
  globalThis.MutationObserver = class {observe(){}};
  const layout = mountPositions(board, new Map([['life',{panel:first}],['channels',{panel:second}]]));
  board.clientWidth = 288;
  layout.refresh();
  assert.notEqual(second.style.top, '0px');
  assert.equal(stored, initial);
  board.clientWidth = 400;
  layout.refresh();
  assert.equal(second.style.left, '176px');
  assert.equal(second.style.top, '0px');
  layout.beginResize();
  firstWidth = 192;
  layout.refresh();
  assert.equal(second.style.left, '208px');
  assert.equal(stored, initial);
  firstWidth = 160;
  layout.cancelResize();
  assert.equal(second.style.left, '176px');
  assert.equal(stored, initial);
  layout.beginResize();
  firstWidth = 192;
  layout.refresh();
  layout.commitResize();
  assert.equal(JSON.parse(stored).channels.x, .52);
});

test('four counter panels restore independent scales and inherit an older grouped scale', async () => {
  const {readLayout} = await import('../public/layout.mjs');
  assert.deepEqual(readLayout('{"counters":0.8,"books":1.2,"films":1.5,"life":1}'), {
    life:1, books:1.2, games:.8, films:1.5, series:.8,
  });
});

test('independent counter positions survive alongside older grouped coordinates', async () => {
  const {readPositions} = await import('../public/positions.mjs');
  assert.deepEqual(readPositions('{"counters":{"x":0.25,"y":400},"books":{"x":0,"y":32},"films":{"x":0.5,"y":64}}'), {
    books:{x:0,y:32}, games:{x:.25,y:400}, films:{x:.5,y:64}, series:{x:.25,y:400},
  });
});

test('automatic placement packs unequal panels on grid without collisions',async()=>{
  const {packPanels}=await import('../public/pack.mjs');
  const items = [[160,285],[144,120],[144,134],[160,101],[144,102]].map(([width,height],key)=>({width,height,key}));
  const packed = packPanels(items,320);
  assert.equal(packed.items.length,items.length);
  assert.ok(packed.height<=416);
  for (const a of packed.items) {
    assert.equal(a.x%16,0);
    assert.equal(a.y%16,0);
    assert.ok(a.x+a.width<=320);
    for (const b of packed.items) if(a.key!==b.key)
      assert.ok(a.x+a.width+16<=b.x || b.x+b.width+16<=a.x || a.y+a.height+16<=b.y || b.y+b.height+16<=a.y);
  }
});
