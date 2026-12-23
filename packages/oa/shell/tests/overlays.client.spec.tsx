// @vitest-environment jsdom
/** The bar at the bottom centre and the confirmation (G3): their models, where a confirmation goes, and how both answer. */
import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { strongValues, type ConfirmRequest } from '../src/contract.ts'
import { ConfirmDialog, ToastBar } from '../src/client/Overlays.tsx'
import { CONFIRM_GAP_PX, ConfirmModel, placeConfirm, ToastModel, WINDOW_MARGIN_PX } from '../src/client/overlay-models.ts'

const t = (key: string) => key

describe('the bar at the bottom centre', () => {
  let clock = 0
  beforeEach(() => {
    vi.useFakeTimers()
    clock = 0
  })
  afterEach(() => { vi.useRealTimers() })
  const later = (ms: number) => {
    clock += ms
    vi.advanceTimersByTime(ms)
  }

  it('shows one at a time, goes after its time, and a handle only takes its own bar away', () => {
    const toasts = new ToastModel(() => clock)
    const first = toasts.show({ kind: 'hint', text: 'one', ms: 1000 })
    toasts.show({ kind: 'hint', text: 'two', ms: 1000 })
    first.dismiss()
    expect(toasts.shown.getSnapshot()?.request.text).toBe('two')
    later(999)
    expect(toasts.shown.getSnapshot()).toBeDefined()
    later(1)
    expect(toasts.shown.getSnapshot()).toBeUndefined()
  })

  it('stands still while held and runs on with what was left', () => {
    const toasts = new ToastModel(() => clock)
    toasts.show({ kind: 'undo', text: 'closed', ms: 1000 })
    const seq = toasts.shown.getSnapshot()?.seq ?? 0
    later(400)
    toasts.hold(seq, true)
    expect(toasts.shown.getSnapshot()).toMatchObject({ leftMs: 600, held: true })
    later(5000)
    expect(toasts.shown.getSnapshot()).toBeDefined()
    toasts.hold(seq, false)
    later(599)
    expect(toasts.shown.getSnapshot()).toBeDefined()
    later(1)
    expect(toasts.shown.getSnapshot()).toBeUndefined()
  })

  it('undoes once and goes; a stale bar does nothing', () => {
    const toasts = new ToastModel(() => clock)
    const onUndo = vi.fn()
    toasts.show({ kind: 'undo', text: 'closed', ms: 1000, onUndo })
    const seq = toasts.shown.getSnapshot()?.seq ?? 0
    toasts.undo(seq)
    toasts.undo(seq)
    toasts.hold(seq, true)
    expect(onUndo).toHaveBeenCalledOnce()
    expect(toasts.shown.getSnapshot()).toBeUndefined()
  })

  it('draws the undo bar: Undo undoes, × closes, the pointer holds it', () => {
    const toasts = new ToastModel(() => clock)
    const onUndo = vi.fn()
    const view = render(<ToastBar toasts={toasts} t={t} />)
    act(() => { toasts.show({ kind: 'undo', text: 'closed a card', ms: 5000, onUndo, undoTitle: '⌘Z' }) })
    const bar = view.container.querySelector('[data-oa-toast=undo]')
    expect(bar?.textContent).toContain('closed a card')
    fireEvent.pointerEnter(bar as Element)
    expect(toasts.shown.getSnapshot()?.held).toBe(true)
    fireEvent.pointerLeave(bar as Element)
    expect(toasts.shown.getSnapshot()?.held).toBe(false)
    fireEvent.click(view.getByText('toast.undo'))
    expect(onUndo).toHaveBeenCalledOnce()
    expect(view.container.querySelector('[data-oa-toast]')).toBeNull()
    act(() => { toasts.show({ kind: 'undo', text: 'again', ms: 5000, onUndo }) })
    fireEvent.click(view.getByLabelText('toast.close'))
    expect(view.container.querySelector('[data-oa-toast]')).toBeNull()
    expect(onUndo).toHaveBeenCalledOnce()
  })

  it('draws a hint with its icon and the second half after a separator', () => {
    const toasts = new ToastModel(() => clock)
    const view = render(<ToastBar toasts={toasts} t={t} />)
    act(() => { toasts.show({ kind: 'hint', icon: 'lock', text: 'does nothing', detail: '⌘ + drag', ms: 2200 }) })
    const hint = view.container.querySelector('[data-oa-toast=hint]')
    expect(hint?.querySelector('svg')).not.toBeNull()
    expect(hint?.textContent).toBe('does nothing⌘ + drag')
    act(() => { later(2200) })
    expect(view.container.querySelector('[data-oa-toast]')).toBeNull()
  })

  it.each([
    [undefined, 'general/locked'], ['lock', 'general/locked'], ['warning', 'status/warning'], ['link', 'link-chain'],
  ] as const)('draws a hint asking for the %s icon with %s', (icon, drawing) => {
    const toasts = new ToastModel(() => clock)
    const view = render(<ToastBar toasts={toasts} t={t} />)
    act(() => { toasts.show({ kind: 'hint', ...icon === undefined ? {} : { icon }, text: 'pick a card' }) })
    expect(view.container.querySelector('[data-oa-toast=hint] svg')?.getAttribute('data-oa-icon')).toBe(drawing)
  })

  it('explains Undo in a tooltip above the bar instead of a native title, and draws none without the explanation', () => {
    const toasts = new ToastModel(() => clock)
    const view = render(<ToastBar toasts={toasts} t={t} />)
    act(() => { toasts.show({ kind: 'undo', text: 'closed a card', ms: 5000, onUndo: vi.fn(), undoTitle: 'Reopen with ⇧⌘T later' }) })
    const undo = view.getByText('toast.undo')
    expect(undo.getAttribute('title')).toBeNull()
    fireEvent.keyDown(document.body, { key: 'Tab' })
    fireEvent.focus(undo)
    expect(view.getByRole('tooltip').textContent).toBe('Reopen with ⇧⌘T later')
    // On the window's bottom edge the tip goes up, never off the window.
    expect(view.getByRole('tooltip').closest('[data-side]')?.getAttribute('data-side')).toBe('top')
    fireEvent.blur(undo)
    act(() => { toasts.show({ kind: 'undo', text: 'again', ms: 5000, onUndo: vi.fn() }) })
    fireEvent.focus(view.getByText('toast.undo'))
    expect(view.queryByRole('tooltip')).toBeNull()
  })

  it('keeps a bar without a time until it is dismissed, the pointer and the clock leaving it be (L1)', () => {
    const toasts = new ToastModel(() => clock)
    const view = render(<ToastBar toasts={toasts} t={t} />)
    let handle!: ReturnType<ToastModel['show']>
    act(() => { handle = toasts.show({ kind: 'hint', text: 'pick a card to link' }) })
    const hint = view.container.querySelector('[data-oa-toast=hint]')
    fireEvent.pointerEnter(hint as Element)
    fireEvent.pointerLeave(hint as Element)
    act(() => { later(60_000) })
    expect(view.container.querySelector('[data-oa-toast=hint]')).not.toBeNull()
    act(() => { toasts.show({ kind: 'undo', text: 'no ring without a time' }) })
    expect(view.container.querySelector('[data-oa-toast=undo] circle')).toBeNull()
    act(() => { handle.dismiss() })
    expect(view.container.querySelector('[data-oa-toast=undo]')).not.toBeNull()
  })

  it('shakes the bar again at each nudge, and a nudge on a replaced bar does nothing', () => {
    const toasts = new ToastModel(() => clock)
    const view = render(<ToastBar toasts={toasts} t={t} />)
    let first!: ReturnType<ToastModel['show']>
    act(() => { first = toasts.show({ kind: 'hint', text: 'pick a card' }) })
    const nudgeOf = () => view.container.querySelector('[data-oa-toast]')?.getAttribute('data-oa-nudge')
    expect(nudgeOf()).toBeNull()
    act(() => { first.nudge() })
    const once = nudgeOf()
    act(() => { first.nudge() })
    expect([once, nudgeOf()].toSorted()).toEqual(['even', 'odd'])
    act(() => { toasts.show({ kind: 'hint', text: 'another' }) })
    act(() => { first.nudge() })
    expect(nudgeOf()).toBeNull()
  })
})

describe('where a confirmation goes', () => {
  const window = { width: 1440, height: 900 }
  const size = { width: 420, height: 200 }
  const anchor = { x: 1000, y: 100, width: 120, height: 30 }

  it('goes below its anchor first, lined up with the edge asked for', () => {
    expect(placeConfirm(anchor, 'start', size, window)).toEqual({ left: 1000, top: 130 + CONFIRM_GAP_PX })
    expect(placeConfirm(anchor, 'end', size, window)).toEqual({ left: 1120 - 420, top: 130 + CONFIRM_GAP_PX })
  })

  it('goes above when it does not fit below, and never past the window', () => {
    const low = { x: 10, y: 800, width: 40, height: 30 }
    expect(placeConfirm(low, 'start', size, window)).toEqual({ left: 10, top: 800 - CONFIRM_GAP_PX - 200 })
    expect(placeConfirm({ ...low, x: 1400 }, 'start', size, window).left).toBe(1440 - WINDOW_MARGIN_PX - 420)
    expect(placeConfirm({ ...low, x: -50 }, 'end', size, window).left).toBe(WINDOW_MARGIN_PX)
    const tall = { width: 420, height: 890 }
    expect(placeConfirm({ x: 0, y: 400, width: 10, height: 10 }, 'start', tall, window).top).toBe(WINDOW_MARGIN_PX)
  })
})

describe('the confirmation', () => {
  const question: ConfirmRequest = {
    title: 'Delete the canvas?',
    warning: true,
    body: 'Its cards go too.',
    itemsTitle: 'Still running',
    items: [{ icon: <i>chat</i>, label: 'Chat A', where: 'Canvas 1', state: 'running', tone: 'attention', after: 'will stop' }],
    note: 'It can be restored for 30 days.',
    confirmLabel: 'Delete',
    danger: true,
    anchor: { x: 20, y: 20, width: 100, height: 24 },
    align: 'start',
  }

  it('a new question answers the open one no; disposing answers no', async () => {
    const confirm = new ConfirmModel()
    const first = confirm.ask(question)
    const second = confirm.ask(question)
    await expect(first).resolves.toBe(false)
    confirm.answer(true)
    await expect(second).resolves.toBe(true)
    const third = confirm.ask(question)
    confirm.dispose()
    await expect(third).resolves.toBe(false)
  })

  it('picks neither answer when something is lost, keeps Tab inside and answers', async () => {
    const confirm = new ConfirmModel()
    const view = render(<ConfirmDialog confirm={confirm} t={t} />)
    let answer: Promise<boolean> = Promise.resolve(false)
    act(() => { answer = confirm.ask(question) })
    const box = view.getByRole('alertdialog')
    expect(box.textContent).toContain('Chat A')
    expect(box.textContent).toContain('will stop')
    const [cancel, go] = [...box.querySelectorAll('button')]
    expect(document.activeElement).toBe(box)
    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(go)
    box.focus()
    fireEvent.keyDown(box, { key: 'Tab' })
    expect(document.activeElement).toBe(cancel)
    fireEvent.keyDown(cancel as Element, { key: 'Tab' })
    expect(document.activeElement).toBe(go)
    fireEvent.keyDown(go as Element, { key: 'Tab' })
    expect(document.activeElement).toBe(cancel)
    fireEvent.keyDown(cancel as Element, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(go)
    fireEvent.click(go as Element)
    await expect(answer).resolves.toBe(true)
    expect(view.queryByRole('alertdialog')).toBeNull()
  })

  it('gives the answer the keyboard and says the keys only when it loses nothing (S14 图 08)', () => {
    const confirm = new ConfirmModel()
    const view = render(<ConfirmDialog confirm={confirm} t={t} />)
    act(() => { void confirm.ask({ ...question, danger: false }) })
    const [cancel, yes] = [...view.getByRole('alertdialog').querySelectorAll('button')]
    expect(document.activeElement).toBe(yes)
    expect([cancel?.textContent, yes?.textContent]).toEqual(['confirm.cancelEsc', 'Delete↩'])
    act(() => { void confirm.ask(question) })
    const [dangerCancel, dangerYes] = [...view.getByRole('alertdialog').querySelectorAll('button')]
    expect(document.activeElement).toBe(view.getByRole('alertdialog'))
    expect([dangerCancel?.textContent, dangerYes?.textContent]).toEqual(['confirm.cancel', 'Delete'])
    act(() => { confirm.answer(false) })
  })

  it('makes both answers alike and picks neither for what cannot be taken back', () => {
    const confirm = new ConfirmModel()
    const view = render(<ConfirmDialog confirm={confirm} t={t} />)
    act(() => { void confirm.ask({ ...question, danger: false, isEven: true }) })
    const box = view.getByRole('alertdialog')
    const [cancel, yes] = [...box.querySelectorAll('button')]
    expect(document.activeElement).toBe(box)
    expect([cancel?.textContent, yes?.textContent]).toEqual(['confirm.cancel', 'Delete'])
    expect(yes?.className).toBe(cancel?.className)
    act(() => { confirm.answer(false) })
  })

  it('draws the asker\'s figure under the title, before the body (S14 图 08)', () => {
    const confirm = new ConfirmModel()
    const view = render(<ConfirmDialog confirm={confirm} t={t} />)
    act(() => { void confirm.ask({ ...question, figure: <svg data-figure='' /> }) })
    const box = view.getByRole('alertdialog')
    const [title, figure, body] = [box.querySelector('h4'), box.querySelector('[data-figure]'), view.getByText('Its cards go too.')]
    expect(figure).not.toBeNull()
    expect(title?.compareDocumentPosition(figure as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(figure?.compareDocumentPosition(body)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    act(() => { confirm.answer(false) })
  })

  it('draws a body in paragraphs, its strong runs bold, as a translated template fills them in (S14 图 08)', () => {
    const confirm = new ConfirmModel()
    const view = render(<ConfirmDialog confirm={confirm} t={t} />)
    const moved = strongValues('有 {count}在范围外：{names}。会挪进来。', { count: '2 张卡', names: '「对话」「周报」' })
    expect(moved).toEqual([
      { text: '有 ' }, { text: '2 张卡', isStrong: true }, { text: '在范围外：' }, { text: '「对话」「周报」', isStrong: true },
      { text: '。会挪进来。' },
    ])
    act(() => { void confirm.ask({ ...question, body: [[{ text: '画布只往右长。' }], moved] }) })
    const paragraphs = [...view.getByRole('alertdialog').querySelectorAll('p')].slice(0, 2)
    expect(paragraphs.map(paragraph => paragraph.textContent)).toEqual(['画布只往右长。', '有 2 张卡在范围外：「对话」「周报」。会挪进来。'])
    expect([...paragraphs[1]!.querySelectorAll('b')].map(strong => strong.textContent)).toEqual(['2 张卡', '「对话」「周报」'])
    act(() => { confirm.answer(false) })
  })

  it('draws its lines right under the body, each after a dot of its colour, before the items (S9 五)', () => {
    const confirm = new ConfirmModel()
    const view = render(<ConfirmDialog confirm={confirm} t={t} />)
    const lines = [{ color: 'var(--kind-code)', text: '代码文件 → 「session.ts」' }, { color: 'var(--kind-chat)', text: '「周报」 → 对话' }]
    act(() => { void confirm.ask({ ...question, lines, items: [{ label: 'notes.md', state: 'not saved', tone: 'attention' }] }) })
    const drawn = [...view.getByRole('alertdialog').querySelectorAll<HTMLElement>('[data-oa-confirm-line]')]
    expect(drawn.map(line => line.textContent)).toEqual(lines.map(line => line.text))
    expect(drawn.map(line => line.querySelector<HTMLElement>('span')?.style.getPropertyValue('--oa-line-color'))).toEqual(lines.map(line => line.color))
    expect(view.getByText('Its cards go too.').compareDocumentPosition(drawn[0] as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(drawn[1]?.compareDocumentPosition(view.getByText('notes.md'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    act(() => { confirm.answer(false) })
  })

  it('leaves a template value it is not given as written', () => {
    expect(strongValues('{count} of {total}', { count: '3' })).toEqual([{ text: '3', isStrong: true }, { text: ' of {total}' }])
  })

  it('puts the asker\'s icon before the title, and the amber warning in its place when something is unfinished', () => {
    const confirm = new ConfirmModel()
    const view = render(<ConfirmDialog confirm={confirm} t={t} />)
    act(() => { void confirm.ask({ ...question, warning: false, titleIcon: <svg data-title-icon='' /> }) })
    expect(view.getByRole('alertdialog').querySelector('h4 [data-title-icon]')).not.toBeNull()
    act(() => { void confirm.ask({ ...question, titleIcon: <svg data-title-icon='' /> }) })
    const title = view.getByRole('alertdialog').querySelector('h4')
    expect(title?.querySelector('[data-title-icon]')).toBeNull()
    expect(title?.querySelector('[data-oa-icon="status/warning"]')).not.toBeNull()
    act(() => { confirm.answer(false) })
  })

  it('goes to an item from its link: the question is answered no and closes first (S13 §6.3)', async () => {
    const confirm = new ConfirmModel()
    const view = render(<ConfirmDialog confirm={confirm} t={t} />)
    const run = vi.fn(() => { expect(view.queryByRole('alertdialog')).not.toBeNull() })
    let answer: Promise<boolean> = Promise.resolve(true)
    const item = { label: 'session.ts', state: 'not saved', tone: 'attention' as const, go: { label: 'Go see', run } }
    act(() => { answer = confirm.ask({ ...question, items: [item] }) })
    act(() => { fireEvent.click(view.getByRole('button', { name: 'Go see' })) })
    await expect(answer).resolves.toBe(false)
    expect(run).toHaveBeenCalledOnce()
    expect(view.queryByRole('alertdialog')).toBeNull()
  })

  it.each([
    ['Escape', (view: ReturnType<typeof render>) => { fireEvent.keyDown(view.getByRole('alertdialog'), { key: 'Escape' }) }],
    ['a press outside', (view: ReturnType<typeof render>) => {
      fireEvent.pointerDown(view.container.querySelector('[data-oa-confirm-backdrop]') as Element)
    }],
    ['Cancel', (view: ReturnType<typeof render>) => { fireEvent.click(view.getByText('confirm.cancel')) }],
  ])('answers no on %s', async (_, act_) => {
    const confirm = new ConfirmModel()
    const view = render(<ConfirmDialog confirm={confirm} t={t} />)
    let answer: Promise<boolean> = Promise.resolve(true)
    act(() => { answer = confirm.ask({ ...question, danger: false, warning: false, items: [] }) })
    act_(view)
    await expect(answer).resolves.toBe(false)
  })
})
