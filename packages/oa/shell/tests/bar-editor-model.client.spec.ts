import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { BarButtonInfo, BarEditorSource, BarEditorView, BarLayout } from '../src/contract.ts'
import { BarEditorModel, cellToward, groupIds, type EditorSpot, type FocusBox, type FocusCell } from '../src/client/bar-editor-model.ts'
import { barButtonGroup } from '../src/client/bar-buttons.ts'
import { DEFAULT_BAR_LAYOUT, type RegisteredBarButton, type RegisteredBarButtons } from '../src/client/bar-layout.ts'

const button = (label: string, owner?: string): RegisteredBarButton => ({ label, package: owner })
const last = (edge: EditorSpot['edge'], segment: EditorSpot['segment']): EditorSpot => ({ edge, segment, before: undefined })

function editing(layout: BarLayout = DEFAULT_BAR_LAYOUT) {
  const view = createSnapshotStore<BarEditorView>({ subject: 'a', layout, isHidden: false, name: 'A', color: 'purple', isZoomLocked: false })
  const setLayout = vi.fn((next: BarLayout) => { view.set({ ...view.getSnapshot(), layout: next }) })
  const source: BarEditorSource = {
    getSnapshot: () => view.getSnapshot(), subscribe: listener => view.subscribe(listener), setLayout, openMarket: vi.fn(),
  }
  const registered = createSnapshotStore<RegisteredBarButtons>(new Map(
    ['chat', 'settings', 'notifications', 'zoom'].map(id => [id, button(id)]),
  ))
  const model = new BarEditorModel(source, registered)
  onTestFinished(model.follow())
  return { model, view, registered, setLayout, layout: () => view.getSnapshot().layout }
}

describe('putting icons on the bars', () => {
  it('reaches all eight places, each on its own end', () => {
    const { model, layout } = editing()
    for (const edge of ['top', 'left', 'right', 'bottom'] as const) {
      for (const segment of ['start', 'end'] as const) {
        model.pick('chat')
        model.placePicked(last(edge, segment))
        expect(layout()[edge][segment].at(-1)).toBe('chat')
      }
    }
    expect(Object.values(layout()).flatMap(row => [...row.start, ...row.end]).filter(id => id === 'chat')).toHaveLength(1)
  })

  it('goes before the icon it is let go at, and leaves the ones not drawn in their places', () => {
    const { model, layout, setLayout } = editing({
      ...DEFAULT_BAR_LAYOUT, right: { start: ['settings', 'absent', 'notifications'], end: [] },
    })
    model.begin('chat', 3)
    model.over(3, { edge: 'right', segment: 'start', before: 'notifications' })
    model.drop(8)
    expect(setLayout).not.toHaveBeenCalled()
    model.drop(3)
    model.drop(3)
    expect(setLayout).toHaveBeenCalledOnce()
    expect(layout().right.start).toEqual(['settings', 'absent', 'chat', 'notifications'])
    model.begin('notifications', 5)
    model.over(5, { edge: 'right', segment: 'start', before: 'settings' })
    model.drop(5)
    expect(layout().right.start).toEqual(['notifications', 'settings', 'absent', 'chat'])
  })

  it('takes an icon off when it is let go beside the bars, and writes nothing for one that was on none or did not move', () => {
    const { model, layout, setLayout } = editing()
    model.begin('chat', 1)
    model.drop(1)
    model.pick('zoom')
    model.placePicked(last('bottom', 'end'))
    expect(setLayout).not.toHaveBeenCalled()
    model.begin('zoom', 2)
    model.drop(2)
    expect(layout().bottom.end).toEqual([])
    model.pick('settings')
    model.removePicked()
    model.remove('notifications')
    expect(layout().right.start).toEqual([])
  })

  it('puts back what is picked or dragged on Esc, when another canvas is shown and when its plugin goes', () => {
    const { model, view, registered, setLayout } = editing()
    model.pick('chat')
    model.pick('chat')
    expect(model.gesture.getSnapshot().kind).toBe('idle')
    model.begin('chat', 1)
    model.cancel()
    model.begin('chat', 1)
    model.over(1, last('left', 'end'))
    view.set({ ...view.getSnapshot(), subject: 'b' })
    model.drop(1)
    model.pick('chat')
    registered.set(new Map())
    model.placePicked(last('left', 'end'))
    model.pick('chat')
    expect(model.gesture.getSnapshot().kind).toBe('idle')
    expect(setLayout).not.toHaveBeenCalled()
  })
})

describe('the icons there are', () => {
  const press = vi.fn()
  const kind = (id: string, owner: string | undefined, order: number): [string, BarButtonInfo] =>
    [id, { id, icon: 'g-note', press, cardKind: { package: owner, order } }]
  const buttons = {
    registered: new Map([
      ['minimap', button('m', '@openatelier/canvas')], ['settings', button('s', '@openatelier/settings')],
      ['kind:tree', button('Tree', '@openatelier/canvas')], ['kind:chat', button('Chat', '@openatelier/canvas')],
      ['kind:web', button('Web', '@openatelier/canvas')], ['kind:board', button('Board', '@openatelier/canvas')],
      ['timer', button('Alarm', 'someone-timer')], ['stray', button('Stray')],
    ]),
    descriptions: new Map([
      kind('kind:tree', '@openatelier/component-chat-tree', 1), kind('kind:chat', '@openatelier/component-chat', 0),
      kind('kind:web', '@openatelier/component-browser', 2), kind('kind:board', 'someone-board', 3),
    ]),
  }

  it('tells the software\'s from the user\'s by the package, a card kind by the package that has the kind', () => {
    const groupOf = (id: string) => barButtonGroup(id, buttons)
    expect(['settings', 'kind:chat', 'kind:web', 'kind:board', 'timer', 'stray'].map(groupOf))
      .toEqual(['system', 'system', 'user', 'user', 'user', 'user'])
  })

  it('lists the software\'s card kinds as the grid does, then the built-in ones, and the user\'s by name', () => {
    const nameOf = (id: string) => buttons.registered.get(id)?.label ?? id
    expect(groupIds('system', buttons, nameOf)).toEqual(['kind:chat', 'kind:tree', 'minimap', 'settings'])
    expect(groupIds('user', buttons, nameOf)).toEqual(['timer', 'kind:board', 'stray', 'kind:web'])
  })
})

it('goes with the arrow keys to the nearest cell that way', () => {
  const box = (cell: FocusCell, x: number, y: number): FocusBox => ({ cell, x, y })
  const tray = { type: 'tray', id: 'chat' } as const
  const left = box({ type: 'place', edge: 'top', segment: 'start' }, 10, 5)
  const boxes = [box({ type: 'place', edge: 'top', segment: 'end' }, 90, 5), left, box(tray, 10, 80)]
  expect(cellToward(tray, 'ArrowUp', boxes)).toBe(left)
  expect(cellToward(tray, 'ArrowDown', boxes)).toBeUndefined()
})
