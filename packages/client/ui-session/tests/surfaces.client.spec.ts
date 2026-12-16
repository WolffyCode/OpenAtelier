// @vitest-environment jsdom
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionSurfaceRegistry } from '../src/client/surfaces.ts'

const X = 'session-x' as SessionId
const Y = 'session-y' as SessionId
const MAIN = 'session-main' as SessionId

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})

/** One surface root with a focusable composer and a drop receiver inside, attached to the document. */
function surfaceElement(parent: Element = document.body) {
  const root = document.createElement('section')
  const composer = document.createElement('textarea')
  const receiver = document.createElement('span')
  root.append(composer, receiver)
  parent.append(root)
  return { root, composer, receiver }
}

function bench() {
  const surfaces = new SessionSurfaceRegistry()
  cleanups.push(surfaces.install(document))
  const add = (sessionId: SessionId, kind: 'main' | 'embedded', options: {
    screen?: boolean
    read?: boolean
    instance?: string
    parent?: Element
  } = {}) => {
    const element = surfaceElement(options.parent)
    const onScreen = createSnapshotStore(options.screen ?? true)
    const viewed = createSnapshotStore(options.read ?? options.screen ?? true)
    const dispose = surfaces.register({
      sessionId, element: element.root, kind, onScreen, viewed,
      ...(options.instance === undefined ? {} : { instance: options.instance }),
    })
    cleanups.push(dispose)
    return { ...element, onScreen, viewed, dispose }
  }
  const owner = () => {
    const commandInstance = createSnapshotStore<string | undefined>(undefined)
    const dispose = surfaces.registerFocusOwner({ commandInstance })
    cleanups.push(dispose)
    return { commandInstance, dispose }
  }
  const press = (element: Element): void => { element.dispatchEvent(new Event('pointerdown', { bubbles: true })) }
  const outside = document.createElement('input')
  document.body.append(outside)
  return { surfaces, add, owner, press, outside, target: () => surfaces.commandTarget.getSnapshot() }
}

describe('command target without a focus owner', () => {
  it('stays on the surface holding keyboard focus even when it leaves the screen', () => {
    const b = bench()
    const x = b.add(X, 'embedded')
    const y = b.add(Y, 'embedded')
    y.composer.focus()
    x.composer.focus()
    x.onScreen.set(false)
    x.viewed.set(false)
    expect(b.target()).toBe(X)
  })

  it('keeps the surface acted in last while it is on screen and never moves to another one', async () => {
    const b = bench()
    const x = b.add(X, 'embedded')
    b.add(Y, 'embedded')
    x.composer.focus()
    b.outside.focus()
    await Promise.resolve()
    expect(b.target()).toBe(X)
    x.onScreen.set(false)
    expect(b.target()).toBeUndefined()
  })

  it('does not use the reading thresholds: a pressed surface that is not viewed is still the target', () => {
    const b = bench()
    const x = b.add(X, 'embedded', { read: false })
    b.press(x.root)
    expect(b.target()).toBe(X)
    expect(b.surfaces.viewing.getSnapshot().has(X)).toBe(false)
  })

  it('defaults to an on-screen full page until a surface is acted in, and again after that surface goes away', () => {
    const b = bench()
    const x = b.add(X, 'embedded')
    b.add(MAIN, 'main')
    expect(b.target()).toBe(MAIN)
    b.press(x.root)
    expect(b.target()).toBe(X)
    x.dispose()
    expect(b.target()).toBe(MAIN)
  })

  it('has no target where nothing was acted in and no full page exists', () => {
    const b = bench()
    b.add(X, 'embedded')
    b.add(Y, 'embedded')
    expect(b.target()).toBeUndefined()
  })
})

describe('command target with a focus owner', () => {
  it('follows the owner instance, not keyboard focus, so a selected card is the target before its composer has focus', () => {
    const b = bench()
    const a = b.add(X, 'embedded', { instance: 'component-a' })
    b.add(Y, 'embedded', { instance: 'component-b' })
    const owner = b.owner()
    a.composer.focus()
    owner.commandInstance.set('component-a')
    expect(b.target()).toBe(X)
    // The user selects card B from a list: the canvas moves its focused component while the keyboard is still in A.
    owner.commandInstance.set('component-b')
    expect(document.activeElement).toBe(a.composer)
    expect(b.target()).toBe(Y)
  })

  it('has no target while the owner names no instance or an instance without a surface', () => {
    const b = bench()
    const a = b.add(X, 'embedded', { instance: 'component-a' })
    const owner = b.owner()
    a.composer.focus()
    b.press(a.root)
    expect(b.target()).toBeUndefined()
    owner.commandInstance.set('component-without-surface')
    expect(b.target()).toBeUndefined()
  })

  it('ignores the full-page default and the last pressed surface', () => {
    const b = bench()
    b.add(MAIN, 'main')
    const x = b.add(X, 'embedded', { instance: 'component-x' })
    b.owner()
    b.press(x.root)
    expect(b.target()).toBeUndefined()
  })

  it('returns to the fallback rule once the owner is disposed, and its disposer is idempotent', () => {
    const b = bench()
    b.add(MAIN, 'main')
    const owner = b.owner()
    expect(b.target()).toBeUndefined()
    owner.dispose()
    owner.dispose()
    expect(b.target()).toBe(MAIN)
  })

  it('rejects a second owner', () => {
    const b = bench()
    b.owner()
    expect(() => b.surfaces.registerFocusOwner({ commandInstance: createSnapshotStore<string | undefined>(undefined) }))
      .toThrow('a focus owner is already registered')
  })

  it('notifies command target listeners only when the target changes', () => {
    const b = bench()
    b.add(X, 'embedded', { instance: 'component-x' })
    const owner = b.owner()
    const listener = vi.fn()
    cleanups.push(b.surfaces.commandTarget.subscribe(listener))
    owner.commandInstance.set('component-x')
    owner.commandInstance.set('component-x')
    expect(listener).toHaveBeenCalledOnce()
  })
})

describe('viewing and shown', () => {
  it('counts only viewed surfaces as read and every registered surface as shown', () => {
    const b = bench()
    b.add(X, 'embedded', { read: true })
    const y = b.add(Y, 'embedded', { screen: false })
    expect([...b.surfaces.viewing.getSnapshot()]).toEqual([X])
    expect([...b.surfaces.shown.getSnapshot()].sort()).toEqual([X, Y].sort())
    y.dispose()
    expect([...b.surfaces.shown.getSnapshot()]).toEqual([X])
  })

  it('keeps one shown Session while a second surface of it goes away', () => {
    const b = bench()
    b.add(X, 'main')
    const embedded = b.add(X, 'embedded')
    embedded.dispose()
    expect([...b.surfaces.shown.getSnapshot()]).toEqual([X])
  })
})

describe('drop ownership', () => {
  it('gives a drop to the receiver of the surface under it only', () => {
    const b = bench()
    const x = b.add(X, 'embedded')
    const y = b.add(Y, 'embedded')
    expect(b.surfaces.claimsDrop(x.composer, x.receiver)).toBe(true)
    expect(b.surfaces.claimsDrop(x.composer, y.receiver)).toBe(false)
    expect(b.surfaces.surfaceAt(x.composer)).toBe(X)
  })

  it('gives a drop on one Session shown twice only to the occurrence under it', () => {
    const b = bench()
    const main = b.add(X, 'main')
    const embedded = b.add(X, 'embedded')
    expect(b.surfaces.claimsDrop(embedded.composer, embedded.receiver)).toBe(true)
    expect(b.surfaces.claimsDrop(embedded.composer, main.receiver)).toBe(false)
  })

  it('resolves nested surfaces to the innermost one', () => {
    const b = bench()
    const outer = b.add(MAIN, 'main')
    const inner = b.add(X, 'embedded', { parent: outer.root })
    expect(b.surfaces.surfaceAt(inner.composer)).toBe(X)
    expect(b.surfaces.claimsDrop(inner.composer, inner.receiver)).toBe(true)
    expect(b.surfaces.claimsDrop(inner.composer, outer.receiver)).toBe(false)
  })

  it('gives a drop outside every surface only to an on-screen full page without a focus owner', () => {
    const b = bench()
    const main = b.add(MAIN, 'main')
    const x = b.add(X, 'embedded')
    expect(b.surfaces.claimsDrop(b.outside, main.receiver)).toBe(true)
    expect(b.surfaces.claimsDrop(b.outside, x.receiver)).toBe(false)
    main.onScreen.set(false)
    expect(b.surfaces.claimsDrop(b.outside, main.receiver)).toBe(false)
  })

  it('gives a drop outside every surface to nobody under a focus owner', () => {
    const b = bench()
    const main = b.add(MAIN, 'main')
    b.owner()
    expect(b.surfaces.claimsDrop(b.outside, main.receiver)).toBe(false)
  })

  it('refuses a receiver that is not inside any surface', () => {
    const b = bench()
    b.add(X, 'embedded')
    const stray = document.createElement('span')
    document.body.append(stray)
    expect(b.surfaces.claimsDrop(b.outside, stray)).toBe(false)
  })
})
