/** Test double for `ctx.uiSession.sessionStatus` that scripts the status table and reading readiness. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { vi } from 'vitest'

/**
 * Provide `uiSession` and its `sessionStatus` child with an empty table and synchronized reading.
 * @param ctx - bench root Context.
 * @returns the scripted table, readiness, and mark command.
 */
export function provideSessionStatus(ctx: Context, surfaces?: { readonly commandTarget: ObservableSnapshot<SessionId | undefined> }) {
  const table = createSnapshotStore<SessionStatusSnapshot>(new Map())
  const readingReady = createSnapshotStore(true)
  const mark = vi.fn<(sessionId: SessionId, unread: boolean) => Promise<void>>(
    () => Promise.reject(new Error('reading mark not stubbed')),
  )
  const sessionStatus = {
    getSnapshot: () => table.getSnapshot(),
    subscribe: (listener: () => void) => table.subscribe(listener),
    readingReady,
    mark,
  }
  ctx.provide('uiSession', { sessionStatus, surfaces } as never)
  ctx.provide('uiSession.sessionStatus', sessionStatus as never)
  const setUnread = (sessionId: SessionId, unread: boolean): void => {
    table.set(new Map([[sessionId, {
      running: false, pendingInteraction: undefined, completionUnread: unread, completionFailed: false,
    }]]))
  }
  return { table, readingReady, mark, setUnread }
}

/**
 * The command target when the full page is the only surface: the `mainView` Session unless another main panel
 * covers it. Commands read it per keystroke, so it is read on demand and never notifies.
 * @param readList - the bench's current Session list.
 * @param coveredByPanel - whether another main panel hides the full page.
 * @returns the command-target source `ctx.uiSession.surfaces.commandTarget` would publish.
 */
export function fullPageCommandTarget(
  readList: () => SessionListState,
  coveredByPanel: () => boolean = () => false,
): ObservableSnapshot<SessionId | undefined> {
  return {
    getSnapshot: () => coveredByPanel()
      ? undefined
      : Object.values(readList().byId).find(row => (row.retainedBy.mainView ?? 0) > 0)?.id,
    subscribe: () => () => {},
  }
}
