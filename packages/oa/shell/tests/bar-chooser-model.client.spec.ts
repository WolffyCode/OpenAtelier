import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { BarArrangement, BarLayout } from '../src/contract.ts'
import { BarArrangementStore } from '../src/client/bar-arrangement.ts'
import { BarChooserModel, lastSpot, trayGroups } from '../src/client/bar-chooser-model.ts'
import { DEFAULT_BAR_LAYOUT, type RegisteredBarButtons } from '../src/client/bar-layout.ts'

function chooser(layout: BarLayout = DEFAULT_BAR_LAYOUT) {
  const currentCanvas = createSnapshotStore('a')
  const arrangement = createSnapshotStore<BarArrangement>({ isHidden: false, layout })
  const bars = new BarArrangementStore(arrangement.getSnapshot())
  const registered = createSnapshotStore<RegisteredBarButtons>(new Map([
    ['chat', 'Chat'], ['settings', 'Settings'], ['notifications', 'Notifications'], ['zoom', 'Zoom'],
  ]))
  const setLayout = vi.fn((next: BarLayout | undefined) => { arrangement.set({ isHidden: false, layout: next }) })
  const release = bars.provide({ ...arrangement, currentCanvas, setLayout, setHidden: vi.fn() })
  const model = new BarChooserModel(bars, registered)
  model.open()
  onTestFinished(() => {
    model.dispose()
    release()
  })
  return { model, registered, currentCanvas, setLayout, bars, release }
}

describe('editing one canvas’s bars', () => {
  it('ignores late drops after switching between identical layouts, even after switching back', () => {
    const { model, currentCanvas, setLayout } = chooser()
    model.begin('settings', 1)
    model.over(1, lastSpot('left'))
    currentCanvas.set('b')
    currentCanvas.set('a')
    model.drop(1)
    expect(setLayout).not.toHaveBeenCalled()
    expect(model.state.getSnapshot().kind).toBe('idle')
  })

  it('cancels a gesture before closing and never rolls back a confirmed placement', () => {
    const { model, setLayout, bars } = chooser()
    model.pick('chat')
    model.placePicked(lastSpot('bottom'))
    model.begin('chat', 1)
    model.escape()
    model.drop(1)
    expect(model.isOpen.getSnapshot()).toBe(true)
    model.escape()
    expect(model.isOpen.getSnapshot()).toBe(false)
    model.begin('chat', 2)
    model.drop(2)
    expect(setLayout).toHaveBeenCalledTimes(1)
    expect(bars.layout.getSnapshot().bottom.end).toEqual(['zoom', 'chat'])
  })

  it('discards stale picks on unloading a plugin or losing the canvas source', () => {
    const { model, registered, release } = chooser()
    model.pick('chat')
    const entries = registered.getSnapshot()
    registered.set(new Map())
    registered.set(entries)
    expect(model.state.getSnapshot().kind).toBe('idle')
    model.begin('chat', 1)
    release()
    expect(model.state.getSnapshot().kind).toBe('idle')
  })

  it('uses the visible insertion point without dropping dormant plugins, then reorders in place', () => {
    const { model, bars, setLayout } = chooser({
      ...DEFAULT_BAR_LAYOUT, right: { start: ['settings', 'absent', 'notifications'], end: [] },
    })
    model.begin('chat', 3)
    model.over(3, { edge: 'right', segment: 'start', index: 1 })
    model.drop(8)
    expect(setLayout).not.toHaveBeenCalled()
    model.drop(3)
    model.drop(3)
    expect(setLayout).toHaveBeenCalledTimes(1)
    expect(bars.layout.getSnapshot().right.start).toEqual(['settings', 'absent', 'chat', 'notifications'])
    model.begin('notifications', 5)
    model.over(5, { edge: 'right', segment: 'start', index: 0 })
    model.drop(5)
    expect(bars.layout.getSnapshot().right.start).toEqual(['notifications', 'settings', 'absent', 'chat'])
  })

  it('drops a tray item outside without writing, removes a placed one, and respects the top split', () => {
    const { model, setLayout, bars } = chooser()
    model.begin('chat', 1)
    model.drop(1)
    expect(setLayout).not.toHaveBeenCalled()
    model.pick('chat')
    model.placePicked(lastSpot('top', 'start'))
    expect(bars.layout.getSnapshot().top).toEqual({ start: ['chat'], end: [] })
    model.begin('chat', 2)
    model.drop(2)
    expect(bars.layout.getSnapshot().top.start).toEqual([])
    model.pick('zoom')
    model.placePicked(lastSpot('left'))
    expect(bars.layout.getSnapshot().left.end).toEqual(['zoom'])
    expect(bars.layout.getSnapshot().bottom.end).toEqual([])
    model.pick('zoom')
    model.removePicked()
    expect(bars.layout.getSnapshot().left.end).toEqual([])
    model.reset()
    expect(setLayout).toHaveBeenLastCalledWith(undefined)
  })

  it('moves focus by geometry, places at the focused end and removes only a focused placement', () => {
    const { model, bars, setLayout } = chooser()
    const tray = { type: 'tray', id: 'chat' } as const
    const left = { type: 'zone', edge: 'top', segment: 'start' } as const
    const right = { type: 'zone', edge: 'top', segment: 'end' } as const
    model.setFocus(tray)
    model.activateFocus()
    model.removeFocused()
    expect(setLayout).not.toHaveBeenCalled()
    model.moveFocus('ArrowUp', [{ cell: right, x: 90, y: 5 }, { cell: left, x: 10, y: 5 }, { cell: tray, x: 10, y: 80 }])
    expect(model.focus.getSnapshot()).toEqual(left)
    model.activateFocus()
    expect(bars.layout.getSnapshot().top.start).toEqual(['chat'])
    model.setFocus({ type: 'placed', id: 'chat' })
    model.activateFocus()
    model.setFocus({ type: 'zone', edge: 'left' })
    model.activateFocus()
    expect(bars.layout.getSnapshot().left.end).toEqual(['chat'])
    model.setFocus({ type: 'placed', id: 'chat' })
    model.removeFocused()
    expect(bars.layout.getSnapshot().left.end).toEqual([])
  })

  it('sorts the system group independently of plugin activation order and hides unregistered groups', () => {
    const ids = ['minimap', 'search', 'sessions']
    const entries = new Map(ids.map(id => [id, id]))
    const descriptions = new Map(ids.map(id => [id, { id, group: 'system' as const, icon: 'general/layout' as const, press: vi.fn() }]))
    expect(trayGroups(entries, descriptions, DEFAULT_BAR_LAYOUT)).toEqual([{ group: 'system', ids: ['sessions', 'search', 'minimap'] }])
  })

  it('keeps placed groups, omits absent plugins and orders kinds as in the grid', () => {
    const entries = new Map([['a', 'A'], ['b', 'B'], ['settings', 'Settings']])
    const description = { icon: 'general/layout', press: vi.fn() } as const
    const groups = () => trayGroups(entries, new Map([
      ['a', { ...description, id: 'a', group: 'cards', order: 1 }],
      ['b', { ...description, id: 'b', group: 'cards', order: 0 }],
      ['settings', { ...description, id: 'settings', group: 'system' }],
    ]), DEFAULT_BAR_LAYOUT)
    expect(groups()).toEqual([{ group: 'cards', ids: ['b', 'a'] }, { group: 'system', ids: [] }])
    entries.set('zoom', 'Zoom')
    expect(groups().at(-1)).toEqual({ group: 'plugins', ids: [] })
  })
})
