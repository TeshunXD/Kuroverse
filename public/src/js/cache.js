// Bounded response cache. In-flight requests are shared, including on failure.
const validEntry = (entry, now) => entry && typeof entry === 'object' &&
  Number.isFinite(entry.t) && entry.t <= now && entry.data != null;

function createCache({storage, limit = 80, now = Date.now, prefix = 'kvc:'} = {}) {
  const entries = new Map();
  const pending = new Map();
  function remember(key, entry) {
    entries.delete(key);
    entries.set(key, entry);
    while (entries.size > limit) entries.delete(entries.keys().next().value);
  }
  function read(key) {
    let entry = entries.get(key);
    if (!entry) {
      try { entry = JSON.parse(storage()?.getItem(prefix + key) || 'null'); } catch {}
    }
    if (!validEntry(entry, now())) {
      entries.delete(key);
      return null;
    }
    remember(key, entry);
    return entry;
  }
  async function get(key, loader, ttl) {
    const entry = read(key);
    if (entry && now() - entry.t < ttl) return entry.data;
    if (pending.has(key)) return pending.get(key);
    const task = Promise.resolve().then(loader).then(data => {
      if (data != null) {
        const next = {data, t:now()};
        remember(key, next);
        try {
          const session = storage();
          if (session) {
            const keys = Array.from({length:session.length}, (_, i) => session.key(i)).filter(k => k?.startsWith(prefix) && k !== prefix + key);
            while (keys.length >= limit) session.removeItem(keys.shift());
            session.setItem(prefix + key, JSON.stringify(next));
          }
        } catch {}
      }
      return data;
    });
    pending.set(key, task);
    try { return await task; }
    finally { pending.delete(key); }
  }
  return { get, get size() { return entries.size; } };
}

export { createCache };
