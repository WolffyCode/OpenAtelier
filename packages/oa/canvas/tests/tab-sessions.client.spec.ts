import { brandString } from '@deepseek-ai/dsh-brand'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasId, CardId, ComponentId, ComponentSummary } from '../src/contract.ts'
import { ValueSource } from '../src/client/observable.ts'
import { TabSessions } from '../src/client/tab-sessions.ts'

const KIND = 'openatelier.test-kept'
const canvasA = brandString<CanvasId>('canvas-a')
const canvasB = brandString<CanvasId>('canvas-b')

function tab(id: string, overrides: Partial<ComponentSummary> = {}): ComponentSummary {
  return {
    id: brandString<ComponentId>(id), cardId: brandString<CardId>('card'), kind: KIND, hostId: undefined, state: { ok: true },
    title: id, status: 'open', openedFrom: undefined, ...overrides,
  }
}

function setup(...tabs: ComponentSummary[]) {
  const components = new ValueSource<readonly ComponentSummary[]>(tabs)
  const currentCanvas = new ValueSource(canvasA)
  const trash = new ValueSource<readonly { id: string }[]>([])
  const create = vi.fn((made: ComponentSummary) => made.state === 'broken' ? undefined : { id: made.id, dispose: vi.fn() })
  const sessions = new TabSessions({ canvas: { components, currentCanvas }, trash, kind: KIND, create })
  /** The canvas publishes another canvas's tabs and its id one after the other, in whichever order. */
  const show = (canvasId: CanvasId, shown: readonly ComponentSummary[]): void => {
    currentCanvas.set(canvasId)
    components.set(shown)
  }
  return { components, trash, create, sessions, show }
}

const id = (name: string): ComponentId => brandString<ComponentId>(name)

describe('the sessions of a kind\'s tabs', () => {
  it('begin with a tab, stay the same through changes of the list, and end with it', () => {
    const { components, create, sessions } = setup(tab('a'))
    const session = sessions.get(id('a'))
    expect(session?.id).toBe('a')
    const before = sessions.changes.getSnapshot()
    components.set([tab('a', { title: 'renamed' }), tab('b')])
    expect(sessions.get(id('a'))).toBe(session)
    expect(create).toHaveBeenCalledTimes(2)
    expect(sessions.changes.getSnapshot()).toBe(before + 1)
    components.set([tab('b')])
    expect(session?.dispose).toHaveBeenCalledOnce()
    expect(sessions.get(id('a'))).toBeUndefined()
  })

  it('outlive a visit to another canvas, where they are not to be had', () => {
    const { sessions, show } = setup(tab('a'))
    const session = sessions.get(id('a'))
    show(canvasB, [tab('b')])
    expect(session?.dispose).not.toHaveBeenCalled()
    expect(sessions.get(id('a'))).toBeUndefined()
    show(canvasA, [tab('a')])
    expect(sessions.get(id('a'))).toBe(session)
  })

  it('end when their canvas is deleted from another one', () => {
    const { sessions, show, trash } = setup(tab('a'))
    const session = sessions.get(id('a'))
    show(canvasB, [])
    trash.set([{ id: canvasA }])
    expect(session?.dispose).toHaveBeenCalledOnce()
  })

  it('end with a closed card, which keeps its tabs\' records', () => {
    const { components, sessions } = setup(tab('a'))
    const session = sessions.get(id('a'))
    components.set([tab('a', { status: 'closed' })])
    expect(session?.dispose).toHaveBeenCalledOnce()
    expect(sessions.get(id('a'))).toBeUndefined()
  })

  it('are made for no other kind and no state the kind cannot read', () => {
    const { sessions } = setup(tab('other', { kind: 'openatelier.test-other' }), tab('broken', { state: 'broken' }))
    expect(sessions.get(id('other'))).toBeUndefined()
    expect(sessions.get(id('broken'))).toBeUndefined()
  })

  it('all end with the plugin, which hears of nothing after', () => {
    const { components, create, sessions } = setup(tab('a'))
    const session = sessions.get(id('a'))
    sessions.dispose()
    expect(session?.dispose).toHaveBeenCalledOnce()
    components.set([tab('b')])
    expect(create).toHaveBeenCalledOnce()
  })
})
