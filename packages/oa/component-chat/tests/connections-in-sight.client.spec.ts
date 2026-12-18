/** When the history connections of the conversation tabs in sight are made and let go (负责人 12-19). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionReference, SessionTarget } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { CanvasId, CardId, ComponentId } from '@openatelier/canvas/client/contract'
import { ConnectionsInSight, KEPT_AFTER_LEAVING_MS, type HeldConversation } from '../src/client/connections-in-sight.ts'

const card = (id: string) => brandString<CardId>(id)
const canvas = (id: string) => brandString<CanvasId>(id)
const tabOf = (component: string, cardId: string, session = component, canvasId = 'first'): HeldConversation => ({
  componentId: brandString<ComponentId>(component), cardId: card(cardId), canvasId: canvas(canvasId),
  sessionId: brandString<SessionId>(session), target: brandString<SessionId>(session),
})

/** The connections over a set of tabs, a view and a canvas the test moves, counting what is connected by Session. */
function connectionsOver(initial: readonly HeldConversation[]) {
  let tabs = initial
  const visible = createSnapshotStore<ReadonlySet<CardId>>(new Set())
  const currentCanvas = createSnapshotStore(canvas('first'))
  const connected = new Map<string, number>()
  const made: string[] = []
  const connect = (target: SessionTarget): SessionReference => {
    // The tabs here show Sessions by their id alone, never a subagent's address.
    const id = typeof target === 'string' ? target : target.childSessionId
    made.push(id)
    connected.set(id, (connected.get(id) ?? 0) + 1)
    let isReleased = false
    return {
      release: () => {
        if (isReleased) return
        isReleased = true
        connected.set(id, (connected.get(id) ?? 0) - 1)
      },
    } as SessionReference
  }
  const connections = new ConnectionsInSight({ tabs: () => tabs, visible, currentCanvas, connect })
  const stop = connections.watch()
  return {
    connections, visible, currentCanvas, made, stop,
    connectedTo: (session: string) => connected.get(session) ?? 0,
    setTabs: (next: readonly HeldConversation[]) => {
      tabs = next
      connections.reconcile()
    },
    show: (...cards: string[]) => { visible.set(new Set(cards.map(card))) },
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the history connections of the conversation tabs in sight', () => {
  it('connects every tab of a card in sight, the ones it does not show too, and none of a card out of sight', () => {
    const view = connectionsOver([tabOf('a', 'one'), tabOf('b', 'one'), tabOf('c', 'two')])
    view.show('one')
    expect([view.connectedTo('a'), view.connectedTo('b'), view.connectedTo('c')]).toEqual([1, 1, 0])
  })

  it('lets a tab go a while after its card left the view, not at once', () => {
    const view = connectionsOver([tabOf('a', 'one')])
    view.show('one')
    view.show()
    vi.advanceTimersByTime(KEPT_AFTER_LEAVING_MS - 1)
    expect(view.connectedTo('a')).toBe(1)
    vi.advanceTimersByTime(1)
    expect(view.connectedTo('a')).toBe(0)
  })

  it('keeps one connection through a card going in and out of the view, dragged along its edge', () => {
    const view = connectionsOver([tabOf('a', 'one')])
    for (let pass = 0; pass < 5; pass += 1) {
      view.show('one')
      vi.advanceTimersByTime(KEPT_AFTER_LEAVING_MS / 2)
      view.show()
      vi.advanceTimersByTime(KEPT_AFTER_LEAVING_MS / 2)
    }
    expect(view.made).toEqual(['a'])
    expect(view.connectedTo('a')).toBe(1)
    vi.advanceTimersByTime(KEPT_AFTER_LEAVING_MS)
    expect(view.connectedTo('a')).toBe(0)
  })

  it('lets a closed tab go at once', () => {
    const view = connectionsOver([tabOf('a', 'one'), tabOf('b', 'one')])
    view.show('one')
    view.setTabs([tabOf('b', 'one')])
    expect([view.connectedTo('a'), view.connectedTo('b')]).toEqual([0, 1])
  })

  it('lets every tab of a closed card go at once, though the view has not caught up', () => {
    const view = connectionsOver([tabOf('a', 'one'), tabOf('b', 'one')])
    view.show('one')
    view.setTabs([])
    expect([view.connectedTo('a'), view.connectedTo('b')]).toEqual([0, 0])
  })

  it('lets the tabs of the canvas left go at once, whichever comes first: the view or the canvas shown', () => {
    for (const viewFirst of [true, false]) {
      const view = connectionsOver([tabOf('a', 'one'), tabOf('z', 'other', 'z', 'second')])
      view.show('one')
      if (viewFirst) view.show('other')
      view.currentCanvas.set(canvas('second'))
      if (!viewFirst) view.show('other')
      expect([view.connectedTo('a'), view.connectedTo('z')], `view first: ${String(viewFirst)}`).toEqual([0, 1])
      view.stop()
    }
  })

  it('connects the new Session of a tab that shows another, and lets the old one go', () => {
    const view = connectionsOver([tabOf('a', 'one', 'first')])
    view.show('one')
    view.setTabs([tabOf('a', 'one', 'second')])
    expect([view.connectedTo('first'), view.connectedTo('second')]).toEqual([0, 1])
  })

  it('lets everything go when it stops, a tab on its way out too', () => {
    const view = connectionsOver([tabOf('a', 'one'), tabOf('b', 'two')])
    view.show('one', 'two')
    view.show('one')
    view.stop()
    expect([view.connectedTo('a'), view.connectedTo('b')]).toEqual([0, 0])
    vi.advanceTimersByTime(KEPT_AFTER_LEAVING_MS)
    expect([view.connectedTo('a'), view.connectedTo('b')]).toEqual([0, 0])
  })
})
