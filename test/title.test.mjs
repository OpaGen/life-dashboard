import assert from 'node:assert/strict';
import {test} from 'node:test';

test('title picker contains ten distinct motivational phrases within the title limit', async () => {
  const {motivationalTitles} = await import('../public/title.mjs');
  assert.equal(motivationalTitles.length,10);
  assert.equal(new Set(motivationalTitles).size,10);
  assert.ok(motivationalTitles.every(title=>typeof title === 'string' && title.trim() === title && title.length > 10 && title.length <=120));
});

test('automatic titles follow the chosen interval and keep their phase across reloads', async () => {
  const {titleAt,motivationalTitles} = await import('../public/title.mjs');
  const start = Date.parse('2026-12-28T12:00:00Z');
  const rotation = {intervalSeconds:10,startedAt:new Date(start).toISOString()};
  assert.equal(titleAt('Свой текст',rotation,start),motivationalTitles[0]);
  assert.equal(titleAt('Свой текст',rotation,start+9999),motivationalTitles[0]);
  assert.equal(titleAt('Свой текст',rotation,start+10000),motivationalTitles[1]);
  assert.equal(titleAt('Свой текст',rotation,start+100000),motivationalTitles[0]);
  assert.equal(titleAt('Свой текст',{...rotation,intervalSeconds:0},start+10000),'Свой текст');
  assert.equal(titleAt('Свой текст',{...rotation,startedAt:'invalid'},start),'Свой текст');
});

test('rotation uses the user list in order, including edits and deletions', async () => {
  const {titleAt} = await import('../public/title.mjs');
  const start = Date.parse('2026-12-28T12:00:00Z');
  const rotation = {intervalSeconds:10,startedAt:new Date(start).toISOString()};
  const phrases = ['Моя первая фраза','Моя вторая фраза'];
  assert.equal(titleAt('Мой заголовок',rotation,start,phrases),phrases[0]);
  assert.equal(titleAt('Мой заголовок',rotation,start+10000,phrases),phrases[1]);
  assert.equal(titleAt('Мой заголовок',rotation,start+20000,phrases),phrases[0]);
  assert.equal(titleAt('Мой заголовок',rotation,start+10000,['Осталась одна фраза']),'Осталась одна фраза');
  assert.equal(titleAt('Мой заголовок',rotation,start,[]),'Мой заголовок');
});
