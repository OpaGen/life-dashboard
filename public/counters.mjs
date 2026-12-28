export const counterLabels = {
  books: ['Книги', 'прочитано'],
  games: ['Игры', 'сыграно'],
  films: ['Фильмы', 'просмотрено'],
  series: ['Сериалы', 'просмотрено'],
};

export function createCounters(send, onChange, onError) {
  let confirmed = null;
  let revision = 0;
  let currentRequest = null;
  const pending = [];

  function projectedValue() {
    if (!confirmed) return null;
    const counters = {...confirmed.counters};
    for (const {counter, delta} of pending) {
      counters[counter] = Math.max(0, counters[counter] + delta);
    }
    return {counters, counterYear: confirmed.counterYear};
  }

  async function drain() {
    while (pending.length) {
      const {counter, delta} = pending[0];
      try {
        confirmed = await send(counter, delta);
      } catch (error) {
        onError(error);
      }
      pending.shift();
      revision += 1;
      onChange(projectedValue());
    }
    currentRequest = null;
  }

  return {
    get revision() { return revision; },
    get value() { return projectedValue(); },
    settled() { return currentRequest; },
    accept(snapshot, requestRevision) {
      if (pending.length || requestRevision !== revision) return;
      confirmed = snapshot;
      onChange(projectedValue());
    },
    change(counter, delta) {
      const value = projectedValue()?.counters[counter];
      if (value === undefined || (delta < 0 && value === 0)) return;
      pending.push({counter, delta});
      revision += 1;
      onChange(projectedValue());
      currentRequest ??= drain();
    },
  };
}
