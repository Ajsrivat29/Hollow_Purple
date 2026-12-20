import "server-only";

interface Entry<V> {
  value: V;
  expires: number;
}

/**
 * Small in-memory TTL + LRU cache. Google Maps Platform terms allow short-lived
 * caching only, so entries expire after a few minutes and nothing is persisted.
 */
export class TtlCache<V> {
  private map = new Map<string, Entry<V>>();

  constructor(
    private ttlMs: number,
    private maxEntries: number,
  ) {}

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (entry.expires <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh LRU position.
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs = this.ttlMs): void {
    this.map.delete(key);
    this.map.set(key, { value, expires: Date.now() + ttlMs });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  /**
   * Cache the *promise* so concurrent identical requests share one upstream call.
   * Failed calls are evicted so they can be retried.
   */
  wrap<T>(this: TtlCache<Promise<T>>, key: string, fn: () => Promise<T>): Promise<T> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const promise = fn();
    this.set(key, promise);
    promise.catch(() => {
      if (this.map.get(key)?.value === promise) this.delete(key);
    });
    return promise;
  }
}

/** Keep one instance per process, surviving dev hot reloads. */
export function singleton<T>(name: string, create: () => T): T {
  const g = globalThis as unknown as Record<string, T | undefined>;
  const key = `__essexLocal_${name}`;
  g[key] ??= create();
  return g[key] as T;
}
