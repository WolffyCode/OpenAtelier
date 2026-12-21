/**
 * Whether Markdown may load images from other servers by itself. Reading one tells the author of the text that it was
 * read, and what its address carries, so nowhere does so unless the place that shows the text says it may.
 */
import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'

/** The rule for everything a {@link RemoteImagesProvider} holds. */
export interface RemoteImages {
  /** Such images load by themselves; otherwise each waits behind a button until the user presses it. */
  readonly loads: boolean
  /**
   * Names that button.
   * @param host - the server's name and port.
   */
  readonly ask: (host: string) => string
}

const RemoteImagesContext = createContext<RemoteImages>({ loads: false, ask: host => host })

/**
 * Decide it for a whole part of the interface, cards that take over the composer included.
 * @param props - the rule and what it applies to.
 * @returns the children under it.
 */
export function RemoteImagesProvider({ loads, ask, children }: RemoteImages & { readonly children: ReactNode }): ReactNode {
  const rule = useMemo(() => ({ loads, ask }), [loads, ask])
  return <RemoteImagesContext.Provider value={rule}>{children}</RemoteImagesContext.Provider>
}

/**
 * Read the rule that applies here.
 * @returns the nearest one; without any, the user is asked.
 */
export function useRemoteImages(): RemoteImages {
  return useContext(RemoteImagesContext)
}
