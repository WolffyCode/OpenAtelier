/** Share metadata requests for the lifetime of a single Session binding. */
const MAX_ACTIVE = 4
const FRESH_MS = 30_000

/** Build a Session-local path lookup with bounded parallelism.
 * @param directory Current working directory.
 * @param stat Checks one candidate in that directory.
 * @param lifetime Cancelled when the Session closes.
 * @returns A stable function shared by all occurrences of a path.
 */
export function fileChecks(
  directory: () => string | undefined,
  stat: (root: string, path: string, signal: AbortSignal) => Promise<boolean>,
  lifetime: AbortSignal,
): (path: string) => Promise<boolean> {
  const cache = new Map<string, Promise<boolean>>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const queue: (() => void)[] = []
  let active = 0
  const pump = () => {
    while (active < MAX_ACTIVE && queue.length) queue.shift()?.()
  }
  lifetime.addEventListener('abort', () => {
    cache.clear()
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    while (queue.length) queue.shift()?.()
  }, { once: true })
  return (path) => {
    const root = directory()
    if (!root || lifetime.aborted) return Promise.resolve(false)
    const key = JSON.stringify([root, path])
    const previous = cache.get(key)
    if (previous) return previous
    const pending = new Promise<boolean>((resolve) => {
      queue.push(() => {
        if (lifetime.aborted) { resolve(false); return }
        active++
        void stat(root, path, lifetime).then(resolve, () => { resolve(false) }).finally(() => {
          active--
          if (lifetime.aborted) return
          const timer = setTimeout(() => {
            cache.delete(key)
            timers.delete(timer)
          }, FRESH_MS)
          timers.add(timer)
          pump()
        })
      })
    })
    cache.set(key, pending)
    pump()
    return pending
  }
}
