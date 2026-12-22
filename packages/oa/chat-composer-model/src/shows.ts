/** Waiting for what the Host accepted to be told back. */

/** How long that may take. */
const SHOWN_MS = 10_000

/**
 * Wait for a store to show something.
 * @param store - the store.
 * @param test - whether a value is what is waited for.
 * @returns true once it is; false when it takes too long.
 */
export async function shows<T>(
  store: { getSnapshot(): T; subscribe(listener: () => void): () => void }, test: (value: T) => boolean,
): Promise<boolean> {
  if (test(store.getSnapshot())) return true
  const shown = Promise.withResolvers<boolean>()
  const stop = store.subscribe(() => { if (test(store.getSnapshot())) shown.resolve(true) })
  const timer = setTimeout(() => { shown.resolve(false) }, SHOWN_MS)
  try {
    return await shown.promise
  } finally {
    clearTimeout(timer)
    stop()
  }
}
