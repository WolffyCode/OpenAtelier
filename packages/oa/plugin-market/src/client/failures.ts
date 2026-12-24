/** Watches whether the browser parts of installed plugins start, and tells of those that do not even on a second try. @module */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

/** The page's plugins, as far as their failures go. */
export interface PageEntries {
  readonly state: HostObservable<{
    readonly syncing: boolean
    readonly failures: readonly { readonly id: string; readonly message: string }[]
  }>
  /** Load the failed ones again. */
  retry(): Promise<void>
}

/** A running watch. */
export interface FailureWatch {
  /** @param ids - the plugins that are turned on. */
  expect(ids: readonly string[]): void
  readonly release: () => void
}

/**
 * Watch the page's plugins. One that fails is tried once more first, as a connection that broke while its code was loading
 * looks the same.
 * @param entries - the page's plugins.
 * @param report - tells the Host about one that does not start.
 * @returns the watch.
 */
export function followFailures(entries: PageEntries, report: (id: string, message: string) => Promise<void>): FailureWatch {
  let expected: ReadonlySet<string> = new Set()
  const retried = new Set<string>()
  const reported = new Set<string>()
  const look = (): void => {
    const { syncing, failures } = entries.state.getSnapshot()
    if (syncing) return
    const failing = failures.filter(({ id }) => expected.has(id))
    const isNew = failing.some(({ id }) => !retried.has(id))
    if (isNew) {
      for (const { id } of failing) retried.add(id)
      entries.retry().then(look, (error: unknown) => { console.error('plugin-market: loading plugins again failed', error) })
      return
    }
    for (const { id, message } of failing) {
      if (reported.has(id)) continue
      reported.add(id)
      report(id, message).catch((error: unknown) => { console.error(`plugin-market: the Host was not told that ${id} fails`, error) })
    }
  }
  const release = entries.state.subscribe(look)
  return {
    expect(ids) {
      expected = new Set(ids)
      // Turned off, removed or replaced meanwhile: the next failure is a new one.
      for (const id of [...retried]) {
        if (expected.has(id)) continue
        retried.delete(id)
        reported.delete(id)
      }
      look()
    },
    release,
  }
}
