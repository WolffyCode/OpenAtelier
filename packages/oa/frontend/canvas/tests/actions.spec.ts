import { afterEach, expect, it, vi } from 'vitest'
import type * as ui from '@openatelier/frontend-ui-base'
import { confirm, menu, toast } from '@openatelier/frontend-ui-base'
import { cardActions, type Stage } from '../src/actions.ts'
import { addCard, geometry } from '../src/model.ts'
import { createCanvas, isCanvas } from '../src/records.ts'
import { createViews } from '../src/views.ts'
import type { CanvasOptions } from '../src/types.ts'

vi.mock('@openatelier/frontend-ui-base', async original => ({
  ...await original<typeof ui>(),
  confirm: vi.fn(async () => false), toast: vi.fn(), menu: vi.fn(),
}))

afterEach(() => {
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
    action: vi.fn(), change: vi.fn(), closeSelf: vi.fn(), open: vi.fn(), invalidate: vi.fn(),
  })
  const stage: Stage = { element, options, views, geo, current: () => canvas, commit: options.change, reveal: vi.fn() }
  const actions = cardActions(stage, vi.fn(), () => false)
  return { actions, stage, card, tab, unfinished }
}

it('the copy menu inserts a distinct selected tab with the same independent state', () => {
  const { actions, stage, card, tab } = fixture()
  class Target {
    closest(selector: string) {
      if (selector === '[data-oa-card]') return { dataset: { oaCard: card.id } }
      if (selector === '[data-tab]') return { dataset: { tab: tab.id } }
      return null
    }
  }
  vi.stubGlobal('Element', Target)
  const event = new Event('contextmenu')
  Object.defineProperty(event, 'target', { value: new Target() })
  actions.context(event as MouseEvent)
  const items = vi.mocked(menu).mock.calls[0]![0].items
  items.find(item => item?.label === '复制页签')!.run!()
  const current = stage.current().cards[0]!
  expect(current.tabs).toHaveLength(2)
  const copy = current.tabs[1]!
  expect(copy.id).not.toBe(tab.id)
  expect(current.selected).toBe(copy.id)
  expect(copy.state).toEqual(tab.state)
  expect(copy.state).not.toBe(tab.state)
  expect(isCanvas(stage.current())).toBe(true)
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
