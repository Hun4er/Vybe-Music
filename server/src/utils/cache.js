/**
 * Creates a bounded in-memory TTL cache with in-flight request deduplication.
 * Failed fetchers are not cached and are cleared from the in-flight map.
 */
export function createTtlCache({
  ttlMs = 600_000,
  maxEntries = 500,
  now = () => Date.now(),
} = {}) {
  const store = new Map();
  const inflight = new Map();

  function evictOverflow() {
    while (store.size > maxEntries) {
      const oldestKey = store.keys().next().value;
      if (oldestKey === undefined) break;
      store.delete(oldestKey);
    }
  }

  function get(key) {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now()) {
      store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  function set(key, value, customTtlMs = ttlMs) {
    if (customTtlMs <= 0) return value;
    if (store.has(key)) store.delete(key);
    store.set(key, { value, expiresAt: now() + customTtlMs });
    evictOverflow();
    return value;
  }

  async function getOrFetch(key, fetcher, customTtlMs = ttlMs) {
    const cached = get(key);
    if (cached !== undefined) return { value: cached, cached: true };
    if (inflight.has(key)) {
      const value = await inflight.get(key);
      return { value, cached: true };
    }
    const promise = (async () => {
      const fresh = await fetcher();
      set(key, fresh, customTtlMs);
      return fresh;
    })();
    inflight.set(key, promise);
    try {
      const value = await promise;
      return { value, cached: false };
    } finally {
      inflight.delete(key);
    }
  }

  return {
    get,
    set,
    getOrFetch,
    delete: (key) => store.delete(key),
    clear: () => {
      store.clear();
      inflight.clear();
    },
    size: () => store.size,
  };
}
