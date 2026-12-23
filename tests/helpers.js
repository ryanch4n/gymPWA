// A stand-in for the browser's localStorage. Returns the backing object so tests can look inside.
export function installStorage() {
  const store = {};
  globalThis.localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  return store;
}

// A lift from shorthand: lift('Row', ['2026-01-05', [130, 14], [130, 14]], …)
export function lift(name, ...sessions) {
  return {
    id: name, name, repRange: '',
    sessions: sessions.map(([date, ...sets]) => ({
      date, catId: 'push', note: '', order: 1,
      sets: sets.map(([weight, reps, effort = 0]) => ({ weight, reps, effort }))
    }))
  };
}
