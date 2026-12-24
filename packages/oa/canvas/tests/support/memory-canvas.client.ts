/**
 * A canvas model over an in-memory Host that echoes every write like the follow stream does. It imports no test
 * framework, so the real-browser fixture builds on it as well as the unit tests.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/hosts/client/contract'
import { CameraController, type CameraMotion } from '../../src/client/camera-controller.ts'
import { CanvasModel, type CanvasModelOptions } from '../../src/client/canvas-model.ts'
import { ValueSource } from '../../src/client/observable.ts'
import { FREE_EXTENT, type CanvasExtent } from '../../src/extent.ts'
import { CanvasRecords } from '../../src/client/records.ts'
import { cardAreaOf } from '../../src/layout/card-area.ts'
import { gridType } from '../../src/client/grid-kind.ts'
import { zh, type CanvasLocaleKey } from '../../src/client/locales.ts'
import { TypeRegistry } from '../../src/client/registry.ts'
import { HOME_CAMERA, NO_INSETS, type AreaInsets, type AreaSize, type Camera } from '../../src/layout/world.ts'
import { committedChanges, isPinned, type StoredRecords } from '../../src/records.ts'
import type {
  CanvasChange, CanvasId, CanvasRecord, CanvasSnapshot, CardRecord, ComponentRecord, StoredChange,
} from '../../src/types.ts'
import { testPluginIcons } from './test-note.client.ts'
import { channelOf, NOWHERE_WAITING } from './waiting-writes.client.ts'
import type { WaitingWrites } from '../../src/client/records.ts'

/** Where the top row, always there, cuts cards (S11 1.3): 38 down, 4 past its buttons; the other edges have no bar. */
export const TOP_ROW_CLIP = { top: 38, right: 0, bottom: 0, left: 0 }

/** A card's name as the tests write it: 「名字 等 N 个」and 「空白卡 N」 (卡片实现规格 8.1). */
export const TEST_CARD_NAME_COPY = {
  many: (name: string, count: number) => `${name} 等 ${String(count)} 个`,
  blank: (ordinal: number) => `空白卡 ${String(ordinal)}`,
}

/** The canvas's Chinese copy, its `{name}` params filled in, for what the model says itself (places). */
export function testCanvasCopy(key: CanvasLocaleKey, params: Record<string, unknown> = {}): string {
  return zh[key].replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(params[name]))
}

/** The canvas every in-memory model shows. */
export const CANVAS_ID = brandString<CanvasId>('canvas-1')
/** The run of the in-memory Host. */
const MEMORY_EPOCH = 'memory'
/** The in-memory Host's clock: every card it closes closes at this time. */
export const MEMORY_NOW = 1000
/** The local Host. */
export const LOCAL_HOST = brandString<HostId>('host-local')

/** Options of one in-memory canvas. */
/** A clock on which every camera flight lands in the same call, so tests read the camera where it ends. */
export const INSTANT_MOTION: CameraMotion = {
  frame: (run) => {
    run(Number.POSITIVE_INFINITY)
    return () => {}
  },
  now: () => 0,
  isReduced: () => false,
}

export interface MemoryCanvasOptions {
  readonly snapshot?: CanvasSnapshot
  /** Implementations that show a starting view while their `init` runs. */
  readonly startingViews?: readonly string[]
  readonly area?: AreaSize
  /** What the shell's bars take of each edge; none by default. */
  readonly insets?: AreaInsets
  /** Where the bars cut cards (`ctx.barInsets` `clip`); the top row's alone when not given. */
  readonly clip?: AreaInsets
  /** The camera's clock; flights land at once by default. */
  readonly motion?: CameraMotion
  readonly notifyUnsupported: () => void
  /** The canvas range; the unlimited canvas when not given. */
  readonly extent?: CanvasExtent
  /** Where writes wait when a send cannot reach the Host; nowhere by default. */
  readonly waiting?: WaitingWrites
  /** The window's link to each host (K9); every host connected when not given. */
  readonly linkOf?: CanvasModelOptions['linkOf']
}

/**
 * Build a model whose writes land in a fake Host and come back as echoes.
 * @param options - starting records, create views and the unsupported-kind notice.
 * @returns the model and the pieces tests inspect; `external` commits a change as if another window wrote it,
 *   `externalWrite` settles another window's write first, and `echoes` holds commits back from this window.
 */
export function memoryCanvas(options: MemoryCanvasOptions) {
  const sent: CanvasChange[][] = []
  const failures: Error[] = []
  const stored = memoryStoredRecords(options.snapshot ?? { canvases: [], cards: [], components: [] })
  let seq = 0
  // Echoes held back reach the window later, in commit order, like a follow stream that is behind.
  let held: (() => void)[] | undefined
  // A commit the Host makes on its own or for another window reaches this window's records the same way as its own.
  const commit = (change: StoredChange): void => {
    stored.put(change)
    const revision = { epoch: MEMORY_EPOCH, seq: ++seq }
    const echo = (): void => { records.confirm(change, revision) }
    if (held === undefined) echo()
    else held.push(echo)
  }
  const echoes = {
    /** Keep what the Host commits from reaching this window. */
    hold: (): void => { held ??= [] },
    /** Hand this window everything held back, in order. */
    release: (): void => {
      const pending = held ?? []
      held = undefined
      for (const echo of pending) echo()
    },
  }
  // Another window's write, settled against what the in-memory Host stores like this window's own.
  const externalWrite = (changes: readonly CanvasChange[]): void => {
    for (const change of committedChanges(changes, stored, MEMORY_NOW)) commit(change)
  }
  // Writes take their turn one at a time, each settled against what is stored when it comes, as the Host's own write
  // does (index.ts exclusive): a window sends each write at once, without waiting for the one before.
  let hostTurn: Promise<unknown> = Promise.resolve()
  const records: CanvasRecords = new CanvasRecords(channelOf((changes) => {
    const turn = hostTurn.then(async () => {
      const failure = failures.shift()
      if (failure !== undefined) throw failure
      const committed = committedChanges(changes, stored, MEMORY_NOW)
      sent.push([...changes])
      await Promise.resolve()
      for (const change of committed) commit(change)
      return { epoch: MEMORY_EPOCH, seq }
    })
    hostTurn = turn.catch(() => undefined)
    return turn
  }), () => MEMORY_NOW, options.waiting ?? NOWHERE_WAITING)
  records.replace(options.snapshot ?? { canvases: [], cards: [], components: [] }, { epoch: MEMORY_EPOCH, seq })
  const registry = new TypeRegistry(testPluginIcons())
  // The canvas plugin registers its grid kind before anything opens; so does this canvas.
  registry.register(gridType(() => 'New tab'))
  const camera = new ValueSource<Camera>(HOME_CAMERA)
  const area = new ValueSource<AreaSize>(options.area ?? { width: 1000, height: 800 })
  // The camera reads the model only when it moves, after both are made.
  const cameraControl: CameraController = new CameraController({
    camera,
    area,
    insets: () => options.insets ?? NO_INSETS,
    extent: () => extent.getSnapshot(),
    cardArea: () => cardAreaOf(area.getSnapshot(), options.clip ?? TOP_ROW_CLIP),
    onLocked: () => {},
    isLocked: () => model.maximized.getSnapshot() !== undefined,
    worldCards: () => model.drawn.getSnapshot().map(card => card.record).filter(card => !isPinned(card)),
    motion: options.motion ?? INSTANT_MOTION,
  })
  const shownCanvas = new ValueSource<CanvasId>(CANVAS_ID)
  const extent = new ValueSource<CanvasExtent>(options.extent ?? FREE_EXTENT)
  const startingViews = new Set(options.startingViews ?? [])
  let next = 0
  const model: CanvasModel = new CanvasModel({
    records,
    canvas: shownCanvas,
    registry,
    localHost: LOCAL_HOST,
    camera: cameraControl,
    extent,
    hasStartingView: implementation => startingViews.has(implementation),
    notifyUnsupported: options.notifyUnsupported,
    cardNameCopy: TEST_CARD_NAME_COPY,
    placeCopy: testCanvasCopy,
    newId: () => `id-${String(++next)}`,
    ...options.linkOf === undefined ? {} : { linkOf: options.linkOf },
  })
  return {
    model, records, registry, camera, cameraControl, area, shownCanvas, extent, sent, failures, external: commit, externalWrite, echoes,
  }
}

/**
 * An in-memory Host's records: the shared settlement reads them and the Host's commits update them.
 * @param snapshot - the records at start.
 * @returns the records, with `put` for a commit.
 */
export function memoryStoredRecords(snapshot: CanvasSnapshot): StoredRecords & { put(change: StoredChange): void } {
  const canvases = new Map<string, CanvasRecord>(snapshot.canvases.map(canvas => [canvas.id, canvas]))
  const cards = new Map<string, CardRecord>(snapshot.cards.map(card => [card.id, card]))
  const components = new Map<string, ComponentRecord>(snapshot.components.map(component => [component.id, component]))
  let { defaults } = snapshot
  return {
    canvas: id => canvases.get(id),
    canvases: () => [...canvases.values()],
    card: id => cards.get(id),
    component: id => components.get(id),
    componentsOf: cardId => [...components.values()].filter(component => component.cardId === cardId),
    defaults: () => defaults,
    put: (change) => {
      if (change.type === 'canvas') canvases.set(change.value.id, change.value)
      if (change.type === 'card') cards.set(change.value.id, change.value)
      if (change.type === 'component') components.set(change.value.id, change.value)
      if (change.type === 'defaults') defaults = change.value
      if (change.type === 'delete' && change.table === 'defaults') defaults = undefined
      if (change.type === 'delete' && change.table === 'cards') cards.delete(change.id)
      if (change.type === 'delete' && change.table === 'components') components.delete(change.id)
    },
  }
}
