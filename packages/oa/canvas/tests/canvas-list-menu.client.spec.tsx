// @vitest-environment jsdom
/** The canvas list's questions and row menu (C7, S13 二、六、八): what is asked, what is said, what each answer does. */
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ContextMenus, ContextMenuTargetMap, MenuAction, MenuContribution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConfirmRequest } from '@openatelier/shell/client/contract'
import type { CanvasRemoval, CanvasSummary } from '../src/canvases-contract.ts'
import type { CardId, ComponentId, UnfinishedTab } from '../src/contract.ts'
import { CANVAS_BUTTON_ATTRIBUTE, presentCanvasRemoval, type CanvasRemovalSource } from '../src/client/canvas-removal.ts'
import { CANVAS_ROW_MENU_TARGET, registerCanvasRowMenu } from '../src/client/canvas-row-menu.ts'
import { ValueSource } from '../src/client/observable.ts'
import { deletedWhen, dragScrollStep } from '../src/client/ui/CanvasMenu.tsx'
import type { CanvasLocaleKey } from '../src/client/locales.ts'
import type { CanvasId } from '../src/types.ts'

/** The copy as its keys and values, so the tests read which text each part shows. */
const t = ((key: string, vars?: Record<string, string>) => vars === undefined ? key : `${key}${JSON.stringify(vars)}`) as Translate<CanvasLocaleKey>

const home = brandString<CanvasId>('home')
const other = brandString<CanvasId>('other')
const LIST: readonly CanvasSummary[] = [
  { id: home, name: 'Canvas 1', color: 'purple', isDefault: true, cardCount: 1, mode: 'free' },
  { id: other, name: 'Old try', color: 'blue', isDefault: false, cardCount: 6, mode: 'fixed' },
]

function fakeCanvases() {
  const removal = new ValueSource<CanvasRemoval | undefined>(undefined)
  const canvases = {
    list: { getSnapshot: () => LIST, subscribe: () => () => {} },
    removal,
    confirmRemoval: vi.fn(async () => { removal.set(undefined) }),
    dismissRemoval: vi.fn(() => { removal.set(undefined) }),
    closeMenu: vi.fn(),
    askRemove: vi.fn(),
    openRenaming: vi.fn(),
  }
  return canvases
}

function source(canvases: ReturnType<typeof fakeCanvases>, unfinished: readonly UnfinishedTab[] = []): CanvasRemovalSource {
  return {
    canvases,
    unfinishedOn: () => unfinished,
    tabNameOf: tabId => `tab ${tabId}`,
    cardNameOf: cardId => `card ${cardId}`,
    iconOf: () => ({ type: undefined }),
    goTo: vi.fn(),
  }
}

/** The canvas button the question grows from, as the top row draws it. */
function drawCanvasButton(): void {
  const button = document.createElement('button')
  button.setAttribute(CANVAS_BUTTON_ATTRIBUTE, '')
  document.body.append(button)
  onTestFinished(() => { button.remove() })
}

describe('asking before a canvas is deleted', () => {
  it('asks from the canvas button, without saying it is gone for good, and deletes only on yes', async () => {
    drawCanvasButton()
    const canvases = fakeCanvases()
    const asked: ConfirmRequest[] = []
    const answers = [false, true]
    const confirm = { ask: vi.fn(async (request: ConfirmRequest) => { asked.push(request); return answers.shift() ?? false }) }
    const toasts = { show: vi.fn() }
    presentCanvasRemoval(source(canvases), { confirm, toasts, t })
    canvases.removal.set({ canvasId: other })
    await vi.waitFor(() => { expect(canvases.dismissRemoval).toHaveBeenCalledOnce() })
    expect(asked[0]).toMatchObject({
      title: 'canvasRemove.title{"name":"Old try"}',
      body: 'canvasRemove.body',
      note: 'canvasRemove.note{"count":"6"}',
      warning: false,
      confirmLabel: 'canvasRemove.confirm',
      danger: true,
      anchor: { x: 0, y: 0, width: 0, height: 0 },
      align: 'start',
      width: 420,
    })
    expect(asked[0]?.items).toBeUndefined()
    canvases.removal.set({ canvasId: other })
    await vi.waitFor(() => { expect(canvases.confirmRemoval).toHaveBeenCalledOnce() })
    expect(toasts.show).not.toHaveBeenCalled()
  })

  it('lists what is unfinished: not saved in amber and kept, running stops; 「去看看」 flies to the tab', async () => {
    drawCanvasButton()
    const canvases = fakeCanvases()
    const asked: ConfirmRequest[] = []
    const confirm = { ask: vi.fn(async (request: ConfirmRequest) => { asked.push(request); return false }) }
    const unfinished: UnfinishedTab[] = [
      { cardId: brandString<CardId>('c1'), componentId: brandString<ComponentId>('t1'), work: { kind: 'unsaved', detail: '3 changes' } },
      { cardId: brandString<CardId>('c2'), componentId: brandString<ComponentId>('t2'), work: { kind: 'running', detail: 'pnpm dev' } },
    ]
    const from = source(canvases, unfinished)
    presentCanvasRemoval(from, { confirm, toasts: { show: vi.fn() }, t })
    canvases.removal.set({ canvasId: other })
    await vi.waitFor(() => { expect(asked).toHaveLength(1) })
    expect(asked[0]?.warning).toBe(true)
    expect(asked[0]?.itemsTitle).toBe('canvasRemove.itemsTitle')
    expect(asked[0]?.items?.map(item => [item.label, item.where, item.state, item.tone, item.after, item.go?.label])).toEqual([
      ['tab t1', 'canvasRemove.inCard{"card":"card c1"}', 'canvasRemove.unsaved{"detail":"3 changes"}', 'attention', 'canvasRemove.unsavedAfter', 'canvasRemove.go'],
      ['tab t2', 'canvasRemove.inCard{"card":"card c2"}', 'canvasRemove.running{"detail":"pnpm dev"}', 'muted', 'canvasRemove.runningAfter', 'canvasRemove.go'],
    ])
    asked[0]?.items?.[1]?.go?.run()
    expect(from.goTo).toHaveBeenCalledWith(other, 't2')
  })

  it('asks nothing about the default canvas: a hint says so for 2.2 seconds', () => {
    const canvases = fakeCanvases()
    const confirm = { ask: vi.fn(async () => false) }
    const toasts = { show: vi.fn() }
    presentCanvasRemoval(source(canvases), { confirm, toasts, t })
    canvases.removal.set({ canvasId: home, refused: 'default' })
    expect(confirm.ask).not.toHaveBeenCalled()
    expect(toasts.show).toHaveBeenCalledWith({
      kind: 'hint', icon: 'lock', text: 'canvasRemove.defaultText{"name":"Canvas 1"}', detail: 'canvasRemove.defaultDetail', ms: 2200,
    })
    expect(canvases.dismissRemoval).toHaveBeenCalledOnce()
  })
})

/** Whether a registered menu is the canvas row's, so the test holds it with its own target type. */
function isRowMenu(
  registered: MenuContribution<keyof ContextMenuTargetMap>,
): registered is MenuContribution<typeof CANVAS_ROW_MENU_TARGET> {
  return registered.target === CANVAS_ROW_MENU_TARGET
}

describe('a row\'s menu', () => {
  function resolved() {
    let contribution: MenuContribution<typeof CANVAS_ROW_MENU_TARGET> | undefined
    const menus: Pick<ContextMenus, 'register'> = {
      register: (registered) => {
        if (isRowMenu(registered)) contribution = registered
        return () => {}
      },
    }
    const canvases = fakeCanvases()
    registerCanvasRowMenu(menus, canvases, t)
    const resolve = (canvasId: CanvasId) => contribution?.resolve({ canvasId }, new AbortController().signal) as readonly MenuAction[]
    return { canvases, resolve }
  }

  it('renames any canvas, greys out deleting the default one with the reason, and asks about another one in place of the canvas menu', () => {
    const { canvases, resolve } = resolved()
    expect(resolve(home).map(item => [item.label, item.icon?.value, item.disabled ?? false, item.separatorBefore ?? false]))
      .toEqual([['canvasMenu.rename', 'general/edit', false, false], ['canvas.askRemove', 'general/delete', true, true]])
    expect(resolve(home)[1]?.disabledReason).toBe('canvasMenu.defaultStays')
    void resolve(home)[0]?.run?.()
    expect(canvases.openRenaming).toHaveBeenCalledWith(home)
    const [, remove] = resolve(other)
    expect(remove?.disabled).toBeUndefined()
    expect(remove?.note).toBe('canvasMenu.asksFirst')
    void remove?.run?.()
    expect(canvases.closeMenu).toHaveBeenCalledOnce()
    expect(canvases.askRemove).toHaveBeenCalledWith(other)
    expect(resolve(brandString<CanvasId>('gone'))).toEqual([])
  })
})

describe('how long ago a canvas was deleted', () => {
  it('says today, yesterday, then n days ago by calendar days', () => {
    const now = new Date(2026, 11, 17, 9, 30).getTime()
    expect([
      new Date(2026, 11, 17, 0, 5), new Date(2026, 11, 16, 23, 50), new Date(2026, 11, 14, 12, 0),
    ].map(day => deletedWhen(day.getTime(), now, t))).toEqual(['canvasTrash.today', 'canvasTrash.yesterday', 'canvasTrash.daysAgo{"n":"3"}'])
  })
})

describe('a dragged row near the list\'s edge', () => {
  const list = { top: 100, bottom: 500 }

  it('scrolls nothing farther in than 24 from either edge', () => {
    expect([dragScrollStep(list, 124), dragScrollStep(list, 300), dragScrollStep(list, 476)]).toEqual([0, 0, 0])
  })

  it('scrolls up near the top and down near the bottom, faster the nearer the edge, at most 12 a frame', () => {
    expect([dragScrollStep(list, 118), dragScrollStep(list, 100), dragScrollStep(list, 60)]).toEqual([-3, -12, -12])
    expect([dragScrollStep(list, 482), dragScrollStep(list, 500), dragScrollStep(list, 700)]).toEqual([3, 12, 12])
  })
})
