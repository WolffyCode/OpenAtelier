/** A selection in a read-only conversation offers nothing; elsewhere, and for the menu gesture, the others go on. */
import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { TextInteractionDefinition, TextInteractionTrigger } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { READ_ONLY_SELECTION, holdReadOnlySelections } from '../src/client/read-only-selection.tsx'
import type { ReadOnlySessionIds } from '../src/client/read-only-sessions.ts'

const OFFLINE = brandString<SessionId>('offline')
const CONNECTED = brandString<SessionId>('connected')

function held() {
  const readOnly = createSnapshotStore<ReadOnlySessionIds>(new Set([OFFLINE]))
  const registered: TextInteractionDefinition[] = []
  const release = vi.fn()
  const dispose = holdReadOnlySelections({ register: (definition) => { registered.push(definition); return release } }, readOnly)
  const [definition] = registered
  if (definition === undefined) throw new Error('no interaction registered')
  const offer = (sessionId: SessionId, trigger: TextInteractionTrigger = 'selection') => {
    const open = vi.fn()
    const preventDefault = vi.fn()
    definition.onInteraction({ sessionId, trigger, hasSelection: true, readText: () => 'an old reply', open, preventDefault })
    return { isOpened: open.mock.calls.length > 0, isDefaultPrevented: preventDefault.mock.calls.length > 0 }
  }
  return { readOnly, definition, offer, dispose, release }
}

describe('the selection in a read-only conversation', () => {
  it('is taken ahead of the quote, offering nothing, while copying goes on', () => {
    const { definition, offer } = held()
    expect(definition.id).toBe(READ_ONLY_SELECTION)
    expect(definition.priority).toBeLessThan(0)
    expect(offer(OFFLINE)).toEqual({ isOpened: true, isDefaultPrevented: false })
  })

  it('is left to the others where the conversation can be used, and for the menu gesture', () => {
    const { offer } = held()
    expect(offer(CONNECTED).isOpened).toBe(false)
    expect(offer(OFFLINE, 'contextmenu').isOpened).toBe(false)
  })

  it('follows the conversation becoming usable again and read-only again', () => {
    const { readOnly, offer, dispose, release } = held()
    readOnly.set(new Set())
    expect(offer(OFFLINE).isOpened).toBe(false)
    readOnly.set(new Set([CONNECTED]))
    expect(offer(CONNECTED).isOpened).toBe(true)
    dispose()
    expect(release).toHaveBeenCalledOnce()
  })
})
