import { afterEach, expect, it, vi } from 'vitest'
import type * as ui from '@openatelier/frontend-ui-base'
import { confirm, menu, toast } from '@openatelier/frontend-ui-base'
import { cardActions, type Stage } from '../src/actions.ts'
import { addCard, geometry } from '../src/model.ts'
import { createCanvas } from '../src/records.ts'
import { isConsistent } from './consistent.ts'
import { createViews } from '../src/views.ts'
import type { CanvasOptions } from '../src/types.ts'

vi.mock('@openatelier/frontend-ui-base', async original => ({
  ...await original<typeof ui>(),
  confirm: vi.fn(async () => false), toast: vi.fn(), menu: vi.fn(),
}))

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function fixture() {
  const area = { width: 800, height: 500 }
  let canvas = createCanvas('Test')
  const geo = () => geometry(canvas, area)
  const tab = { kind: 'oa:sample', id: 'work', state: { progress: 7 } } as const
  canvas = addCard(canvas, geo(), tab, undefined, { x: 5000, y: 5000 })
  const card = canvas.cards[0]!
  const unfinished = vi.fn(() => ['work is busy'])
  const options: CanvasOptions = {
    canvas, unfinished, change(next) { canvas = next }, history: vi.fn(), mount: vi.fn(),
  }
  const element = { getBoundingClientRect: () => ({ left: 0, top: 0 }) } as HTMLElement
  const views = createViews(element, options, {
    action: vi.fn(), change: vi.fn(), closeSelf: vi.fn(), open: vi.fn(), invalidate: vi.fn(), enter: vi.fn(),
  })
  const stage: Stage = { element, options, views, geo, current: () => canvas, commit: options.change, reveal: vi.fn(), enter: vi.fn() }
  const actions = cardActions(stage, vi.fn(), () => false)
  return { actions, stage, card, tab, unfinished }
}

function itemsFor(actions: ReturnType<typeof cardActions>, cardId: string, tabId?: string) {
  class Target {
    closest(selector: string) {
      if (selector === '[data-oa-card]') return { dataset: { oaCard: cardId } }
      if (selector === '[data-tab]') return { dataset: { tab: tabId } }
      return null
    }
  }
  vi.stubGlobal('Element', Target)
  const event = new Event('contextmenu')
  Object.defineProperty(event, 'target', { value: new Target() })
  actions.context(event as MouseEvent)
  return vi.mocked(menu).mock.calls.at(-1)![0].items
}

it('the copy menu inserts a distinct selected tab with the same independent state', () => {
  const { actions, stage, card, tab } = fixture()
  const items = itemsFor(actions, card.id, tab.id)
  items.find(item => item?.label === '复制页签')!.run!()
  const current = stage.current().cards[0]!
  expect(current.tabs).toHaveLength(2)
  const copy = current.tabs[1]!
  expect(copy.id).not.toBe(tab.id)
  expect(current.selected).toBe(copy.id)
  expect(copy.state).toEqual(tab.state)
  expect(copy.state).not.toBe(tab.state)
  expect(isConsistent(stage.current())).toBe(true)
})

it('closing an off-screen card asks its model without mounting a view, and cancellation preserves the card', async () => {
  const { stage, actions, card, tab, unfinished } = fixture()
  stage.views.render(stage.current(), stage.geo())
  expect(stage.views.frames.size).toBe(0)
  expect(stage.options.mount).not.toHaveBeenCalled()
  actions.action(card.id, 'closeCard')
  await Promise.resolve()
  expect(unfinished).toHaveBeenCalledExactlyOnceWith(tab)
  expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: 'work is busy' }))
  expect(stage.current().cards).toEqual([card])
  expect(stage.current().closed).toEqual([])
})

it('self-closing the last tab removes the card without a prompt or undo toast', () => {
  const { stage, actions, card, tab, unfinished } = fixture()
  actions.closeSelf(card, tab.id)
  expect(stage.current().cards).toEqual([])
  expect(stage.current().focus).toBeUndefined()
  expect(unfinished).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
  expect(toast).not.toHaveBeenCalled()
})

it('a visible tab leaving the retained area receives onHide once before disposal', () => {
  const { stage, tab } = fixture()
  const events: string[] = []
  stage.views.views.set(tab.id, {
    kind: tab.kind, shown: true, body: { remove() {} } as HTMLElement,
    instance: { onHide() { events.push('hide') }, dispose() { events.push('dispose') } },
  })
  stage.views.render(stage.current(), stage.geo())
  stage.views.render(stage.current(), stage.geo())
  expect(events).toEqual(['hide', 'dispose'])
})

function threeTabs() {
  vi.useFakeTimers()
  const trial = fixture()
  const { stage, card, tab, unfinished } = trial
  unfinished.mockReturnValue([])
  const tabs = [tab, { ...tab, id: 'middle', state: { progress: 8 } }, { ...tab, id: 'last', state: { progress: 9 } }]
  stage.commit({ ...stage.current(), cards: [{ ...card, tabs, selected: 'middle' }] })
  return { ...trial, tabs }
}

it('three successive closes can be undone in reverse order with the original positions, ids and state', () => {
  const { stage, actions, card, tabs } = threeTabs()
  for (const left of [2, 1, 0]) {
    actions.action(card.id, 'closeTab')
    expect(stage.current().cards[0]?.tabs.length ?? 0).toBe(left)
  }
  expect(stage.current().cards).toEqual([])
  const messages = vi.mocked(toast).mock.calls
  expect(messages.map(call => [call[1]?.label, call[2]])).toEqual(Array(3).fill(['撤销', 6000]))
  for (const [, action] of messages.toReversed()) action!.run()
  expect(stage.current().cards[0]?.tabs).toEqual(tabs)
  expect(stage.current().cards[0]?.selected).toBe('middle')
  expect(isConsistent(stage.current())).toBe(true)
})

it('undo reveals an already reopened tab instead of duplicating it', () => {
  const { stage, actions, card, tabs } = threeTabs()
  actions.action(card.id, 'closeTab')
  const next = addCard(stage.current(), stage.geo(), tabs[1]!)
  stage.commit(next)
  vi.mocked(toast).mock.calls[0]![1]!.run()
  expect(stage.reveal).toHaveBeenCalledWith(next.focus, 'middle')
  expect(stage.current().cards.flatMap(c => c.tabs).filter(t => t.id === 'middle')).toHaveLength(1)
})

it('undo creates a separate card when the original card was closed', () => {
  const { stage, actions, card, tabs } = threeTabs()
  actions.action(card.id, 'closeTab')
  actions.action(card.id, 'closeCard')
  vi.mocked(toast).mock.calls[0]![1]!.run()
  expect(stage.current().cards.map(c => c.tabs)).toEqual([[tabs[1]]])
  expect(stage.current().closed[0]?.tabs).toEqual([tabs[0], tabs[2]])
  expect(isConsistent(stage.current())).toBe(true)
})

it('every menu item has an icon and none ends in its keys, whatever the card', () => {
  const { stage, actions, card } = threeTabs()
  const linked = cardActions(stage, vi.fn(), () => true)
  const check = (tab?: string) => {
    for (const item of [...itemsFor(actions, card.id, tab), ...itemsFor(linked, card.id, tab)]) {
      if (!item || item.heading) continue
      expect(item.icon, item.label).toBeTruthy()
      expect(item.shortcut, item.label).toBeUndefined()
    }
  }
  check()
  check('middle')
  actions.action(card.id, 'collapse')
  check('middle')
  for (const name of ['pin', 'pin', 'maximize'] as const) {
    actions.action(card.id, name)
    check()
    check('middle')
  }
})

it('rejecting a card close or tab close never offers undo for a change that was not saved', () => {
  const { stage, card } = threeTabs()
  const reject = vi.fn()
  const actions = cardActions({ ...stage, commit: reject }, vi.fn(), () => false)
  actions.action(card.id, 'closeCard')
  actions.action(card.id, 'closeTab')
  expect(reject).toHaveBeenCalledTimes(2)
  expect(toast).not.toHaveBeenCalled()
  expect(stage.current().cards[0]?.tabs).toHaveLength(3)
  expect(stage.current().closed).toEqual([])
})

it('every drag ends once, and neither a late drop nor a closed tab ends the drag that follows', () => {
  const { stage: { views }, tab } = fixture()
  const events: string[] = []
  function show(id: string) {
    views.views.set(id, {
      kind: tab.kind, shown: true, body: { remove() {} } as HTMLElement,
      instance: { onDragStart() { events.push(id + ' start') }, onDragEnd() { events.push(id + ' end') }, dispose() {} },
    })
  }
  show('first')
  show('second')
  const first = views.startDrag('first')
  first()
  first()
  const settling = views.startDrag('first')
  const second = views.startDrag('second')
  settling()
  second()
  expect(events).toEqual(['first start', 'first end', 'first start', 'first end', 'second start', 'second end'])
  const closed = views.startDrag('second')
  views.views.delete('second')
  closed()
  expect(events).toHaveLength(7)
})

it('a stale undo reopens the newer closed card instead of duplicating its tab in the original card', () => {
  vi.useFakeTimers()
  const { actions, stage, card, tab, unfinished } = fixture()
  unfinished.mockReturnValue([])
  const term = { ...tab, id: 'term' }
  stage.commit({ ...stage.current(), cards: [{ ...card, tabs: [tab, term], selected: term.id }] })
  actions.action(card.id, 'closeTab')
  const newer = { ...term, state: { progress: 19 } }
  const next = addCard(stage.current(), stage.geo(), newer)
  stage.commit(next)
  actions.action(next.focus!, 'closeCard')
  expect(vi.mocked(toast).mock.calls).toHaveLength(2)
  vi.mocked(toast).mock.calls[0]![1]!.run()
  const restored = JSON.parse(JSON.stringify(stage.current()))
  expect(isConsistent(restored)).toBe(true)
  expect(restored.closed).toEqual([])
  expect(restored.cards.map((item: typeof card) => item.tabs)).toEqual([[tab], [newer]])
  expect(restored.focus).toBe(next.focus)
  expect(stage.reveal).toHaveBeenCalledWith(next.focus, term.id)
})
