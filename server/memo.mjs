// A short-lived memory for answers that are expensive to work out and fine to reuse for a few seconds.
/**
 * Returns the remembered answer for `key` if it is younger than `ttlMs`, otherwise works it out with `make()` and remembers that.
 * `make` may return a promise: a promise that fails is forgotten at once, so an error is never served again.
 * A `ttlMs` of 0 turns remembering off. Old answers are swept out when the map grows past `max`.
 */
export function remember(map, key, ttlMs, make, { now = Date.now, max = 500 } = {}) {
  if (!(ttlMs > 0)) return make()
  const hit = map.get(key)
  if (hit && now() - hit.at < ttlMs) return hit.value
  const value = make()
  map.set(key, { at: now(), value })
  if (map.size > max) for (const [k, v] of map) if (now() - v.at >= ttlMs) map.delete(k)
  if (value && typeof value.catch === 'function') value.catch(() => { if (map.get(key)?.value === value) map.delete(key) })
  return value
}
