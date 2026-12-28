import assert from 'node:assert/strict';
import {test} from 'node:test';
import {estimateLife} from '../src/life.mjs';

test('statistical countdown deadline is fixed across polling, reloads and midnight', () => {
  const profile = {birthDate:'1986-12-01',country:'RU',sex:'male'};
  const morning = estimateLife(profile, new Date(2026,11,1,8));
  const evening = estimateLife(profile, new Date(2026,11,1,23,59,59));
  const nextDay = estimateLife(profile, new Date(2026,11,2,0,0,1));
  assert.ok(Number.isFinite(Date.parse(morning.countdownUntil)));
  assert.equal(morning.countdownUntil, evening.countdownUntil);
  assert.equal(morning.countdownUntil, nextDay.countdownUntil);
  assert.equal(morning.horizonWeeks, nextDay.horizonWeeks);
  assert.equal(Date.parse(morning.countdownUntil), Math.trunc(new Date(2026,11,1).getTime() + morning.remainingYears * 365.2425 * 86400000));
  assert.equal(estimateLife({birthDate:'1986-12-01'}, new Date(2026,11,1)).countdownUntil, null);
});

test('countdown carries days, hours, minutes and seconds and catches up after a suspended tab', async () => {
  const {splitCountdown} = await import('../public/countdown.mjs');
  const start = Date.parse('2026-12-01T00:00:00Z');
  const until = new Date(start + (2*86400 + 3*3600 + 4*60 + 5)*1000).toISOString();
  assert.deepEqual(splitCountdown(until,start), {days:2,hours:3,minutes:4,seconds:5,totalSeconds:183845});
  assert.deepEqual(splitCountdown(until,start+6000), {days:2,hours:3,minutes:3,seconds:59,totalSeconds:183839});
  assert.equal(splitCountdown(until,start+86400000).days, 1);
  assert.deepEqual(splitCountdown('2026-12-01T00:01:00Z',start+1000), {days:0,hours:0,minutes:0,seconds:59,totalSeconds:59});
});

test('countdown never goes negative and hides missing or invalid estimates', async () => {
  const {splitCountdown} = await import('../public/countdown.mjs');
  assert.deepEqual(splitCountdown('2026-01-01T00:00:00Z',Date.parse('2026-12-01T00:00:00Z')), {days:0,hours:0,minutes:0,seconds:0,totalSeconds:0});
  assert.equal(splitCountdown(null), null);
  assert.equal(splitCountdown('invalid'), null);
  assert.equal(splitCountdown('2026-01-01T00:00:00Z',NaN), null);
});
