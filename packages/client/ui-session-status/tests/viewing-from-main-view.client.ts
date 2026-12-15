import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/**
 * These tests drive viewing through the main-view retention of a single full page; this derives the set
 * `ctx.uiSession.surfaces.viewing` publishes while that full page is the only, viewed surface.
 * @param list - the test's Session list.
 * @returns the viewed Session set.
 */
export function viewingFromMainView(list: ISessions['list']): HostObservable<ReadonlySet<SessionId>> {
  return {
    getSnapshot: () => new Set(Object.values(list.getSnapshot().byId)
      .filter(row => (row.retainedBy.mainView ?? 0) > 0)
      .map(row => row.id)),
    subscribe: listener => list.subscribe(listener),
  }
}
