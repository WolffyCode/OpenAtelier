import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ComposerBlockRegistry } from '../src/client/input/blocks.ts'

const SESSION = 'blocked-session' as SessionId

describe('ComposerBlockRegistry', () => {
  it('republishes only when the copy or what it locks changes', () => {
    const changed = vi.fn()
    const registry = new ComposerBlockRegistry(changed)
    const listener = vi.fn()
    const store = registry.storeFor(SESSION)
    store.subscribe(listener)

    registry.set(SESSION, { reason: 'select a model first' })
    expect(store.getSnapshot()).toEqual({ reason: 'select a model first' })
    expect(listener).toHaveBeenCalledTimes(1)

    // Identical copy: no publication at all.
    registry.set(SESSION, { reason: 'select a model first' })
    expect(listener).toHaveBeenCalledTimes(1)

    // The same words for a draft that can be typed in.
    registry.set(SESSION, { reason: 'select a model first', acceptsText: true })
    expect(listener).toHaveBeenCalledTimes(2)

    registry.set(SESSION, undefined)
    expect(store.getSnapshot()).toBeUndefined()
    expect(changed.mock.calls).toEqual([[SESSION], [SESSION], [SESSION]])

    registry.forget(SESSION)
    expect(registry.storeFor(SESSION).getSnapshot()).toBeUndefined()
  })
})
