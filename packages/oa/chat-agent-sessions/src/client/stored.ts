/** What this browser remembers per conversation across a reload. */

/**
 * Read a stored map.
 * @param key - name it was stored under.
 * @returns its entries, none when there are none or they cannot be read.
 */
export function storedMap<K, V>(key: string): Map<K, V> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return new Map(Array.isArray(stored) ? stored as [K, V][] : [])
  } catch (error) {
    console.warn(`[agent-sessions] ${key} could not be read`, error)
    return new Map()
  }
}

/**
 * Store a map in place of what the key held.
 * @param key - name to store it under.
 * @param entries - what to remember.
 */
export function storeMap(key: string, entries: ReadonlyMap<unknown, unknown>): void {
  if (entries.size === 0) localStorage.removeItem(key)
  else localStorage.setItem(key, JSON.stringify([...entries]))
}
