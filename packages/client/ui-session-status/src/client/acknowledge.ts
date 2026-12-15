/** Visible viewing acknowledgements over Host reading state. */
import type { Context } from '@deepseek-ai/cordis'
import type { ISessions, SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionReadModel } from './model.ts'

/** Reading follow-up of one viewed Session. */
interface ShownSession {
  readonly sessionId: SessionId
  binding: SessionBinding | undefined
  releaseBinding: () => void
  /** The Session just came into view: the next acknowledgement clears its manual reminder. */
  entered: boolean
  attemptedTurn: number | undefined
}

/**
 * Acknowledge loaded content after a rendering frame for every Session the user is viewing in the visible, focused
 * window. Viewing comes from `ctx.uiSession.surfaces.viewing`, so the full page and every embedded Conversation count.
 * A Session coming into view, including the first one after a page load, clears its manual reminder once its body
 * arrives; window focus and a replaced binding for the same Session preserve it.
 * Without a document there is no view to acknowledge, so nothing is installed.
 * @param ctx - owning Client plugin Context.
 * @param sessions - Session catalog and binding owner.
 * @param reading - shared Host-confirmed reading state.
 * @param viewing - Sessions the user is viewing.
 */
export function installReadingAcknowledgements(
  ctx: Context,
  sessions: Pick<ISessions, 'list' | 'binding'>,
  reading: Pick<SessionReadModel, 'state' | 'acknowledge'>,
  viewing: HostObservable<ReadonlySet<SessionId>>,
): void {
  if (typeof document === 'undefined') return
  const shown = new Map<SessionId, ShownSession>()
  // A write in flight belongs to the Session, not to its time on screen: leaving and returning must not send another.
  const pending = new Map<SessionId, Promise<void>>()
  let frame: number | undefined
  let active = true
  const visible = (): boolean => document.visibilityState === 'visible' && document.hasFocus()
  const schedule = (): void => {
    if (!active || frame !== undefined || !visible()) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      for (const item of shown.values()) acknowledge(item)
    })
  }
  const acknowledge = (item: ShownSession): void => {
    const snapshot = reading.state.getSnapshot()
    const record = snapshot.items[item.sessionId]
    const binding = item.binding
    if (!visible() || !snapshot.ready || binding?.session.getSnapshot().openState !== 'open') return
    if (record === undefined || pending.has(item.sessionId) || item.attemptedTurn === record.completedTurn) return
    const clearing = item.entered
    if (!clearing && record.completedTurn <= record.readTurn) return
    const received = record.completedTurn === 0 || binding.eventSource.getSnapshot().entries.some(({ event }) =>
      (event.type === 'turn/end' && event.data.turn >= record.completedTurn)
      || (event.type === 'turn/start' && event.data.turn > record.completedTurn))
    if (!received) return
    item.attemptedTurn = record.completedTurn
    item.entered = false
    const write = reading.acknowledge(record.sessionId, record.completedTurn, clearing).catch((error: unknown) => {
      console.error('[session-status] Reading acknowledgement could not be confirmed. Reopen the Session to refresh its state:', error)
    }).finally(() => {
      pending.delete(record.sessionId)
      schedule()
    })
    pending.set(record.sessionId, write)
  }
  const settleEntries = (): void => {
    const snapshot = reading.state.getSnapshot()
    if (!snapshot.ready) return
    for (const item of shown.values()) {
      if (item.entered && !snapshot.items[item.sessionId]?.manualUnread) item.entered = false
    }
  }
  const follow = (item: ShownSession): void => {
    const next = sessions.binding(item.sessionId)
    if (next === item.binding) return
    item.releaseBinding()
    item.binding = next
    item.attemptedTurn = undefined
    const releaseSession = next?.session.subscribe(schedule)
    const releaseEvents = next?.eventSource.subscribe(schedule)
    item.releaseBinding = () => {
      releaseSession?.()
      releaseEvents?.()
    }
  }
  const update = (): void => {
    const viewingIds = viewing.getSnapshot()
    for (const [id, item] of shown) {
      if (viewingIds.has(id)) continue
      item.releaseBinding()
      shown.delete(id)
    }
    for (const id of viewingIds) {
      if (shown.has(id)) continue
      shown.set(id, {
        sessionId: id,
        binding: undefined,
        releaseBinding: () => {},
        entered: true,
        attemptedTurn: undefined,
      })
    }
    settleEntries()
    for (const item of shown.values()) follow(item)
    schedule()
  }
  const focus = (): void => {
    for (const item of shown.values()) item.attemptedTurn = undefined
    schedule()
  }
  ctx.effect(() => {
    const releaseList = sessions.list.subscribe(update)
    const releaseViewing = viewing.subscribe(update)
    const releaseReading = reading.state.subscribe(() => {
      settleEntries()
      schedule()
    })
    document.addEventListener('visibilitychange', focus)
    window.addEventListener('focus', focus)
    window.addEventListener('blur', focus)
    update()
    return async () => {
      active = false
      releaseList()
      releaseViewing()
      releaseReading()
      for (const item of shown.values()) item.releaseBinding()
      document.removeEventListener('visibilitychange', focus)
      window.removeEventListener('focus', focus)
      window.removeEventListener('blur', focus)
      if (frame !== undefined) cancelAnimationFrame(frame)
      await Promise.all(pending.values())
    }
  }, 'session-status: visible reading acknowledgement')
}
