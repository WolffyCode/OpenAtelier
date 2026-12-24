/** Saving what a page sets, and trying again what was not saved. */
import { useCallback, useState } from 'react'

/** What a card saves. */
export interface Saving {
  /** Save something; the promise says whether it was. */
  readonly save: (write: () => Promise<boolean>) => void
  /** Try again what was not saved; undefined while everything is. */
  readonly retry: (() => void) | undefined
}

/**
 * Remember the last thing a card did not save.
 * @returns saving, and trying again.
 */
export function useSaving(): Saving {
  const [failed, setFailed] = useState<{ readonly write: () => Promise<boolean> }>()
  const save = useCallback((write: () => Promise<boolean>): void => {
    void write().then((isSaved) => { setFailed(isSaved ? undefined : { write }) })
  }, [])
  const retry = useCallback((): void => { if (failed !== undefined) save(failed.write) }, [failed, save])
  return { save, retry: failed === undefined ? undefined : retry }
}
