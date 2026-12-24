/**
 * Mount the real canvas plugin on the client test runtime: a stand-in shell (the stage and canvas button slots), an
 * in-memory `canvasStore` that echoes writes like the Host, a recording context-menu service and a local host.
 */
import { act } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'
import { SlotTestRuntime, contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { ContextMenuTarget, MenuAction, MenuContribution, MenuPoint } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId, HostLinkStatus } from '@openatelier/hosts/client/contract'
import type { PageCommandHandler } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { BarButtonInfo } from '@openatelier/shell/client/contract'
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import {
  BAR_BUTTON_SLOT, BAR_CANVAS_SLOT, SHELL_STAGE_SLOT, type ConfirmRequest, type ToastHandle, type ToastRequest,
} from '@openatelier/shell/client/contract'
import type { CanvasService } from '../../src/contract.ts'
import type { CanvasStoreRemote } from '../../src/client/connection.ts'
import { installCanvas } from '../../src/client/plugin.ts'
import { ValueSource } from '../../src/client/observable.ts'
import { INSTANT_MOTION } from './memory-canvas.client.ts'
import { CARD_CLOSE_MS } from '../../src/client/card-closing.ts'
import { NO_INSETS } from '../../src/layout/world.ts'
import { committedChanges } from '../../src/records.ts'
import type {
  CanvasChange, CanvasDefaults, CanvasFollowFrame, CanvasId, CanvasRecord, CanvasRevision, CanvasSnapshot, StoredChange,
} from '../../src/types.ts'
import { testPluginIcons } from './test-note.client.ts'
import { memoryOutbox } from './waiting-writes.client.ts'

/** The clock of the UI tests, for the window and the in-memory Host alike. */
export const UI_NOW = 5000
/** The local Host of the stand-in host list. */
export const UI_HOST = brandString<HostId>('host-ui')

/** An in-memory Host store: follow gives the baseline, then every written change. */
export class MemoryCanvasStore implements CanvasStoreRemote {
  readonly snapshot: {
    canvases: CanvasRecord[]
    cards: CanvasSnapshot['cards'][number][]
    components: CanvasSnapshot['components'][number][]
    defaults?: CanvasDefaults
  }
  private readonly listeners = new Set<(frame: CanvasFollowFrame) => void>()
  readonly writes: (readonly CanvasChange[])[] = []
  private seq = 0

  constructor(initial: CanvasSnapshot = { canvases: [], cards: [], components: [] }, private readonly epoch = 'memory-store') {
    this.snapshot = { canvases: [...initial.canvases], cards: [...initial.cards], components: [...initial.components] }
    if (initial.defaults !== undefined) this.snapshot.defaults = initial.defaults
  }

  async *follow(signal: AbortSignal): AsyncIterable<CanvasFollowFrame> {
    const queue: CanvasFollowFrame[] = []
    let wake: (() => void) | undefined
    const listener = (frame: CanvasFollowFrame): void => {
      queue.push(frame)
      wake?.()
    }
    this.listeners.add(listener)
    try {
      yield { type: 'baseline', value: structuredClone(this.snapshot), revision: this.revision() }
      while (!signal.aborted) {
        const next = queue.shift()
        if (next !== undefined) {
          yield next
          continue
        }
        await new Promise<void>((resolve) => {
          wake = resolve
          signal.addEventListener('abort', () => { resolve() }, { once: true })
        })
      }
    } finally {
      this.listeners.delete(listener)
    }
  }

  async write(changes: readonly CanvasChange[]): Promise<{ readonly ok: true; readonly value: CanvasRevision }> {
    await Promise.resolve()
    this.writes.push(changes)
    const { canvases, cards, components } = this.snapshot
    const committed = committedChanges(changes, {
      canvas: id => canvases.find(canvas => canvas.id === id),
      canvases: () => canvases,
      card: id => cards.find(card => card.id === id),
      component: id => components.find(component => component.id === id),
      componentsOf: cardId => components.filter(component => component.cardId === cardId),
      defaults: () => this.snapshot.defaults,
    }, UI_NOW)
    for (const change of committed) this.commit(change)
    return { ok: true, value: this.revision() }
  }

  async ensureCanvas(name: string, color: string): Promise<{ readonly ok: true; readonly value: CanvasId }> {
    await Promise.resolve()
    const existing = this.snapshot.canvases.find(canvas => canvas.isDefault === true)
    if (existing !== undefined) return { ok: true, value: existing.id }
    const canvas: CanvasRecord = { id: brandString<CanvasId>('canvas-ui'), name, color, order: 0, isDefault: true, status: 'open' }
    this.commit({ type: 'canvas', value: canvas })
    return { ok: true, value: canvas.id }
  }

  private revision(): CanvasRevision {
    return { epoch: this.epoch, seq: this.seq }
  }

  private commit(change: StoredChange): void {
    const replace = <T extends { readonly id: string }>(list: T[], value: T): void => {
      const index = list.findIndex(item => item.id === value.id)
      if (index >= 0) list[index] = value
      else list.push(value)
    }
    switch (change.type) {
      case 'canvas': replace(this.snapshot.canvases, change.value); break
      case 'card': replace(this.snapshot.cards, change.value); break
      case 'component': replace(this.snapshot.components, change.value); break
      case 'defaults': this.snapshot.defaults = change.value; break
      case 'delete': {
        if (change.table === 'defaults') {
          delete this.snapshot.defaults
          break
        }
        const list: { readonly id: string }[] = this.snapshot[change.table]
        const index = list.findIndex(item => item.id === change.id)
        if (index >= 0) list.splice(index, 1)
      }
    }
    const frame: CanvasFollowFrame = { type: 'commit', change, revision: { epoch: this.epoch, seq: ++this.seq } }
    for (const listener of this.listeners) listener(frame)
  }
}

/** A registered contribution as the recorder keeps it. */
interface StoredContribution {
  readonly target: string
  readonly order: number
  resolve(target: never, signal: AbortSignal): readonly MenuAction[] | Promise<readonly MenuAction[]>
}

/** A context-menu service that records registrations, openings and notices. */
export class RecordingMenus {
  readonly contributions: StoredContribution[] = []
  readonly opened: { readonly target: ContextMenuTarget; readonly point: MenuPoint }[] = []
  readonly notices: string[] = []
  readonly active = { getSnapshot: () => null, subscribe: () => () => {} }
  readonly opener = { getSnapshot: () => null, subscribe: () => () => {} }
  readonly registeredKinds = { getSnapshot: () => [], subscribe: () => () => {} }

  register<K extends ContextMenuTarget['kind']>(contribution: MenuContribution<K>): () => void {
    const stored: StoredContribution = contribution
    this.contributions.push(stored)
    return () => { this.contributions.splice(this.contributions.indexOf(stored), 1) }
  }

  open(target: ContextMenuTarget, point: MenuPoint): void {
    this.opened.push({ target, point })
  }

  notify(text: string): void {
    this.notices.push(text)
  }

  resolve(): never { throw new Error('not used') }
  close(): void {}

  /** The actions every contribution on a target kind gives, in order. */
  async actions(target: ContextMenuTarget): Promise<MenuAction[]> {
    const own = this.contributions.filter(contribution => contribution.target === target.kind)
      .toSorted((left, right) => left.order - right.order)
    const signal = new AbortController().signal
    const lists = await Promise.all(own.map(contribution => Promise.resolve(contribution.resolve(target.value as never, signal))))
    return lists.flat()
  }
}

/** The right Sidebar's page-command owner seat, as `ctx.sidebarRight` keeps it: one owner at a time. */
export class RecordingSidebar {
  handler: PageCommandHandler | undefined

  registerPageCommandHandler(handler: PageCommandHandler): () => void {
    if (this.handler !== undefined) throw new Error('sidebarRight: page command handler already registered')
    this.handler = handler
    return () => {
      if (this.handler === handler) this.handler = undefined
    }
  }
}

/** Wait out a closing card's fade (卡片实现规格 8.1 第 4 条), after which it is written closed. */
export async function cardFadedOut(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, CARD_CLOSE_MS) }) })
}

/** Stands in for the shortcut service: keeps the commands the canvas registers so tests can resolve them. */
export class RecordingShortcuts {
  readonly commands = new Map<ShortcutCommandId, ShortcutCommand>()
  /** No bindings: the tips show no keys. */
  readonly catalog = { getSnapshot: () => [], subscribe: () => () => {} }

  register(command: ShortcutCommand): () => void {
    if (this.commands.has(command.id)) throw new Error(`shortcuts: ${command.id} already registered`)
    this.commands.set(command.id, command)
    return () => {
      if (this.commands.get(command.id) === command) this.commands.delete(command.id)
    }
  }

  /** The gestures are only listed; no test here reads the list. */
  registerFixed(): () => void {
    return () => {}
  }

  describeBinding(): { readonly keys: readonly string[] } {
    return { keys: [] }
  }
}

/** Stands in for the shell's bar at the bottom centre: keeps what was shown. */
export class RecordingToasts {
  readonly shown: ToastRequest[] = []

  show(request: ToastRequest): ToastHandle {
    this.shown.push(request)
    return { dismiss: () => {}, nudge: () => {} }
  }
}

/** The shell's question as a test answers it: each question is recorded and gets the next answer, yes by default. */
export class RecordingConfirm {
  readonly asked: ConfirmRequest[] = []
  readonly answers: boolean[] = []

  ask(request: ConfirmRequest): Promise<boolean> {
    this.asked.push(request)
    return Promise.resolve(this.answers.shift() ?? true)
  }
}

/** Pointer ids each element holds captured; jsdom has no pointer capture of its own. */
export const capturedPointers = new WeakMap<Element, Set<number>>()

/** Give jsdom elements pointer capture that tests can read through {@link capturedPointers}. */
function stubPointerCapture(): void {
  const held = (element: Element): Set<number> => {
    const existing = capturedPointers.get(element)
    if (existing !== undefined) return existing
    const created = new Set<number>()
    capturedPointers.set(element, created)
    return created
  }
  Reflect.set(Element.prototype, 'setPointerCapture', function (this: Element, pointerId: number) { held(this).add(pointerId) })
  Reflect.set(Element.prototype, 'hasPointerCapture', function (this: Element, pointerId: number) { return held(this).has(pointerId) })
  Reflect.set(Element.prototype, 'releasePointerCapture', function (this: Element, pointerId: number) { held(this).delete(pointerId) })
}

/** A storage stand-in for the camera. */
export function memoryStorage(): Storage {
  const items = new Map<string, string>()
  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, value) },
    removeItem: (key) => { items.delete(key) },
    clear: () => { items.clear() },
    key: () => null,
    get length() { return items.size },
  }
}

/** Resize observers in jsdom: report the element's client size once observed. */
class ImmediateResizeObserver implements ResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(): void { this.callback([], this) }
  unobserve(): void {}
  disconnect(): void {}
}

/** A bar of the stand-in shell. */
const NO_BUTTONS = { start: [], end: [] }

/** Options of a mounted canvas. */
export interface CanvasUiOptions {
  readonly store?: MemoryCanvasStore
  readonly storage?: Storage
  /** Declare the shell's stage and canvas button slots here; false when the real shell plugin declares them. */
  readonly standInShell?: boolean
}

/**
 * A client runtime ready for the canvas: a stand-in shell, locale, menus, host list, store and storage.
 * @param options - the store and storage to use.
 * @returns the runtime and the stand-ins.
 */
export async function prepareCanvasRuntime(options: CanvasUiOptions = {}) {
  vi.stubGlobal('ResizeObserver', ImmediateResizeObserver)
  stubPointerCapture()
  // jsdom lays nothing out, so nothing is under a point; a moved card then finds no header to merge into.
  Reflect.set(Document.prototype, 'elementsFromPoint', () => [])
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  ctx.provide('pluginIcons', testPluginIcons())
  runtime.slots.installLocale(locale)
  const menus = new RecordingMenus()
  ctx.provide('contextMenus', menus as never)
  const useContextMenu = contextMenuHook((target: ContextMenuTarget, point: MenuPoint) => { menus.open(target, point) })
  runtime.slots.provideRoot({ props: { useContextMenu } })
  ctx.provide('hosts', { local: UI_HOST, list: { getSnapshot: () => [], subscribe: () => () => {} } })
  // The window's link to its host, connected until a test cuts it (K9, S16).
  const hostLink = new ValueSource<HostLinkStatus>({ state: 'connected', since: 0 })
  const reconnect = vi.fn()
  ctx.provide('hostStatus', { local: { status: hostLink, reconnect }, of: () => undefined })
  const sidebar = new RecordingSidebar()
  ctx.provide('sidebarRight', sidebar as never)
  const shortcuts = new RecordingShortcuts()
  ctx.provide('shortcuts', shortcuts as never)
  const store = options.store ?? new MemoryCanvasStore()
  const storage = options.storage ?? memoryStorage()
  const toasts = new RecordingToasts()
  const confirm = new RecordingConfirm()
  // How many hold the bars aside (卡片实现规格 7: a maximized card).
  const barsAside = new ValueSource(0)
  const buttons = new Map<string, BarButtonInfo>()
  if (options.standInShell !== false) {
    ctx.provide('toasts', toasts)
    ctx.provide('confirm', confirm)
    ctx.provide('barInsets', { getSnapshot: () => ({ ...NO_INSETS, clip: NO_INSETS }), subscribe: () => () => {} })
    ctx.provide('barVisibility', { getSnapshot: () => ({ isHidden: false }), subscribe: () => () => {} })
    ctx.provide('barsAside', {
      setAside: () => {
        barsAside.set(barsAside.getSnapshot() + 1)
        return () => { barsAside.set(barsAside.getSnapshot() - 1) }
      },
    })
    ctx.provide('barButtons', {
      describe(info) {
        buttons.set(info.id, info)
        return () => { buttons.delete(info.id) }
      },
      anchorOf: () => undefined,
    })
    ctx.provide('barControls', { menuItems: () => [], designName: () => 'Canvas design' })
    ctx.provide('canvasTone', { provide: () => () => {} })
    ctx.provide('barArrangement', {
      provide: () => () => {}, systemLayout: { top: NO_BUTTONS, left: NO_BUTTONS, right: NO_BUTTONS, bottom: NO_BUTTONS },
      insetsOf: () => ({ ...NO_INSETS, clip: NO_INSETS }),
    })
    await runtime.declare({
      [SHELL_STAGE_SLOT]: { kind: 'single', scope: 'root' }, [BAR_CANVAS_SLOT]: { kind: 'single', scope: 'root' },
      [BAR_BUTTON_SLOT]: { kind: 'list', scope: 'root' },
    })
  }
  return { runtime, menus, store, storage, sidebar, shortcuts, toasts, confirm, hostLink, reconnect, barsAside, buttons }
}

/**
 * Mount the canvas the way the shell would host it.
 * @param options - the store and storage to use.
 * @returns the runtime, the canvas service and the stand-ins.
 */
export async function mountCanvasUi(options: CanvasUiOptions = {}) {
  const prepared = await prepareCanvasRuntime(options)
  const { runtime, store, storage } = prepared
  const { ctx } = runtime
  let next = 0
  let release: (() => Promise<void>) | undefined
  await act(async () => {
    release = await installCanvas(ctx, store, {
      window, storage, newId: () => `ui-${String(++next)}`, now: () => UI_NOW, motion: INSTANT_MOTION, outbox: memoryOutbox(),
    })
  })
  const canvas = ctx.get('canvas') as CanvasService
  const stage = runtime.renderSlot(SHELL_STAGE_SLOT, {})
  const canvasButton = runtime.renderSlot(BAR_CANVAS_SLOT, {})
  // The zoom chip as the shell draws it on the top row.
  const zoomChip = runtime.renderSlot(BAR_BUTTON_SLOT, { edge: 'top' })
  const dispose = async (): Promise<void> => {
    await act(async () => { await release?.() })
  }
  return { ...prepared, canvas, stage, canvasButton, zoomChip, dispose }
}
