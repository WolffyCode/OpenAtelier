// @vitest-environment jsdom
import { act, fireEvent } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'
import { provideFileIcons } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Availability, CanvasService, OpenResult, TabActivity } from '../src/contract.ts'
import { ValueSource } from '../src/client/observable.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CanvasId, CanvasRecord, CardId } from '../src/types.ts'
import { cardFadedOut, mountCanvasUi, MemoryCanvasStore } from './support/canvas-ui.client.tsx'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'

const NOTE = testNoteType().implementation

const editResult = vi.fn()
const bodySignals: AbortSignal[] = []

function NoteBody({ useComponentInfo }: PropsRuntime<'canvas.component.body'>) {
  const info = useComponentInfo<typeof TEST_NOTE_KIND>()
  if (!bodySignals.includes(info.component.signal)) bodySignals.push(info.component.signal)
  const { focusRequest } = info.component
  const request = useSyncExternalStore(listener => focusRequest.subscribe(listener), () => focusRequest.getSnapshot())
  return <div data-testid='note-body' data-focus-seq={request.seq}>
    note:{info.component.state.note}
    <input data-testid='note-input' />
    <button type='button' onClick={() => { void info.actions.setState({ note: 'edited' }).then(editResult, editResult) }}>edit</button>
  </div>
}

async function mountWithNotes(options: Parameters<typeof mountCanvasUi>[0] = {}) {
  const mounted = await mountCanvasUi(options)
  const { runtime, canvas } = mounted
  act(() => {
    canvas.registerType(testNoteType())
    runtime.slots.register({ name: 'canvas.component.body', key: NOTE }, NoteBody)
  })
  return mounted
}

async function opened(result: Promise<OpenResult>) {
  let value: OpenResult | undefined
  await act(async () => { value = await result })
  if (value?.status !== 'opened' && value?.status !== 'revealed') throw new Error(`not opened: ${JSON.stringify(value)}`)
  return value
}

function cardElement(container: HTMLElement, cardId: CardId): HTMLElement {
  const element = container.querySelector(`[data-oa-card="${cardId}"]`)
  if (!(element instanceof HTMLElement)) throw new Error('card not drawn')
  return element
}

function headOf(card: HTMLElement): HTMLElement {
  const head = card.querySelector('[data-oa-card-head]')
  if (!(head instanceof HTMLElement)) throw new Error('no header')
  return head
}

/** What an idle note reports: nothing. */
const IDLE_ACTIVITY = new ValueSource<TabActivity | undefined>(undefined)

async function addNote(canvas: CanvasService, note: string, userInitiated = true) {
  return opened(canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note } }, userInitiated }))
}

describe('canvas plugin', () => {
  it('creates the first canvas, names it on the canvas button, and draws nothing else yet', async () => {
    const { store, canvasButton, stage, zoomChip } = await mountWithNotes()
    expect(store.snapshot.canvases).toHaveLength(1)
    expect(store.snapshot.canvases[0]).toMatchObject({ name: 'Canvas 1', color: 'purple' })
    expect(canvasButton.container.textContent).toBe('Canvas 1')
    expect(stage.container.querySelectorAll('[data-oa-card]')).toHaveLength(0)
    expect(stage.container.textContent).not.toContain('100%')
    expect(zoomChip.container.textContent).toBe('100%')
  })

  it('opens a grid card from the empty-canvas menu, its first icon taking the keyboard, and turns it into the picked kind', async () => {
    const { stage, menus, runtime, store } = await mountWithNotes()
    const root = stage.container.querySelector('[data-oa-canvas]')
    if (!(root instanceof HTMLElement)) throw new Error('no stage')
    fireEvent.contextMenu(root, { clientX: 300, clientY: 200 })
    const [menu] = menus.opened
    expect(menu?.target).toMatchObject({ kind: 'canvas', value: { at: { x: 300, y: 200 } } })
    if (menu === undefined) return
    const items = await menus.actions(menu.target)
    // The empty canvas offers 新增卡片 (卡片实现规格 9.4); the shell's bar items follow it where the shell is there.
    expect(items.map(item => item.id)).toEqual(['new-card'])
    await act(async () => { await items[0]?.run?.() })
    await act(async () => { await runtime.flush() })
    const tile = stage.view.getByRole('button', { name: /^Note$/u })
    expect(document.activeElement).toBe(tile)
    expect(stage.container.querySelector('[data-oa-grid] [data-keyboard]')).toBeNull()
    fireEvent.click(tile)
    await act(async () => { await runtime.flush() })
    expect(stage.view.getByTestId('note-body').textContent).toContain('note:initial')
    // The header's centre lands on the pointer (D1).
    expect(store.snapshot.cards[0]).toMatchObject({ x: 300 - 240, y: 200 - 19, w: 480, h: 360 })
    expect(store.snapshot.components.map(component => component.kind)).toEqual([TEST_NOTE_KIND])
  })

  it('fades the grid\'s bottom edge while icons lie below what it shows', async () => {
    const { canvas, stage } = await mountWithNotes()
    await opened(canvas.createCard({ userInitiated: false }))
    const grid = stage.container.querySelector('[data-oa-grid]')
    if (!(grid instanceof HTMLElement)) throw new Error('no grid')
    // jsdom lays nothing out: give the grid the sizes of one that scrolls.
    let scrollTop = 0
    Object.defineProperty(grid, 'scrollHeight', { value: 500 })
    Object.defineProperty(grid, 'clientHeight', { value: 200 })
    Object.defineProperty(grid, 'scrollTop', { get: () => scrollTop })
    fireEvent.scroll(grid)
    expect(grid.hasAttribute('data-more')).toBe(true)
    scrollTop = 300
    fireEvent.scroll(grid)
    expect(grid.hasAttribute('data-more')).toBe(false)
  })

  it('gives the header click the keyboard and a click in the body only the focus', async () => {
    const { canvas, stage } = await mountWithNotes()
    const result = await addNote(canvas, 'a', false)
    const card = cardElement(stage.container, result.cardId)
    fireEvent.pointerDown(stage.view.getByTestId('note-input'))
    expect(canvas.focused.getSnapshot()).toEqual({ cardId: result.cardId, componentId: result.componentId })
    expect(stage.view.getByTestId('note-body').dataset.focusSeq).toBe('0')
    fireEvent.click(headOf(card))
    expect(stage.view.getByTestId('note-body').dataset.focusSeq).toBe('1')
    expect(card.hasAttribute('data-focused')).toBe(true)
    const root = stage.container.querySelector('[data-oa-canvas]')
    if (!(root instanceof HTMLElement)) throw new Error('no stage')
    fireEvent.pointerDown(root)
    expect(canvas.focused.getSnapshot()).toBeUndefined()
  })

  it('takes the keyboard out of a card at once when the focus goes to another card, and leaves it in the same card', async () => {
    const { canvas, stage } = await mountWithNotes()
    const typedIn = await addNote(canvas, 'typed in', false)
    const other = await addNote(canvas, 'other', false)
    const input = cardElement(stage.container, typedIn.cardId).querySelector('input')
    if (input === null) throw new Error('no input')
    act(() => { input.focus() })
    expect(canvas.focused.getSnapshot()?.cardId).toBe(typedIn.cardId)
    fireEvent.click(headOf(cardElement(stage.container, typedIn.cardId)))
    expect(document.activeElement).toBe(input)
    fireEvent.click(headOf(cardElement(stage.container, other.cardId)))
    expect(document.activeElement).not.toBe(input)
  })
})

describe('gestures', () => {
  it('pans with ⇧⌘ + drag from the empty canvas and from card content, and zooms with ⇧⌘ + wheel but not a plain or ⌘ wheel', async () => {
    const { canvas, stage, store } = await mountWithNotes()
    await addNote(canvas, 'a', false)
    const root = stage.container.querySelector('[data-oa-canvas]')
    if (!(root instanceof HTMLElement)) throw new Error('no stage')
    const world = stage.container.querySelector('[data-oa-world]')
    if (!(world instanceof HTMLElement)) throw new Error('no world')
    fireEvent.pointerDown(root, { button: 0, shiftKey: true, metaKey: true, clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: true, clientX: 12, clientY: 10, pointerId: 1 })
    expect(world.style.transform).toBe('translate(0px, 0px) scale(1)')
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: true, clientX: 60, clientY: 40, pointerId: 1 })
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: true, clientX: 70, clientY: 40, pointerId: 1 })
    const panned = 'translate(60px, 30px) scale(1)'
    expect(world.style.transform).toBe(panned)
    fireEvent.pointerUp(root, { pointerId: 1 })
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: true, clientX: 200, clientY: 40, pointerId: 1 })
    expect(world.style.transform).toBe(panned)
    fireEvent.pointerDown(stage.view.getByTestId('note-input'), { button: 0, shiftKey: true, metaKey: true, clientX: 10, clientY: 10, pointerId: 2 })
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: true, clientX: 300, clientY: 300, pointerId: 2 })
    fireEvent.pointerUp(root, { pointerId: 2 })
    const pannedFromContent = 'translate(350px, 320px) scale(1)'
    expect(world.style.transform).toBe(pannedFromContent)
    fireEvent.wheel(root, { deltaY: 100 })
    expect(world.style.transform).toBe(pannedFromContent)
    // ⌘ alone no longer zooms (owner 2026-12-18): the wheel is the content's.
    fireEvent.wheel(root, { deltaY: -100, metaKey: true, clientX: 0, clientY: 0 })
    expect(world.style.transform).toBe(pannedFromContent)
    // macOS sends a mouse wheel turned with ⇧ held sideways.
    fireEvent.wheel(root, { deltaX: -100, shiftKey: true, metaKey: true, clientX: 0, clientY: 0 })
    expect(world.style.transform).toContain('scale(1.1)')
    vi.useFakeTimers()
    fireEvent.wheel(root, { deltaY: 100, ctrlKey: true, clientX: 0, clientY: 0 })
    vi.advanceTimersByTime(1000)
    vi.useRealTimers()
    // Where the canvas was left is kept on the Host once the camera rests (S13 §11).
    await vi.waitFor(() => { expect(store.snapshot.canvases[0]?.view?.camera).toEqual({ x: -350, y: -320, zoom: 1 }) })
  })

  it('does not pan for a ⌘ drag without ⇧, from the empty canvas or a card', async () => {
    const { canvas, stage } = await mountWithNotes()
    await addNote(canvas, 'a', false)
    const root = stage.container.querySelector('[data-oa-canvas]')
    const world = stage.container.querySelector('[data-oa-world]')
    if (!(root instanceof HTMLElement) || !(world instanceof HTMLElement)) throw new Error('no stage')
    fireEvent.pointerDown(root, { button: 0, metaKey: true, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(root, { metaKey: true, clientX: 90, clientY: 40, pointerId: 1 })
    fireEvent.pointerUp(root, { pointerId: 1 })
    fireEvent.pointerDown(stage.view.getByTestId('note-input'), { button: 0, metaKey: true, clientX: 10, clientY: 10, pointerId: 2 })
    fireEvent.pointerMove(root, { metaKey: true, clientX: 300, clientY: 300, pointerId: 2 })
    fireEvent.pointerUp(root, { pointerId: 2 })
    expect(world.style.transform).toBe('translate(0px, 0px) scale(1)')
    expect(root.dataset.panning).toBeUndefined()
  })

  it('does nothing for a plain drag on the empty canvas, even if ⇧⌘ is pressed during it', async () => {
    const { stage } = await mountWithNotes()
    const root = stage.container.querySelector('[data-oa-canvas]')
    const world = stage.container.querySelector('[data-oa-world]')
    if (!(root instanceof HTMLElement) || !(world instanceof HTMLElement)) throw new Error('no stage')
    fireEvent.pointerDown(root, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: true, clientX: 50, clientY: 0 })
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: true, clientX: 90, clientY: 0 })
    expect(world.style.transform).toBe('translate(0px, 0px) scale(1)')
  })

  it('stops panning when ⌘ is let go', async () => {
    const { stage } = await mountWithNotes()
    const root = stage.container.querySelector('[data-oa-canvas]')
    const world = stage.container.querySelector('[data-oa-world]')
    if (!(root instanceof HTMLElement) || !(world instanceof HTMLElement)) throw new Error('no stage')
    fireEvent.pointerDown(root, { button: 0, shiftKey: true, metaKey: true, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: false, clientX: 50, clientY: 0 })
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: true, clientX: 90, clientY: 0 })
    expect(world.style.transform).toBe('translate(0px, 0px) scale(1)')
  })

  it('stops panning when ⇧ is let go', async () => {
    const { stage } = await mountWithNotes()
    const root = stage.container.querySelector('[data-oa-canvas]')
    const world = stage.container.querySelector('[data-oa-world]')
    if (!(root instanceof HTMLElement) || !(world instanceof HTMLElement)) throw new Error('no stage')
    fireEvent.pointerDown(root, { button: 0, shiftKey: true, metaKey: true, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(root, { shiftKey: false, metaKey: true, clientX: 50, clientY: 0 })
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: true, clientX: 90, clientY: 0 })
    expect(world.style.transform).toBe('translate(0px, 0px) scale(1)')
  })

  it('moves a card by its header and resizes it no smaller than its kind allows', async () => {
    const { canvas, stage, store } = await mountWithNotes()
    const result = await addNote(canvas, 'a', false)
    const card = cardElement(stage.container, result.cardId)
    const head = headOf(card)
    const { x, y } = store.snapshot.cards[0]!
    fireEvent.pointerDown(head, { button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(head, { clientX: 140, clientY: 130 })
    expect(card.style.left).toBe('52px')
    fireEvent.pointerUp(head, { clientX: 140, clientY: 130 })
    fireEvent.click(head)
    await act(async () => { await Promise.resolve() })
    expect(store.snapshot.cards[0]).toMatchObject({ x: x + 40, y: y + 30 })
    expect(canvas.focused.getSnapshot()).toBeUndefined()
    const corner = card.querySelector('[data-edge="se"]')
    if (!(corner instanceof HTMLElement)) throw new Error('no corner')
    fireEvent.pointerDown(corner, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(corner, { clientX: -1000, clientY: -1000 })
    fireEvent.pointerUp(corner, { clientX: -1000, clientY: -1000 })
    await act(async () => { await Promise.resolve() })
    expect(store.snapshot.cards[0]).toMatchObject({ w: 120, h: 80 })
  })
})

describe('tabs', () => {
  it('switches, adds and closes tabs from the header', async () => {
    const { canvas, stage, runtime } = await mountWithNotes()
    const first = await addNote(canvas, 'a', false)
    await opened(canvas.addComponent(first.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: false }))
    const card = cardElement(stage.container, first.cardId)
    const tabs = card.querySelectorAll('[role="tab"]')
    expect(tabs).toHaveLength(2)
    expect(stage.view.getByTestId('note-body').textContent).toContain('note:b')
    const firstTab = tabs[0]
    if (!(firstTab instanceof HTMLElement)) throw new Error('no tab')
    const shownSignal = bodySignals.at(-1)
    fireEvent.click(firstTab)
    await act(async () => { await runtime.flush() })
    expect(stage.view.getByTestId('note-body').textContent).toContain('note:a')
    expect(shownSignal?.aborted).toBe(true)
    expect(bodySignals.at(-1)?.aborted).toBe(false)
    fireEvent.click(stage.view.getAllByRole('button', { name: 'Add another tab' })[0] ?? card)
    await act(async () => { await runtime.flush() })
    const grown = card.querySelectorAll('[role="tab"]')
    expect([...grown].map(tab => tab.textContent)).toEqual(['Note', 'Note', 'New tab'])
    expect(grown[2]?.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(stage.view.getByRole('button', { name: /^Note$/u }))
    fireEvent.click(stage.view.getAllByRole('button', { name: 'Close tab' })[2] ?? card)
    await act(async () => { await runtime.flush() })
    expect(card.querySelectorAll('[role="tab"]')).toHaveLength(2)
    fireEvent.click(stage.view.getAllByRole('button', { name: 'Close tab' })[0] ?? card)
    await act(async () => { await runtime.flush() })
    expect(card.querySelectorAll('[role="tab"]')).toHaveLength(0)
    fireEvent.click(stage.view.getByRole('button', { name: 'Close card' }))
    // Fading out, it takes nothing any more: no keyboard, pointer or reader (卡片实现规格 8.1 第 4 条).
    await act(async () => { await Promise.resolve() })
    expect(card.hasAttribute('inert')).toBe(true)
    await cardFadedOut()
    await act(async () => { await runtime.flush() })
    expect(stage.container.querySelectorAll('[data-oa-card]')).toHaveLength(0)
  })
})

describe('the header (K3)', () => {
  const labels = (head: HTMLElement) => [...head.querySelectorAll<HTMLButtonElement>('button[data-control]')]
    .filter(button => !button.hasAttribute('data-oa-tab-close') && !button.hasAttribute('data-oa-tabs-more'))
    .map(button => button.getAttribute('aria-label'))

  it('keeps its buttons in one order on a title line and a strip, with no folded actions', async () => {
    const { canvas, stage, runtime } = await mountWithNotes()
    const first = await addNote(canvas, 'a')
    const head = headOf(cardElement(stage.container, first.cardId))
    expect(head.hasAttribute('data-title-line')).toBe(true)
    const order = ['Add another tab', 'Pin to screen', 'Card links', 'Maximize', 'Close card']
    expect(labels(head)).toEqual(order)
    expect(head.querySelector('[data-oa-tab-close]')).not.toBeNull()
    await opened(canvas.addComponent(first.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: false }))
    await act(async () => { await runtime.flush() })
    expect(head.hasAttribute('data-title-line')).toBe(false)
    expect(labels(head)).toEqual(order)
  })

  it('sets the bars aside while a card is maximized, gives them back on restore, and cuts nothing meanwhile (卡片实现规格 7)', async () => {
    const { canvas, stage, runtime, barsAside } = await mountWithNotes()
    const first = await addNote(canvas, 'a')
    const card = () => cardElement(stage.container, first.cardId)
    const canvasRoot = () => stage.container.querySelector<HTMLElement>('[data-oa-canvas]')
    fireEvent.click(headOf(card()).querySelector('button[aria-label="Maximize"]') ?? document.body)
    await act(async () => { await runtime.flush() })
    expect(barsAside.getSnapshot()).toBe(1)
    expect(canvasRoot()?.hasAttribute('data-oa-maximized')).toBe(true)
    // One tab: the head is tucked away, a row kept above the content for the window buttons.
    expect(card().hasAttribute('data-oa-head-tucked')).toBe(true)
    expect(card().querySelector('[data-window-drag]')).not.toBeNull()
    fireEvent.click(headOf(card()).querySelector('button[aria-label="Restore"]') ?? document.body)
    await act(async () => { await runtime.flush() })
    expect(barsAside.getSnapshot()).toBe(0)
    expect(canvasRoot()?.hasAttribute('data-oa-maximized')).toBe(false)
    expect(card().hasAttribute('data-oa-head-tucked')).toBe(false)
    expect(card().querySelector('[data-window-drag]')).toBeNull()
  })

  it('offers neither pinning nor closing the card while it is maximized, and both again once restored (卡片实现规格 7)', async () => {
    const { canvas, stage, runtime, menus } = await mountWithNotes()
    const first = await addNote(canvas, 'a')
    const head = () => headOf(cardElement(stage.container, first.cardId))
    const buttons = () => [...head().querySelectorAll<HTMLButtonElement>('[data-control]')]
      .filter(button => !button.hasAttribute('data-oa-tab-close')).map(button => button.getAttribute('aria-label'))
    const blankMenu = async () => {
      const before = menus.opened.length
      fireEvent.contextMenu(head().querySelector('[data-oa-head-blank]') ?? document.body)
      const opened = menus.opened[before]
      if (!opened) throw new Error('The header did not open its menu')
      return (await menus.actions(opened.target)).map(item => item.id)
    }
    expect(buttons()).toEqual(['Add another tab', 'Pin to screen', 'Card links', 'Maximize', 'Close card'])
    expect(await blankMenu()).toEqual(expect.arrayContaining(['pin', 'close-card']))
    fireEvent.click(head().querySelector('button[aria-label="Maximize"]') ?? document.body)
    await act(async () => { await runtime.flush() })
    expect(buttons()).toEqual(['Card links', 'Add another tab', 'Restore'])
    const maximizedMenu = await blankMenu()
    expect(maximizedMenu).toContain('link-card')
    expect(maximizedMenu).not.toContain('pin')
    expect(maximizedMenu).not.toContain('close-card')
    fireEvent.click(head().querySelector('button[aria-label="Restore"]') ?? document.body)
    await act(async () => { await runtime.flush() })
    expect(buttons()).toEqual(['Add another tab', 'Pin to screen', 'Card links', 'Maximize', 'Close card'])
  })
})

describe('tab actions (K11)', () => {
  async function threeNotes() {
    const mounted = await mountWithNotes()
    const first = await addNote(mounted.canvas, 'a', false)
    await opened(mounted.canvas.addComponent(first.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: false }))
    await opened(mounted.canvas.addComponent(first.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'c' } }, { userInitiated: false }))
    const card = cardElement(mounted.stage.container, first.cardId)
    const tabs = (): HTMLElement[] => [...card.querySelectorAll<HTMLElement>('[role="tab"]')]
    return { ...mounted, cardId: first.cardId, card, tabs }
  }

  it('tells a tab\'s name in a tip when the keyboard reaches a tab that shows only part of it', async () => {
    const { tabs } = await threeNotes()
    const [whole, cut] = tabs()
    const title = cut?.querySelector('span[class]:not([class*="icon"])')
    if (whole === undefined || cut === undefined || !(title instanceof HTMLElement)) throw new Error('no tabs')
    const tips = () => [...document.querySelectorAll('[role="tooltip"]')].map(tip => tip.textContent)
    Object.defineProperty(title, 'scrollWidth', { value: 200 })
    Object.defineProperty(title, 'clientWidth', { value: 60 })
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.focus(whole)
    expect(tips()).toEqual([])
    fireEvent.focus(cut)
    expect(tips()).toEqual(['Note'])
    fireEvent.blur(cut)
    expect(tips()).toEqual([])
  })

  it('renames a tab in place: a double click selects its name, Enter keeps what was typed, Esc keeps the old name', async () => {
    const { store, runtime, tabs } = await threeNotes()
    const name = tabs()[1]?.querySelector('span[class]:not([class*="icon"])') ?? tabs()[1]
    if (!(name instanceof HTMLElement)) throw new Error('no tab name')
    fireEvent.doubleClick(name)
    const field = tabs()[1]?.querySelector('input')
    if (field === null || field === undefined) throw new Error('no name field')
    expect(document.activeElement).toBe(field)
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 'Note'.length])
    expect(field.maxLength).toBe(60)
    fireEvent.change(field, { target: { value: '草稿' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await act(async () => { await runtime.flush() })
    expect(store.snapshot.components.map(component => component.alias)).toEqual([undefined, '草稿', undefined])
    expect(tabs()[1]?.textContent).toContain('草稿')
    fireEvent.doubleClick(tabs()[1] ?? document.body)
    const again = tabs()[1]?.querySelector('input')
    if (again === null || again === undefined) throw new Error('no name field')
    fireEvent.change(again, { target: { value: 'other' } })
    fireEvent.keyDown(again, { key: 'Escape' })
    await act(async () => { await runtime.flush() })
    expect(tabs()[1]?.querySelector('input')).toBeNull()
    expect(tabs()[1]?.textContent).toContain('草稿')
  })

  it('opens the tab\'s own menu on a right click, greys what cannot be done, and splits or closes the others', async () => {
    const { menus, card, tabs, cardId, canvas, runtime, store } = await threeNotes()
    const canvasId = store.snapshot.canvases[0]?.id
    fireEvent.contextMenu(tabs()[0] ?? card, { clientX: 40, clientY: 20 })
    const [menu] = menus.opened.slice(-1)
    const tabId = tabs()[0]?.dataset.tab
    expect(menu?.target).toEqual({ kind: 'canvas-tab', value: { canvasId, cardId, tabId } })
    if (menu === undefined) return
    const items = await menus.actions(menu.target)
    // 「页签特有」 over 「卡片公共」 (卡片实现规格 9.2), each under its heading; a card of several tabs folds its strip
    // and takes a name.
    expect(items.map(item => [item.id, item.label, item.disabled ?? false, item.headingBefore?.label])).toEqual([
      ['rename-tab', 'Rename tab…', false, 'This tab'],
      ['duplicate-tab', 'Duplicate tab', false, undefined],
      ['split-tab', 'Move to new card', false, undefined],
      ['close-tab', 'Close tab', false, undefined],
      ['close-other-tabs', 'Close other tabs', false, undefined],
      ['pin', 'Pin card', false, 'Whole card'],
      ['link-card', 'Card links…', false, undefined],
      ['add-tab', 'Add another tab', false, undefined],
      ['maximize', 'Maximize', false, undefined],
      ['reveal', 'Reveal this card', false, undefined],
      ['collapse-strip', 'Collapse tab strip', false, undefined],
      ['rename-card', 'Rename card…', false, undefined],
      ['close-card', 'Close card', false, undefined],
    ])
    // What each part is for waits in its heading's tooltip; the tab's names its kind and the tab.
    expect(items[0]?.headingBefore).toMatchObject({ detail: 'Only this tab: Note “Note”', icon: { key: 'openatelier.canvas.kind-heading', value: TEST_NOTE_KIND } })
    expect(items.find(item => item.id === 'pin')?.headingBefore?.detail).toBe('Goes with the whole card, the same on every tab')
    await act(async () => { await items.find(item => item.id === 'split-tab')?.run?.() })
    await act(async () => { await runtime.flush() })
    expect(store.snapshot.cards.filter(stored => stored.status === 'open')).toHaveLength(2)
    expect(canvas.focused.getSnapshot()?.componentId).toBe(tabId)
    fireEvent.contextMenu(tabs()[0] ?? card, { clientX: 40, clientY: 20 })
    const [second] = menus.opened.slice(-1)
    if (second === undefined) return
    const others = await menus.actions(second.target)
    await act(async () => { await others.find(item => item.id === 'close-other-tabs')?.run?.() })
    await act(async () => { await runtime.flush() })
    expect(card.querySelectorAll('[role="tab"]')).toHaveLength(0)
    const onlyMenu = { kind: 'canvas-tab', value: { canvasId, cardId, tabId: store.snapshot.components.find(c => c.cardId === cardId)?.id } }
    const lone = await menus.actions(onlyMenu as never)
    // Greyed with why, on the right (卡片实现规格 9.3); a card of one tab has no strip to fold and no name of its own.
    expect(lone.filter(item => item.disabled === true).map(item => [item.id, item.disabledReason])).toEqual([
      ['split-tab', 'Only one tab'], ['close-other-tabs', 'Only one tab'],
    ])
    // A one-tab card's tab is just 「重命名…」 (卡片实现规格 4.2).
    expect(lone[0]?.label).toBe('Rename…')
    expect(lone.map(item => item.id)).not.toContain('collapse-strip')
  })

  it('lists the card\'s tabs in 「⌄ n」 under a title, each with its kind\'s glyph, the shown one checked; a pick shows it', async () => {
    const { menus, cardId, store, tabs, runtime } = await threeNotes()
    const target = { kind: 'canvas-card-tabs', value: { canvasId: store.snapshot.canvases[0]?.id, cardId } }
    const ids = tabs().map(tab => tab.dataset.tab)
    const shown = tabs().map(tab => tab.getAttribute('aria-selected') === 'true')
    const items = await menus.actions(target as never)
    const icon = { key: 'openatelier.canvas.kind', value: TEST_NOTE_KIND }
    expect(items.map(item => [item.id, item.label, item.icon, item.checked, item.headingBefore])).toEqual([...ids.map((id, index) => [
      id, 'Note', icon, shown[index], index === 0 ? { label: 'This card’s 3 tabs' } : undefined,
    ]), ['collapse-strip', 'Collapse tab strip', undefined, undefined, undefined]])
    // The last row folds the strip (卡片实现规格 21), after a line.
    expect(items.at(-1)?.separatorBefore).toBe(true)
    const first = items[0]
    if (first?.run === undefined || shown[0] === true) throw new Error('the first tab should be one not shown')
    await act(async () => { await first.run?.() })
    await act(async () => { await runtime.flush() })
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true')
  })

  it('puts a kind\'s own items first in 「页签特有」, with their icon, greyed with the kind\'s reason (卡片实现规格 3.3)', async () => {
    const { canvas, runtime, menus, store } = await mountCanvasUi()
    const saved = vi.fn()
    act(() => {
      canvas.registerType(testNoteType({
        tabMenu: ref => Promise.resolve([
          { id: 'save', label: 'Save', icon: 'general/edit', enabled: () => ref.state.note === 'dirty' ? true : 'No changes', run: saved },
          { id: 'copy', label: 'Copy path', separatorBefore: true, run: () => {} },
        ]),
      }))
      runtime.slots.register({ name: 'canvas.component.body', key: NOTE }, NoteBody)
    })
    const menuOf = async (note: { cardId: CardId; componentId: unknown }) => menus.actions({
      kind: 'canvas-tab', value: { canvasId: store.snapshot.canvases[0]?.id, cardId: note.cardId, tabId: note.componentId },
    } as never)
    const clean = await addNote(canvas, 'clean', false)
    const items = await menuOf(clean)
    const rows = items.slice(0, 3)
    expect(rows.map(item => [item.id, item.label, item.disabledReason, item.separatorBefore ?? false, item.headingBefore?.label]))
      .toEqual([
        ['kind:save', 'Save', 'No changes', false, 'This tab'],
        ['kind:copy', 'Copy path', undefined, true, undefined],
        ['rename-tab', 'Rename…', undefined, true, undefined],
      ])
    expect(items[0]?.icon).toEqual({ key: 'openatelier.brand.icon', value: 'general/edit' })
    const dirty = await addNote(canvas, 'dirty', false)
    const fresh = await menuOf(dirty)
    expect(fresh[0]?.disabled).toBeUndefined()
    await act(async () => { await fresh[0]?.run?.() })
    expect(saved).toHaveBeenCalledOnce()
  })

  it('folds a card\'s strip to the tab shown and keeps it folded in the card\'s record (卡片实现规格 21)', async () => {
    const { menus, card, tabs, cardId, store, runtime } = await threeNotes()
    const target = { kind: 'canvas-card', value: { canvasId: store.snapshot.canvases[0]?.id, cardId } }
    const fold = (await menus.actions(target as never)).find(item => item.id === 'collapse-strip')
    await act(async () => { await fold?.run?.() })
    await act(async () => { await runtime.flush() })
    expect(store.snapshot.cards.find(stored => stored.id === cardId)?.tabStripCollapsed).toBe(true)
    expect(tabs().map(tab => tab.getAttribute('aria-selected'))).toEqual(['true'])
    expect(card.querySelector('[role="tablist"]')?.hasAttribute('data-collapsed')).toBe(true)
    const unfold = (await menus.actions(target as never)).find(item => item.id === 'collapse-strip')
    expect(unfold?.label).toBe('Expand tab strip')
    await act(async () => { await unfold?.run?.() })
    await act(async () => { await runtime.flush() })
    expect(store.snapshot.cards.find(stored => stored.id === cardId)).not.toHaveProperty('tabStripCollapsed')
    expect(tabs()).toHaveLength(3)
  })

  it('names a card over its strip: what is typed stays its name, nothing typed gives back the one its tabs give (S7)', async () => {
    const { card, tabs, cardId, store, runtime, canvas, menus } = await threeNotes()
    const target = { kind: 'canvas-card', value: { canvasId: store.snapshot.canvases[0]?.id, cardId } }
    const startRename = async () => {
      const rename = (await menus.actions(target as never)).find(item => item.id === 'rename-card')
      await act(async () => { await rename?.run?.() })
    }
    await startRename()
    const field = card.querySelector<HTMLInputElement>('[data-oa-card-name-field] input')
    if (field === null) throw new Error('no card name field')
    expect(tabs()).toHaveLength(0)
    expect(document.activeElement).toBe(field)
    expect(card.querySelector('[data-oa-card-name-default]')?.textContent).toBe('Note and 3 tabs')
    fireEvent.change(field, { target: { value: '修登录' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await act(async () => { await runtime.flush() })
    expect(store.snapshot.cards.find(stored => stored.id === cardId)?.name).toBe('修登录')
    expect(canvas.cardNameOf(cardId)).toEqual({ name: '修登录', namedBy: undefined })
    expect(tabs()).toHaveLength(3)
    await startRename()
    const again = card.querySelector<HTMLInputElement>('[data-oa-card-name-field] input')
    if (again === null) throw new Error('no card name field')
    expect(again.value).toBe('修登录')
    fireEvent.change(again, { target: { value: '' } })
    fireEvent.keyDown(again, { key: 'Enter' })
    await act(async () => { await runtime.flush() })
    expect(store.snapshot.cards.find(stored => stored.id === cardId)).not.toHaveProperty('name')
    expect(canvas.cardNameOf(cardId)?.name).toBe('Note and 3 tabs')
  })

  it('asks before closing other tabs that have something unfinished, and closes nothing on no', async () => {
    const mounted = await mountCanvasUi()
    const { canvas, runtime, confirm, menus, store } = mounted
    const busy = { getSnapshot: () => ({ kind: 'running' as const, detail: 'running a build' }), subscribe: () => () => {} }
    act(() => {
      canvas.registerType(testNoteType({ unfinished: ref => ref.state.note === 'busy' ? busy : { getSnapshot: () => undefined, subscribe: () => () => {} } }))
      runtime.slots.register({ name: 'canvas.component.body', key: NOTE }, NoteBody)
    })
    const kept = await addNote(canvas, 'kept', false)
    await opened(canvas.addComponent(kept.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'busy' } }, { userInitiated: false }))
    confirm.answers.push(false)
    const target = { kind: 'canvas-tab', value: { canvasId: store.snapshot.canvases[0]?.id, cardId: kept.cardId, tabId: kept.componentId } }
    const items = await menus.actions(target as never)
    await act(async () => { await items.find(item => item.id === 'close-other-tabs')?.run?.() })
    expect(confirm.asked).toHaveLength(1)
    // The same list as before closing a card (卡片实现规格 8.1 第 3 条): the state by kind, not the tab's own detail.
    expect(confirm.asked[0]).toMatchObject({
      title: 'Close the other tabs?', itemsTitle: 'These close with it:', items: [{ label: 'Note', state: 'Running', tone: 'muted' }],
    })
    expect(canvas.components.getSnapshot()).toHaveLength(2)
    await act(async () => { await items.find(item => item.id === 'close-other-tabs')?.run?.() })
    await act(async () => { await runtime.flush() })
    expect(canvas.components.getSnapshot().filter(component => component.status === 'open').map(component => component.id)).toEqual([kept.componentId])
  })
})

describe('tabs that cannot open', () => {
  it('says why on a plate for a missing plugin, missing content and a kind\'s own reason, each closing its card', async () => {
    const recover = vi.fn()
    const states = new Map<string, Availability>([
      ['gone', { kind: 'missing', recover: { label: () => 'Find it', run: recover } }],
      ['cli', { kind: 'needs-plugin', label: () => 'CLI' }],
    ])
    const { canvas, stage } = await mountCanvasUi()
    act(() => {
      canvas.registerType(testNoteType({
        availability: ref => ({ getSnapshot: () => states.get(ref.state.note) ?? { kind: 'ok' }, subscribe: () => () => {} }),
        state: z.object({ note: z.string().min(1) }),
      }))
    })
    const gone = await addNote(canvas, 'gone', false)
    const cli = await addNote(canvas, 'cli', false)
    const goneCard = cardElement(stage.container, gone.cardId)
    expect(goneCard.querySelector('[data-oa-cannot-open]')?.getAttribute('data-oa-cannot-open')).toBe('missing')
    expect(goneCard.textContent).toContain('This Note can’t be found')
    expect(goneCard.querySelector('[data-oa-status-chip]')?.textContent).toBe('Can’t open')
    fireEvent.click(stage.view.getByRole('button', { name: 'Find it' }))
    expect(recover).toHaveBeenCalledOnce()
    expect(cardElement(stage.container, cli.cardId).textContent).toContain('The CLI plugin was removed')
    // A one-tab card closes its card from the plate.
    expect(goneCard.querySelector('[data-oa-cannot-open] button:last-child')?.textContent).toBe('Close card')
  })

  it('keeps an archived tab readable under a strip that unarchives it', async () => {
    const restore = vi.fn(async () => {})
    const { canvas, stage, runtime } = await mountWithNotes()
    act(() => {
      canvas.registerType(testNoteType({
        priority: 'extension',
        availability: () => ({ getSnapshot: () => ({ kind: 'archived', restore }), subscribe: () => () => {} }),
      }))
    })
    const old = await addNote(canvas, 'old', false)
    const card = cardElement(stage.container, old.cardId)
    expect(card.getAttribute('data-oa-status')).toBe('archived')
    expect(card.querySelector('[data-testid="note-body"]')).not.toBeNull()
    expect(card.querySelector('[data-oa-status-strip="archived"]')?.textContent).toContain('Archived, read only')
    fireEvent.click(stage.view.getByRole('button', { name: 'Unarchive' }))
    await act(async () => { await runtime.flush() })
    expect(restore).toHaveBeenCalledOnce()
  })
})

it('stands for a tab that shows a file with the icon of the file\'s type, on the strip and in 「⌄ n」', async () => {
  const find = ({ name }: { readonly name: string }): string => `/icons/${name}.svg`
  onTestFinished(provideFileIcons({ getSnapshot: () => find, subscribe: () => () => {} }))
  const { canvas, stage, menus, store } = await mountWithNotes()
  act(() => { canvas.registerType(testNoteType({ priority: 'extension', iconFile: state => state.note })) })
  const note = await addNote(canvas, '/work/a.ts', false)
  await opened(canvas.addComponent(note.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: '/work/b.md' } }, { userInitiated: false }))
  const card = cardElement(stage.container, note.cardId)
  const icons = [...card.querySelectorAll('[role="tab"] img[data-file-icon]')].map(image => image.getAttribute('src'))
  expect(icons).toEqual(['/icons/a.ts.svg', '/icons/b.md.svg'])
  const target = { kind: 'canvas-card-tabs', value: { canvasId: store.snapshot.canvases[0]?.id, cardId: note.cardId } }
  const items = await menus.actions(target as never)
  expect(items.slice(0, 2).map(item => item.icon)).toEqual(['/work/a.ts', '/work/b.md'].map(value => ({ key: 'openatelier.canvas.tab-file', value })))
})

describe('the card\'s state (K9, S16)', () => {
  it('writes each tab\'s state in 「⌄ n」, the selected tab keeping its chip', async () => {
    const waiting = new ValueSource<TabActivity | undefined>({ kind: 'approval' })
    const { canvas, stage, menus, store } = await mountWithNotes()
    act(() => { canvas.registerType(testNoteType({ priority: 'extension', status: ref => ref.state.note === 'b' ? waiting : IDLE_ACTIVITY })) })
    const note = await addNote(canvas, 'a', false)
    await opened(canvas.addComponent(note.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: false }))
    const card = cardElement(stage.container, note.cardId)
    expect(card.getAttribute('data-oa-status')).toBe('approval')
    expect(card.querySelector('[aria-selected="true"] [data-oa-status-chip="approval"]')).not.toBeNull()
    expect(card.querySelector('[data-oa-tab-mark="approval"]')).toBeNull()
    const target = { kind: 'canvas-card-tabs', value: { canvasId: store.snapshot.canvases[0]?.id, cardId: note.cardId } }
    const items = await menus.actions(target as never)
    expect(items.slice(0, 2).map(item => [item.note, item.noteStyle])).toEqual([[undefined, undefined], ['Needs approval', 'tag']])
  })

  it('draws neither a strip nor a dimmed body over a kind that says itself that its host is offline', async () => {
    const { canvas, stage, hostLink } = await mountWithNotes()
    act(() => { canvas.registerType({ ...testNoteType({ priority: 'extension' }), saysOffline: true }) })
    const note = await addNote(canvas, 'a', false)
    const card = cardElement(stage.container, note.cardId)
    act(() => { hostLink.set({ state: 'reconnecting', since: 1 }) })
    expect(card.getAttribute('data-oa-status')).toBe('offline')
    expect(card.querySelector('[data-oa-read-only="offline"]')).not.toBeNull()
    expect(card.querySelector('[data-oa-status-strip], [data-stale]')).toBeNull()
  })

  it('lights the frame by the tab\'s state, and while the host is offline greys it, keeps the body and takes its actions', async () => {
    const activity = new ValueSource<TabActivity | undefined>(undefined)
    const { canvas, stage, hostLink, reconnect } = await mountWithNotes()
    act(() => { canvas.registerType(testNoteType({ priority: 'extension', status: () => activity })) })
    const note = await addNote(canvas, 'a', false)
    const card = cardElement(stage.container, note.cardId)
    expect(card.hasAttribute('data-oa-status')).toBe(false)
    act(() => { activity.set({ kind: 'approval' }) })
    expect([card.getAttribute('data-oa-status'), card.getAttribute('data-oa-status-light')]).toEqual(['approval', 'glow'])
    expect(card.querySelector('[data-oa-status-chip]')?.textContent).toBe('Needs approval')
    expect(card.querySelector('[data-oa-status-flow]')?.getAttribute('data-oa-status-flow')).toBe('waiting')
    act(() => { activity.set({ kind: 'running', since: Date.now() }) })
    expect(card.querySelector('[data-oa-status-flow]')?.getAttribute('data-oa-status-flow')).toBe('running')
    expect(card.querySelector('[data-oa-status-time]')?.textContent).toBe('0:00')
    const body = card.querySelector('[data-testid="note-body"]')
    act(() => { hostLink.set({ state: 'reconnecting', since: 1 }) })
    expect(card.getAttribute('data-oa-status')).toBe('offline')
    expect(card.querySelector('[data-oa-status-chip]')?.textContent).toBe('Offline')
    // The same body stays, dimmed, under the strip that stands for its input.
    expect(card.querySelector('[data-testid="note-body"]')).toBe(body)
    expect(card.querySelector('[data-oa-status-strip="offline"]')?.textContent).toBe('Backend offline · reconnecting')
    const input = stage.view.getByTestId('note-input')
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    input.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    fireEvent.click(stage.view.getByRole('button', { name: 'edit' }))
    await act(async () => {})
    expect(editResult).not.toHaveBeenCalled()
    expect(stage.view.getByTestId('note-body').textContent).toContain('note:a')
    act(() => { hostLink.set({ state: 'failed', since: 1, atStart: false }) })
    fireEvent.click(stage.view.getByRole('button', { name: 'Retry' }))
    expect(reconnect).toHaveBeenCalledOnce()
    act(() => { hostLink.set({ state: 'connected', since: 2 }) })
    expect(card.getAttribute('data-oa-status')).toBe('running')
    expect(card.querySelector('[data-oa-status-strip]')).toBeNull()
  })
})

describe('a host not reached yet (K9 补)', () => {
  it('mounts no body until the window has reached the tab\'s host, shows nothing on the card meanwhile, then mounts it', async () => {
    const { canvas, stage, hostLink } = await mountWithNotes()
    act(() => { hostLink.set({ state: 'starting', since: 0 }) })
    const note = await addNote(canvas, 'a', false)
    const card = cardElement(stage.container, note.cardId)
    expect(card.querySelector('[data-testid="note-body"]')).toBeNull()
    expect(card.querySelector('[data-oa-connecting]')).not.toBeNull()
    expect(card.hasAttribute('data-oa-status')).toBe(false)
    expect(card.querySelector('[data-oa-status-chip]')).toBeNull()
    act(() => { hostLink.set({ state: 'connected', since: 1 }) })
    expect(card.querySelector('[data-testid="note-body"]')).not.toBeNull()
    expect(card.querySelector('[data-oa-connecting]')).toBeNull()
    // Reached once, a drop keeps the body read only (S16 三).
    act(() => { hostLink.set({ state: 'reconnecting', since: 2 }) })
    expect(card.querySelector('[data-testid="note-body"]')).not.toBeNull()
    expect(card.getAttribute('data-oa-status')).toBe('offline')
  })
})

describe('camera', () => {
  it('starts from the camera the canvas was left at', async () => {
    const left: CanvasRecord = {
      id: brandString<CanvasId>('canvas-ui'), name: 'Canvas 1', color: 'purple', order: 0, isDefault: true, status: 'open',
      view: { camera: { x: 5, y: 6, zoom: 0.5 } },
    }
    const store = new MemoryCanvasStore({ canvases: [left], cards: [], components: [] })
    const { stage, zoomChip } = await mountWithNotes({ store })
    expect(stage.container.querySelector('[data-oa-world]')?.getAttribute('style')).toContain('scale(0.5)')
    expect(zoomChip.container.textContent).toBe('50%')
  })
})
