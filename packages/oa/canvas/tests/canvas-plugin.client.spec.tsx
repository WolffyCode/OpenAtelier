// @vitest-environment jsdom
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { act, fireEvent } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { SHELL_STAGE_SLOT } from '@openatelier/shell/client/contract'
import * as canvasPlugin from '../src/client/index.ts'
import type { CanvasService, SceneRequest } from '../src/contract.ts'
import { newComponentRecord } from '../src/records.ts'
import type { CanvasId, CardId, ComponentId } from '../src/types.ts'
import { capturedPointers, cardFadedOut, mountCanvasUi, MemoryCanvasStore, prepareCanvasRuntime } from './support/canvas-ui.client.tsx'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'
import { stubWebLocks } from './support/waiting-writes.client.ts'

const NOTE = testNoteType().implementation

function request(session: string): SceneRequest {
  return { scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session: brandString<OaSessionId>(session) } } }
}

async function settled(run: () => Promise<unknown>): Promise<void> {
  await act(async () => { await run() })
}

function stageRoot(container: HTMLElement): HTMLElement {
  const root = container.querySelector('[data-oa-canvas]')
  if (!(root instanceof HTMLElement)) throw new Error('no stage')
  return root
}

describe('ctx.canvas', () => {
  it('reveals the original card when a kind starts the same content twice', async () => {
    const { canvas, buttons } = await mountCanvasUi()
    const start = vi.fn(() => ({ note: 'shared' }))
    act(() => { canvas.registerType(testNoteType({ start })) })
    const button = buttons.get('kind:' + TEST_NOTE_KIND)
    if (button === undefined) throw new Error('missing kind button')
    await act(async () => { button.press(document.body) })
    const original = canvas.components.getSnapshot()[0]
    if (original === undefined) throw new Error('missing first tab')
    await act(async () => { button.press(document.body) })
    expect(start).toHaveBeenCalledTimes(2)
    expect(canvas.components.getSnapshot()).toEqual([original])
    expect(canvas.focused.getSnapshot()?.cardId).toBe(original.cardId)
  })

  it('follows grid registrations on the bar and starts a fresh card of that kind without a grid', async () => {
    const { canvas, buttons } = await mountCanvasUi()
    const id = 'kind:' + TEST_NOTE_KIND
    expect(buttons.has(id)).toBe(false)
    let release = (): void => {}
    let nextNote = 0
    const type = testNoteType({ start: () => ({ note: String(++nextNote) }) })
    act(() => { release = canvas.registerType(type) })
    expect(buttons.get(id)).toMatchObject({ group: 'cards', icon: 'g-note', color: 'apricot', order: 0 })
    await act(async () => { buttons.get(id)?.press(document.body) })
    await expect.poll(() => canvas.components.getSnapshot().map(tab => tab.kind)).toEqual([TEST_NOTE_KIND])
    await act(async () => { buttons.get(id)?.press(document.body) })
    await expect.poll(() => new Set(canvas.components.getSnapshot().map(tab => tab.cardId)).size).toBe(2)
    act(() => { release() })
    expect(buttons.has(id)).toBe(false)
    act(() => { canvas.registerType(testNoteType({ inGrid: false })) })
    expect(buttons.has(id)).toBe(false)
  })

  it('serves the contract: open, canOpen, reveal, close, and the published views', async () => {
    const { canvas, menus } = await mountCanvasUi()
    const canOpen = canvas.canOpen(request('a'))
    expect(canOpen.getSnapshot()).toBe(false)
    await settled(() => canvas.open(request('a'), { userInitiated: true }))
    expect(menus.notices).toEqual(['This kind of content cannot be shown on the canvas yet'])
    act(() => { canvas.registerType(testNoteType()) })
    expect(canOpen.getSnapshot()).toBe(true)
    let opened: Awaited<ReturnType<CanvasService['open']>> | undefined
    await settled(async () => { opened = await canvas.open(request('a'), { userInitiated: true }) })
    if (opened?.status !== 'opened') throw new Error('not opened')
    const { cardId, componentId } = opened
    await settled(() => canvas.addComponent(cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: false }))
    expect(canvas.cards.getSnapshot()[0]?.componentIds).toHaveLength(2)
    expect(canvas.components.getSnapshot().map(component => component.state)).toEqual([{ note: 'a' }, { note: 'b' }])
    expect(canvas.currentCanvas.getSnapshot()).toBe('canvas-ui')
    await settled(() => canvas.reveal(componentId, { userInitiated: true, focus: true }))
    expect(canvas.focused.getSnapshot()).toEqual({ cardId, componentId })
    let isClosed = false
    await settled(async () => { isClosed = await canvas.close(cardId) })
    expect(isClosed).toBe(true)
    expect(canvas.cards.getSnapshot()[0]?.status).toBe('closed')
  })

  it('makes the focused component the Session command target', async () => {
    const { canvas, runtime } = await mountCanvasUi()
    act(() => { canvas.registerType(testNoteType()) })
    let opened: Awaited<ReturnType<CanvasService['createCard']>> | undefined
    await settled(async () => {
      opened = await canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false })
    })
    if (opened?.status !== 'opened') throw new Error('not opened')
    const session = await runtime.sessions.add({ id: 'session-a' })
    const { surfaces } = runtime.ctx.uiSession
    const release = surfaces.register({ sessionId: session, element: document.createElement('div'), kind: 'embedded', instance: opened.componentId })
    expect(surfaces.commandTarget.getSnapshot()).toBeUndefined()
    const { componentId } = opened
    await settled(() => canvas.reveal(componentId, { userInitiated: true, focus: true }))
    expect(surfaces.commandTarget.getSnapshot()).toBe(session)
    release()
  })

  it('owns ⌘W and ⌘R for the right Sidebar while installed', async () => {
    const { canvas, sidebar, dispose } = await mountCanvasUi()
    act(() => { canvas.registerType(testNoteType()) })
    await settled(() => canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: true }))
    const context = { target: null, region: 'page', modal: null } as const
    const focused = canvas.focused.getSnapshot()
    if (focused === undefined) throw new Error('no focus')
    await settled(async () => {
      const closing = canvas.close(focused.cardId)
      expect(sidebar.handler?.resolve('close', context)).toEqual({ status: 'blocked', reason: 'This tab is closing' })
      await closing
      await canvas.reveal(focused.componentId, { userInitiated: true, focus: false })
    })
    const resolution = sidebar.handler?.resolve('close', context)
    if (resolution?.status !== 'handled') throw new Error('not handled')
    await settled(async () => { resolution.run() })
    await cardFadedOut()
    expect(canvas.cards.getSnapshot()[0]?.status).toBe('closed')
    expect(sidebar.handler?.resolve('refresh', context)).toEqual({ status: 'blocked', reason: 'Canvas tabs cannot be refreshed in this version yet' })
    expect(sidebar.handler?.resolve('close', context)).toEqual({ status: 'blocked', reason: 'Select a tab first' })
    await dispose()
    expect(sidebar.handler).toBeUndefined()
  })

  it('holds the Session focus while installed, and lets it go on dispose', async () => {
    const { runtime, dispose, stage } = await mountCanvasUi()
    const commandInstance = { getSnapshot: () => undefined, subscribe: () => () => {} }
    expect(() => runtime.ctx.uiSession.surfaces.registerFocusOwner({ commandInstance })).toThrow()
    await dispose()
    expect(stage.container.querySelector('[data-oa-canvas]')).toBeNull()
    const release = runtime.ctx.uiSession.surfaces.registerFocusOwner({ commandInstance })
    release()
    expect(runtime.ctx.get('canvas')).toBeUndefined()
  })

  it('fails to install when the canvas cannot be opened, and when the store stream fails first', async () => {
    const failing = new MemoryCanvasStore()
    failing.ensureCanvas = async () => ({ ok: false, error: new Error('no disk') }) as never
    await expect(mountCanvasUi({ store: failing })).rejects.toThrow('canvas: opening the canvas failed')
    const broken = new MemoryCanvasStore()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    broken.follow = async function* follow(): AsyncIterable<never> {
      await Promise.resolve()
      throw new Error('stream broke')
    } as never
    await expect(mountCanvasUi({ store: broken })).rejects.toThrow()
    expect(error).toHaveBeenCalledWith('canvas: the canvas store stream failed', expect.anything())
    error.mockRestore()
  })

  it('reports a write the Host refuses and shows nothing of it', async () => {
    const { canvas, store, stage } = await mountCanvasUi()
    store.write = async () => ({ ok: false, error: new Error('refused') }) as never
    await expect(act(async () => { await canvas.createCard({ userInitiated: true }) })).rejects.toThrow('canvas: writing cards failed')
    expect(stage.container.querySelectorAll('[data-oa-card]')).toHaveLength(0)
  })
})

describe('cards on screen', () => {
  async function withNotes() {
    const mounted = await mountCanvasUi()
    act(() => {
      mounted.canvas.registerType(testNoteType({
        title: ref => ({ getSnapshot: () => `Note ${ref.state.note}`, subscribe: () => () => {} }),
      }))
    })
    return mounted
  }

  it('shows the live title and the kind\'s glyph, a grid tab with its kinds, and a waiting tab while init runs', async () => {
    const { canvas, stage } = await withNotes()
    await settled(() => canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'x' } }, userInitiated: false }))
    expect(stage.container.textContent).toContain('Note x')
    const glyph = stage.container.querySelector('[data-oa-card] [data-oa-icon="g-note"]')
    expect(glyph?.getAttribute('width')).toBe('16')
    await settled(() => canvas.createCard({ userInitiated: false }))
    expect(stage.container.textContent).toContain('New tab')
    const tile = stage.container.querySelector(`[data-oa-grid] [data-kind="${TEST_NOTE_KIND}"]`)
    expect(tile?.textContent).toBe('Note')
    expect(tile?.querySelector('[data-oa-icon="g-note"]')?.getAttribute('width')).toBe('24')
    const init = Promise.withResolvers<{ note: string }>()
    let pending: Promise<unknown> = Promise.resolve()
    await settled(async () => {
      pending = canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init: () => init.promise }, userInitiated: false })
      await Promise.resolve()
    })
    // A tab being made is named by its kind; the chip and the skeleton say it is being made (S7 正在创建).
    expect(stage.container.querySelector('[data-oa-status-chip="creating"]')).not.toBeNull()
    expect(stage.container.querySelector('[data-oa-skeleton="creating"]')).not.toBeNull()
    init.resolve({ note: 'made' })
    await settled(() => pending)
    expect(stage.container.textContent).toContain('Note made')
  })

  it('says which tabs cannot open: no plugin, a broken state, and an unarchive that fails', async () => {
    const card = { id: brandString<CardId>('card'), canvasId: brandString<CanvasId>('canvas-ui'), x: 0, y: 0, w: 300, h: 200, z: 1, status: 'open' as const }
    const orphan = newComponentRecord({ id: brandString<ComponentId>('k1'), cardId: card.id, order: 0, kind: 'other.kind', state: null })
    const broken = newComponentRecord({ id: brandString<ComponentId>('k2'), cardId: card.id, order: 1, kind: TEST_NOTE_KIND, state: 5 })
    const store = new MemoryCanvasStore({ canvases: [], cards: [card], components: [orphan, broken] })
    const archived = { kind: 'archived' as const, restore: () => Promise.reject(new Error('busy')) }
    const { canvas, stage, runtime } = await mountCanvasUi({ store })
    act(() => {
      canvas.registerType(testNoteType({
        availability: () => ({ getSnapshot: () => archived, subscribe: () => () => {} }),
      }))
    })
    const store2Card = store.snapshot.cards[0]
    expect(store2Card?.id).toBe('card')
    expect(stage.container.textContent).toContain('The other.kind plugin was removed')
    // The tab stays where it was and shows the warning in its kind's place (卡片实现规格 3.4).
    expect(stage.container.querySelector('[role="tab"] [data-oa-icon="status/warning"]')).not.toBeNull()
    const tabs = stage.container.querySelectorAll('[role="tab"]')
    fireEvent.click(tabs[1] ?? stage.container)
    await settled(() => runtime.flush())
    expect(stage.container.textContent).toContain('Its saved state doesn’t fit this version')
    await settled(() => canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'old' } }, userInitiated: false }))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    fireEvent.click(stage.view.getByRole('button', { name: 'Unarchive' }))
    await settled(() => runtime.flush())
    expect(stage.container.textContent).toContain('Could not unarchive. Try again.')
    error.mockRestore()
  })

  it('opens the card menu on a header and the canvas menu only on the empty canvas', async () => {
    const { canvas, stage, menus, runtime } = await withNotes()
    let cardId: CardId | undefined
    await settled(async () => {
      const result = await canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'x' } }, userInitiated: false })
      if (result.status === 'opened') cardId = result.cardId
    })
    const card = stage.container.querySelector(`[data-oa-card="${String(cardId)}"]`)
    const head = card?.querySelector('[data-oa-card-head]')
    if (!(head instanceof HTMLElement)) throw new Error('no header')
    fireEvent.contextMenu(head, { clientX: 5, clientY: 5 })
    fireEvent.contextMenu(card?.querySelector('[role="status"], [data-oa-card-body]') ?? head, { clientX: 5, clientY: 5 })
    expect(menus.opened.map(entry => entry.target.kind)).toEqual(['canvas-card'])
    const [cardMenu] = menus.opened
    if (cardMenu === undefined) return
    const items = await menus.actions(cardMenu.target)
    expect(items.map(item => item.id)).toContain('add-tab')
    await settled(async () => { await items.find(item => item.id === 'close-card')?.run?.() })
    await cardFadedOut()
    await settled(() => runtime.flush())
    expect(canvas.cards.getSnapshot()[0]?.status).toBe('closed')
  })

  it('unloads the stage before a fading card can write its close', async () => {
    const { canvas, stage, menus, store, dispose } = await mountCanvasUi()
    await settled(() => canvas.createCard({ userInitiated: true }))
    const head = stage.container.querySelector('[data-oa-card-head]')
    if (!(head instanceof HTMLElement)) throw new Error('no header')
    fireEvent.contextMenu(head)
    const [menu] = menus.opened
    if (menu === undefined) throw new Error('no menu')
    const close = (await menus.actions(menu.target)).find(item => item.id === 'close-card')
    if (!close?.run) throw new Error('no close command')
    await settled(async () => { await close.run?.() })
    await dispose()
    await cardFadedOut()
    expect(store.snapshot.cards[0]?.status).toBe('open')
  })

  it('closes a card whose first tab is still waiting from its header menu', async () => {
    const { canvas, stage, menus, runtime, store } = await mountCanvasUi()
    act(() => { canvas.registerType(testNoteType()) })
    const init = Promise.withResolvers<{ note: string }>()
    let opening: Promise<unknown> | undefined
    await settled(async () => {
      opening = canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init: () => init.promise }, userInitiated: true })
      await Promise.resolve()
    })
    const head = stage.container.querySelector('[data-oa-card-head]')
    if (!(head instanceof HTMLElement)) throw new Error('no header')
    fireEvent.contextMenu(head, { clientX: 5, clientY: 5 })
    const [cardMenu] = menus.opened
    if (cardMenu === undefined) throw new Error('no menu')
    const items = await menus.actions(cardMenu.target)
    await settled(async () => { await items.find(item => item.id === 'close-card')?.run?.() })
    await cardFadedOut()
    init.resolve({ note: 'late' })
    await settled(async () => { await opening })
    await settled(() => runtime.flush())
    expect(stage.container.querySelector('[data-oa-card]')).toBeNull()
    expect(store.snapshot.cards).toEqual([])
  })

  it('runs the zoom menu from the chip on the bar: fit all, aim at the focused card, 100%, under the zoom bar', async () => {
    const { canvas, stage, zoomChip, menus } = await withNotes()
    await settled(() => canvas.createCard({ at: { x: 2000, y: 2000 }, first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'far' } }, userInitiated: false }))
    fireEvent.click(zoomChip.view.getByRole('button', { name: /100%/u }))
    const [zoom] = menus.opened
    expect(zoom?.target.kind).toBe('canvas-zoom')
    if (zoom === undefined) return
    const items = await menus.actions(zoom.target)
    expect(items.map(item => [item.id, item.icon?.value, item.afterContent])).toEqual([
      ['fit-all', 'image/fitContent', true], ['reveal-focused', 'general/locate', true], ['actual-size', 'general/refresh', true],
      ['mode-free', 'canvas-infinite', true], ['mode-right', 'canvas-grow-right', true],
      ['mode-down', 'canvas-grow-down', true], ['mode-fixed', 'canvas-fixed', true],
    ])
    const world = stage.container.querySelector('[data-oa-world]')
    if (!(world instanceof HTMLElement)) throw new Error('no world')
    act(() => { void items[0]?.run?.() })
    expect(world.style.transform).not.toBe('translate(0px, 0px) scale(1)')
    act(() => { void items[2]?.run?.() })
    expect(world.style.transform).toContain('scale(1)')
  })

  it('lists the canvas modes in the zoom menu, the current one checked, and greys what a bounded canvas cannot do (S14 三、四)', async () => {
    const { zoomChip, menus } = await withNotes()
    fireEvent.click(zoomChip.view.getByRole('button', { name: /100%/u }))
    const [zoom] = menus.opened
    if (zoom === undefined) throw new Error('no zoom menu')
    const modeRows = (items: readonly MenuAction[]) => items.filter(item => item.id.startsWith('mode-'))
      .map(item => [item.label, item.note, item.checked === true])
    const unlimited = await menus.actions(zoom.target)
    expect(unlimited.find(item => item.id === 'mode-free')?.headingBefore).toEqual({ label: 'Canvas mode' })
    expect(modeRows(unlimited)).toEqual([
      ['Infinite canvas', undefined, true], ['Grow right', 'As tall as the window', false],
      ['Grow down', 'As wide as the window', false], ['One screen', 'This one screen', false],
    ])
    // Nothing focused: aiming at it shows greyed with why.
    expect(unlimited.filter(item => item.disabled === true).map(item => item.id)).toEqual(['reveal-focused'])
    await settled(async () => { await unlimited.find(item => item.id === 'mode-fixed')?.run?.() })
    const fixed = await menus.actions(zoom.target)
    expect(modeRows(fixed).map(([, note, isChecked]) => [note, isChecked])).toEqual([
      [undefined, false], ['As tall as the window', false], ['As wide as the window', false], [undefined, true],
    ])
    expect(fixed.filter(item => item.disabled === true).map(item => [item.id, item.disabledReason])).toEqual([
      ['fit-all', 'Only the infinite canvas zooms'], ['reveal-focused', 'Every card is on this screen'],
      ['actual-size', 'Only the infinite canvas zooms'],
    ])
    await settled(async () => { await fixed.find(item => item.id === 'mode-right')?.run?.() })
    const growing = await menus.actions(zoom.target)
    expect(growing.find(item => item.id === 'reveal-focused')?.disabledReason).toBe('Select a tab first')
  })

  it('follows keyboard focus into a card', async () => {
    const { canvas, stage } = await withNotes()
    let grid: { readonly cardId: CardId; readonly componentId: ComponentId } | undefined
    await settled(async () => {
      const result = await canvas.createCard({ userInitiated: false })
      if (result.status === 'opened') grid = { cardId: result.cardId, componentId: result.componentId }
    })
    const cardId = grid?.cardId
    await settled(() => canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'x' } }, userInitiated: true }))
    const gridButton = stage.view.getByRole('button', { name: /^Note$/u })
    fireEvent.focus(gridButton)
    expect(canvas.focused.getSnapshot()).toEqual(grid)
    const card = stage.container.querySelector(`[data-oa-card="${String(cardId)}"]`)
    expect(card?.getAttribute('style')).toContain('z-index: 3')
    fireEvent.focus(stageRoot(stage.container))
    fireEvent.contextMenu(gridButton)
  })
})

describe('the plugin entry', () => {
  it('mounts its Remote first, installs on it, and unmounts both', async () => {
    onTestFinished(stubWebLocks())
    const { runtime, store } = await prepareCanvasRuntime()
    const unmount = vi.fn(async () => {})
    runtime.remote.$mount = vi.fn(async () => {
      runtime.remote.provideNamespaces({ canvasStore: store })
      return unmount
    })
    const handle = await runtime.mount(canvasPlugin)
    const service = runtime.ctx.get('canvas') as CanvasService
    await settled(async () => {
      const created = await service.createCard({ userInitiated: false })
      if (created.status === 'opened') await service.close(created.cardId)
    })
    expect(store.snapshot.cards[0]?.status).toBe('closed')
    expect(typeof store.snapshot.cards[0]?.closedAt).toBe('number')
    await handle.dispose()
    expect(unmount).toHaveBeenCalledOnce()
    expect(runtime.ctx.get('canvas')).toBeUndefined()
  })

  it('unmounts its Remote when installing fails', async () => {
    const { runtime, store } = await prepareCanvasRuntime()
    store.ensureCanvas = async () => ({ ok: false, error: new Error('no disk') }) as never
    const unmount = vi.fn(async () => {})
    runtime.remote.$mount = vi.fn(async () => {
      runtime.remote.provideNamespaces({ canvasStore: store })
      return unmount
    })
    await expect(runtime.mount(canvasPlugin)).rejects.toThrow()
    expect(unmount).toHaveBeenCalledOnce()
  })
})

describe('placing the stage', () => {
  it('registers into the shell stage once it is declared', async () => {
    const { runtime } = await mountCanvasUi()
    expect(runtime.slots.entriesOfSlot(SHELL_STAGE_SLOT)).toHaveLength(1)
  })
})

describe('body actions', () => {
  const saved = vi.fn()
  function ActionBody({ useComponentInfo }: PropsRuntime<'canvas.component.body'>) {
    const info = useComponentInfo<typeof TEST_NOTE_KIND>()
    const { actions, component } = info
    return <div data-testid='action-body'>
      {component.state.note}
      <button type='button' onClick={() => {
        void actions.setState({ note: 'next' }).then(saved, saved)
      }}>save</button>
      <button type='button' onClick={() => { actions.claimFocus() }}>claim</button>
      <button type='button' onClick={() => { actions.focusTaken(component.focusRequest.getSnapshot().seq) }}>took</button>
      <button type='button' onClick={() => { void actions.close() }}>close me</button>
    </div>
  }

  it('saves state, claims focus, records a taken request, reports a failed save and closes itself', async () => {
    const { canvas, stage, runtime, store } = await mountCanvasUi()
    act(() => {
      canvas.registerType(testNoteType())
      runtime.slots.register({ name: 'canvas.component.body', key: NOTE }, ActionBody)
    })
    let opened: Awaited<ReturnType<CanvasService['createCard']>> | undefined
    await settled(async () => {
      opened = await canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'first' } }, userInitiated: true })
    })
    if (opened?.status !== 'opened') throw new Error('not opened')
    fireEvent.click(stage.view.getByRole('button', { name: 'save' }))
    await settled(() => runtime.flush())
    expect(stage.view.getByTestId('action-body').textContent).toContain('next')
    const { cardId } = opened
    await settled(() => canvas.reveal(cardId, { userInitiated: false, focus: false }))
    fireEvent.pointerDown(stageRoot(stage.container))
    fireEvent.click(stage.view.getByRole('button', { name: 'claim' }))
    expect(canvas.focused.getSnapshot()?.componentId).toBe(opened.componentId)
    fireEvent.click(stage.view.getByRole('button', { name: 'took' }))
    expect(saved).toHaveBeenLastCalledWith({ status: 'written' })
    store.write = async () => ({ ok: false, error: new Error('refused') }) as never
    fireEvent.click(stage.view.getByRole('button', { name: 'save' }))
    await settled(() => runtime.flush())
    expect(saved).toHaveBeenLastCalledWith({ status: 'rejected', reason: 'refused' })
    store.write = MemoryCanvasStore.prototype.write.bind(store)
    fireEvent.click(stage.view.getByRole('button', { name: 'close me' }))
    await settled(() => runtime.flush())
    expect(stage.container.querySelectorAll('[data-oa-card]')).toHaveLength(0)
  })
})

describe('header gestures that do nothing', () => {
  it('ignores ⌘ and right presses on the header, small moves, and a click right after a tab is dragged out', async () => {
    const { canvas, stage, store, runtime } = await mountCanvasUi()
    act(() => { canvas.registerType(testNoteType({ availability: () => ({ getSnapshot: () => soon, subscribe: () => () => {} }) })) })
    const soon = { kind: 'not-supported-yet' as const, label: () => 'later' }
    let cardId: CardId | undefined
    await settled(async () => {
      const result = await canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false })
      if (result.status === 'opened') cardId = result.cardId
      if (result.status === 'opened') await canvas.addComponent(result.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: false })
    })
    expect(stage.container.textContent).toContain('later')
    const card = stage.container.querySelector(`[data-oa-card="${String(cardId)}"]`)
    const head = card?.querySelector('[data-oa-card-head]')
    const tab = card?.querySelector('[role="tab"]')
    const corner = card?.querySelector('[data-edge="e"]')
    if (!(head instanceof HTMLElement) || !(tab instanceof HTMLElement) || !(corner instanceof HTMLElement)) throw new Error('no card parts')
    const writes = store.writes.length
    fireEvent.pointerDown(head, { button: 0, shiftKey: true, metaKey: true, clientX: 0, clientY: 0 })
    fireEvent.pointerDown(head, { button: 2, clientX: 0, clientY: 0 })
    fireEvent.pointerDown(corner, { button: 2, clientX: 0, clientY: 0 })
    fireEvent.pointerDown(corner, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(corner, { clientX: 1, clientY: 1 })
    fireEvent.pointerUp(corner, { clientX: 1, clientY: 1 })
    fireEvent.pointerDown(head, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(head, { clientX: 2, clientY: 1 })
    fireEvent.pointerUp(head, { clientX: 2, clientY: 1 })
    await settled(() => runtime.flush())
    expect(store.writes).toHaveLength(writes)
    fireEvent.pointerDown(tab, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(tab, { clientX: 50, clientY: 0 })
    fireEvent.pointerUp(tab, { clientX: 50, clientY: 0 })
    fireEvent.click(tab)
    await settled(() => runtime.flush())
    // The dragged tab left for a card of its own; the card stays where it was, still showing its second tab.
    const second = canvas.components.getSnapshot().find(component => component.cardId === cardId)?.id
    expect(store.snapshot.cards).toHaveLength(2)
    expect(store.snapshot.cards.find(stored => stored.id === cardId)).toMatchObject({ x: 12, selected: second })
  })

  it('shows no canvas name until the canvas record arrives', async () => {
    const store = new MemoryCanvasStore()
    store.ensureCanvas = async () => ({ ok: true, value: brandString<CanvasId>('elsewhere') })
    const { canvasButton, canvas, runtime } = await mountCanvasUi({ store })
    expect(canvasButton.container.textContent).toBe('')
    act(() => { canvas.registerType(testNoteType()) })
    await settled(() => runtime.flush())
  })
})

describe('pointer capture', () => {
  async function oneCard() {
    const mounted = await mountCanvasUi()
    act(() => { mounted.canvas.registerType(testNoteType()) })
    await settled(() => mounted.canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false }))
    const head = mounted.stage.container.querySelector('[data-oa-card-head]')
    if (!(head instanceof HTMLElement)) throw new Error('no header')
    return { ...mounted, head, root: stageRoot(mounted.stage.container) }
  }
  const held = (element: Element): number[] => [...capturedPointers.get(element) ?? []]

  it('leaves a click uncaptured, captures only once the press becomes a drag, and lets go when it ends', async () => {
    const { head, store, runtime } = await oneCard()
    const writes = store.writes.length
    fireEvent.pointerDown(head, { button: 0, pointerId: 7, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(head, { pointerId: 7, clientX: 3, clientY: 0 })
    expect(held(head)).toEqual([])
    fireEvent.pointerUp(head, { pointerId: 7, clientX: 3, clientY: 0 })
    expect(held(head)).toEqual([])
    fireEvent.pointerDown(head, { button: 0, pointerId: 7, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(head, { pointerId: 8, clientX: 40, clientY: 0 })
    expect(held(head)).toEqual([])
    fireEvent.pointerMove(head, { pointerId: 7, clientX: 40, clientY: 0 })
    expect(held(head)).toEqual([7])
    fireEvent.pointerUp(head, { pointerId: 8, clientX: 40, clientY: 0 })
    expect(held(head)).toEqual([7])
    fireEvent.pointerUp(head, { pointerId: 7, clientX: 40, clientY: 0 })
    expect(held(head)).toEqual([])
    await settled(() => runtime.flush())
    expect(store.writes.length).toBeGreaterThan(writes)
  })

  it('ends a drag whose capture is lost or cancelled, and an ⌘ pan the same way', async () => {
    const { head, root, store, runtime, stage } = await oneCard()
    const writes = store.writes.length
    fireEvent.pointerDown(head, { button: 0, pointerId: 3, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(head, { pointerId: 3, clientX: 30, clientY: 0 })
    fireEvent(head, new Event('lostpointercapture'))
    expect(held(head)).toEqual([3])
    fireEvent(head, Object.assign(new Event('lostpointercapture'), { pointerId: 3 }))
    expect(held(head)).toEqual([])
    fireEvent.pointerMove(head, { pointerId: 3, clientX: 90, clientY: 0 })
    await settled(() => runtime.flush())
    expect(store.writes).toHaveLength(writes + 1)
    fireEvent.pointerDown(root, { button: 0, shiftKey: true, metaKey: true, pointerId: 4, clientX: 0, clientY: 0 })
    expect(held(root)).toEqual([])
    fireEvent.pointerMove(root, { shiftKey: true, metaKey: true, pointerId: 4, clientX: 20, clientY: 0 })
    expect(held(root)).toEqual([4])
    expect(root.dataset.panning).toBe('')
    fireEvent.pointerCancel(root, { pointerId: 4 })
    expect(held(root)).toEqual([])
    expect(root.dataset.panning).toBeUndefined()
    expect(stage.container.querySelector('[data-oa-card]')).not.toBeNull()
  })
})

describe('min size with a waiting tab', () => {
  it('counts a placeholder kind in the minimum size', async () => {
    const { canvas, stage, store, runtime } = await mountCanvasUi()
    act(() => { canvas.registerType(testNoteType({ minSize: { w: 400, h: 300 } })) })
    let cardId: CardId | undefined
    await settled(async () => {
      const result = await canvas.createCard({ userInitiated: false })
      if (result.status === 'opened') cardId = result.cardId
    })
    const init = Promise.withResolvers<{ note: string }>()
    await settled(async () => {
      if (cardId !== undefined) void canvas.addComponent(cardId, { kind: TEST_NOTE_KIND, mode: 'init', init: () => init.promise }, { userInitiated: false })
      await Promise.resolve()
    })
    const corner = stage.container.querySelector('[data-edge="se"]')
    if (!(corner instanceof HTMLElement)) throw new Error('no corner')
    fireEvent.pointerDown(corner, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(corner, { clientX: -900, clientY: -900 })
    fireEvent.pointerUp(corner, { clientX: -900, clientY: -900 })
    await settled(() => runtime.flush())
    expect(store.snapshot.cards[0]).toMatchObject({ w: 400, h: 300 })
    init.resolve({ note: 'done' })
    await settled(() => runtime.flush())
  })
})
