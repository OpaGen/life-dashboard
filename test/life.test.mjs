import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateLife, lifeCountries } from '../src/life.mjs';

const today = new Date(2026, 11, 1, 16);

test('invalid, overflowing and future birth dates never produce an age', () => {
  for (const birthDate of ['', '2024-02-30', '2026-12-02', '2026-1-01', '0000-01-01']) {
    assert.equal(estimateLife({ birthDate }, today), null, birthDate);
  }
});

test('current age and full weeks use local calendar dates even without a demographic estimate', () => {
  assert.deepEqual(estimateLife({ birthDate: '2000-12-02' }, today), {
    age: 25,
    weeksLived: 1356,
    remainingYears: null,
    horizonWeeks: null,
    countdownUntil: null,
    dataYear: null,
    sourceUrl: null,
    countryName: null,
  });
  assert.equal(estimateLife({ birthDate: '2000-12-01' }, today).age, 26);
  assert.equal(estimateLife({ birthDate: '2026-12-01' }, today).weeksLived, 0);
});

test('country selector offers distinct localized names for available territories', () => {
  const countries = lifeCountries();
  assert.ok(countries.length >= 190);
  assert.ok(countries.some(({ code, name }) => code === 'RU' && name === 'Россия'));
  assert.ok(countries.some(({ code, name }) => code === 'JP' && name === 'Япония'));
  assert.equal(new Set(countries.map(({ code }) => code)).size, countries.length);
  assert.ok(countries.every(({ code }) => /^[A-Z]{2}$/.test(code)));
});

test('life estimates use the selected age and sex and report the source year', () => {
  const profile = { birthDate: '1986-12-01', country: 'RU' };
  const male = estimateLife({ ...profile, sex: 'male' }, today);
  const female = estimateLife({ ...profile, sex: 'female' }, today);
  const both = estimateLife({ ...profile, sex: 'both' }, today);
  const newborn = estimateLife({ birthDate: '2026-12-01', country: 'RU', sex: 'male' }, today);
  assert.equal(male.age, 40);
  assert.equal(male.dataYear, 2026);
  assert.match(male.sourceUrl, /^https:\/\/population\.un\.org\/wpp\//);
  assert.ok(male.remainingYears > 25 && newborn.remainingYears > 60);
  assert.ok(female.remainingYears > both.remainingYears && both.remainingYears > male.remainingYears);
  assert.ok(male.horizonWeeks > male.weeksLived);
});

test('unknown countries, missing sex and ages past the last row yield no estimate', () => {
  for (const profile of [
    { birthDate: '1986-12-01', country: 'ZZ', sex: 'male' },
    { birthDate: '1986-12-01', country: 'RU' },
    { birthDate: '1886-12-01', country: 'RU', sex: 'female' },
  ]) {
    const result = estimateLife(profile, today);
    assert.ok(result.age > 0);
    assert.equal(result.remainingYears, null);
    assert.equal(result.horizonWeeks, null);
  }
});

test('estimates interpolate the source values at completed ages between table rows', () => {
  const profile = { country: 'RU', sex: 'male' };
  // WPP 2026, Russian Federation, male: e40 = 30.8845 and e45 = 27.0337.
  assert.equal(estimateLife({ ...profile, birthDate: '1986-12-01' }, today).remainingYears, 30.8845);
  assert.ok(Math.abs(estimateLife({ ...profile, birthDate: '1984-12-01' }, today).remainingYears - 29.34418) < 1e-10);
  assert.equal(estimateLife({ ...profile, birthDate: '1926-12-01' }, today).remainingYears, 2.2795);
});
