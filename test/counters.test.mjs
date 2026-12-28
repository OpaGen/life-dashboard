import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCounters } from '../public/counters.mjs';

test('rapid clicks stay visible while older dashboard requests complete', async () => {
  const snapshot = { counters: { books: 0, games: 0, films: 0, series: 0 }, counterYear: 2026 };
  const firstResponse = Promise.withResolvers();
  const requests = [];
  const model = createCounters(async (counter, delta) => {
    requests.push({ counter, delta });
    if (requests.length === 1) return firstResponse.promise;
    return { ...snapshot, counters: { ...snapshot.counters, books: 1, films: 1 } };
  }, () => {}, (error) => { throw error; });

  model.accept(snapshot, model.revision);
  const olderRead = model.revision;
  model.change('books', 1);
  model.change('films', 1);
  model.change('games', -1);
  model.accept(snapshot, olderRead);
  assert.deepEqual(model.value.counters, { books: 1, games: 0, films: 1, series: 0 });
  assert.deepEqual(requests, [{ counter: 'books', delta: 1 }]);

  firstResponse.resolve({ ...snapshot, counters: { ...snapshot.counters, books: 1 } });
  await model.settled();
  model.accept(snapshot, olderRead);
  assert.deepEqual(requests, [{ counter: 'books', delta: 1 }, { counter: 'films', delta: 1 }]);
  assert.deepEqual(model.value.counters, { books: 1, games: 0, films: 1, series: 0 });
});
