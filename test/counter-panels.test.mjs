import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mountDashboard} from '../public/dashboard.mjs';

test('each yearly counter is a standalone panel with its own value, controls and year', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {if (original) Object.defineProperty(globalThis, 'document', original); else delete globalThis.document;});
  const element = tag => ({
    tag,children:[],attributes:{},listeners:{},textContent:'',
    append(...children) {this.children.push(...children);},
    setAttribute(key,value) {this.attributes[key]=value;},
    addEventListener(event,fn) {this.listeners[event]=fn;},
  });
  const list = element('div');
  globalThis.document = {createElement:element,querySelector:selector => {assert.equal(selector,'#counter-list'); return list;}};
  const clicks = [];
  const view = mountDashboard(true, (...args) => clicks.push(args));
  assert.deepEqual(list.children.map(p=>p.id), ['books','games','films','series']);
  assert.ok(list.children.every(p=>p.className.includes('panel')));
  const descendants = p => [p,...p.children.flatMap(descendants)];
  view.renderCounters({counterYear:2026,counters:{books:3,games:4,films:5,series:6}});
  for (const [i,panel] of list.children.entries()) {
    const all = descendants(panel);
    assert.equal(all.find(e=>e.id === `${panel.id}-value`).textContent, String(i+3));
    assert.equal(all.find(e=>e.className === 'label year').textContent, '2026');
    assert.equal(all.find(e=>e.className === 'counter-actions').hidden, true);
    assert.ok(all.some(e=>e.tag === 'h2'));
  }
  view.setEditable(true);
  assert.ok(list.children.every(p=>!descendants(p).find(e=>e.className === 'counter-actions').hidden));
  descendants(list.children[0]).find(e=>e.attributes['aria-label'] === 'Увеличить счётчик «Книги»').listeners.click();
  descendants(list.children[2]).find(e=>e.attributes['aria-label'] === 'Уменьшить счётчик «Фильмы»').listeners.click();
  assert.deepEqual(clicks, [['books',1],['films',-1]]);
});
