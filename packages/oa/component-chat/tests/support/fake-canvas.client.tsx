import { useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  CanvasComponentInfo, CanvasComponentType, CanvasId, CanvasService, CardId, CardSight, CardSummary, ContentPlace,
  ComponentId, ComponentKind, ComponentSummary, CreateCardOptions, NewComponent, OpenOptions,
  OpenResult, PlaceDescription, PlaceWords, RevealOptions, WhereChooserWords, SceneRequest, UseCanvasComponentInfo,
  CanvasSceneMap, SceneKind,
  CardStatus, TabStatus,
} from '@openatelier/canvas/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { SearchService } from '@openatelier/search/client/contract'
import { CHAT_KIND, type ChatKind, type ChatState } from '../../src/contract.ts'

/** A grid's chat icon: the kind's `start` makes the tab's state, as the canvas's grid tab does (卡片实现规格 10.3). */
interface GridStart {
  readonly kind: ChatKind
  readonly mode: 'start'
  readonly host?: HostId
}

// A scene and its target taken apart from a request stay paired only through one type parameter (as in the registry).
function acceptedFor<S extends SceneKind>(
  type: CanvasComponentType<ChatKind>, scene: S, target: CanvasSceneMap[S], host: HostId | undefined,
): ChatState | undefined {
  return type.accepts?.[scene]?.(target, host)
}

/** Stateful host of the real chat slots. Closing a card preserves its records, closing a tab removes its record. */
export class FakeCanvas implements CanvasService {
  readonly cards = createSnapshotStore<readonly CardSummary[]>([])
  readonly components = createSnapshotStore<readonly ComponentSummary[]>([])
  readonly focused = createSnapshotStore<{ componentId: ComponentId; cardId: CardId } | undefined>(undefined)
  readonly currentCanvas = createSnapshotStore(brandString<CanvasId>('test'))
  /** The chat tests show each Session in one card; the places a test sets stand for every request. */
  readonly places = createSnapshotStore<readonly ContentPlace[]>([])
  readonly requests: CreateCardOptions[] = []
  readonly opens: OpenOptions[] = []
  readonly visible = createSnapshotStore(true)
  readonly focus = createSnapshotStore({ seq: 0, taken: 0 })
  readonly pending = new Map<CardId, AbortController>()
  publishAfterReturn = false
  withdrawSelection = false
  private readonly publications: Array<() => void> = []
  private sequence = 0
  private body: AbortController | undefined
  type!: CanvasComponentType<ChatKind>

  constructor(readonly runtime: SlotTestRuntime) {}

  storedComponentsOf(kind: ComponentKind) {
    return this.components.getSnapshot().filter(item => item.kind === kind)
  }

  countCardsOf(_pluginId: string) {
    return 0
  }

  placesOf(_request: SceneRequest) {
    return this.places
  }

  kindOf(_kind: string) {
    return undefined
  }

  titleOf(_componentId: ComponentId) {
    return undefined
  }

  cardNameOf(_cardId: CardId) {
    return undefined
  }

  sightOf(_cardId: CardId) {
    return undefined
  }

  pickOpenChoice(_componentId: ComponentId): Promise<OpenResult> {
    return Promise.resolve({ status: 'rejected', reason: 'invalid-target' })
  }

  dismissOpenChoice() {}

  describePlace(_place: ContentPlace) {
    return undefined
  }

  placeWords(_place: PlaceDescription): PlaceWords {
    return { where: '', state: '' }
  }

  sideWords(_side: CardSight['side']) {
    return ''
  }

  whereChooserWords(_name: string, _count: number): WhereChooserWords {
    return { head: '', sub: '', current: '', elsewhere: '', pick: '', go: '', back: '' }
  }

  unfinishedOf(_componentId: ComponentId) {
    return undefined
  }

  pointLink(_pointing: unknown) {}

  linkDestination(_pointing: unknown) {
    return undefined
  }

  cardChoices(_scene: unknown) {
    return []
  }

  /** No card or tab has a state in these tests. */
  statusOf(_cardId: CardId) {
    return createSnapshotStore<CardStatus | undefined>(undefined)
  }

  tabStatusOf(_componentId: ComponentId) {
    return createSnapshotStore<TabStatus | undefined>(undefined)
  }

  /** No card is in sight or looked at in these tests. */
  readonly view = {
    visible: createSnapshotStore<ReadonlySet<CardId>>(new Set()),
    seen: createSnapshotStore<ReadonlySet<CardId>>(new Set()),
  }

  /** Files handed to tabs as if dropped on them, in order. */
  readonly droppedFiles: { readonly componentId: ComponentId; readonly files: readonly File[] }[] = []

  async dropFiles(componentId: ComponentId, files: readonly File[]) {
    this.droppedFiles.push({ componentId, files })
    return true
  }

  lightDrop() {}

  registerEdgeMarks() {
    return () => {}
  }

  publish() {
    for (const commit of this.publications.splice(0)) commit()
  }

  /** Stands in for `ctx.search`: counts how often the island toggles the panel. */
  readonly search = {
    toggles: 0,
    isOpen: createSnapshotStore(false),
    register: () => () => {},
    open: () => { this.search.isOpen.set(true) },
    close: () => { this.search.isOpen.set(false) },
    toggle: () => {
      this.search.toggles += 1
      this.search.isOpen.set(!this.search.isOpen.getSnapshot())
    },
    registerFind: () => () => {},
    registerCommandStep: () => () => {},
  } satisfies SearchService & { toggles: number }

  async declare(service: CanvasService = this) {
    this.runtime.ctx.provide('canvas', service)
    this.runtime.ctx.provide('search', this.search)
    await this.runtime.declare({
      'canvas.component.body': { kind: 'keyed', scope: 'root', inject: { hooks: {
        componentInfo: (_standard, source) => function useInfo() {
          // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
          return useSyncExternalStore(source.subscribe, source.getSnapshot)
        } as UseCanvasComponentInfo,
      } } },
      'oa.shell.bar.button': { kind: 'list', scope: 'root' },
      'shell.overlay': { kind: 'list', scope: 'root' },
    })
  }

  registerType<K extends ComponentKind>(type: CanvasComponentType<K>) {
    if (this.type || type.kind !== CHAT_KIND) throw new Error('Unexpected component')
    this.type = type as CanvasComponentType<K> & CanvasComponentType<ChatKind>
    return () => { Reflect.deleteProperty(this, 'type') }
  }

  canOpen(request: SceneRequest) {
    return createSnapshotStore(Boolean(acceptedFor(this.type, request.scene, request.target, request.host)))
  }

  async open(request: SceneRequest, options: OpenOptions): Promise<OpenResult> {
    this.opens.push(options)
    const state = acceptedFor(this.type, request.scene, request.target, request.host)
    if (!state) return { status: 'rejected', reason: 'no-acceptor' }
    return this.createCard({ first: { kind: CHAT_KIND, mode: 'state', state }, userInitiated: options.userInitiated })
  }

  async createCard(options: CreateCardOptions): Promise<OpenResult> {
    this.requests.push(options)
    const { first } = options
    // A card without a first tab opens with the canvas's own grid tab, which this chat-only fake does not draw.
    if (!first) throw new Error('fake canvas: grid cards are the canvas\'s own')
    return this.inNewCard(cardId => this.addComponent(cardId, first, options))
  }

  /**
   * The user picks the chat icon in a new card's grid tab: the tab is made with the kind's `start`.
   * @returns the result the canvas gives.
   */
  startInGrid(): Promise<OpenResult> {
    return this.inNewCard(cardId => this.addComponent(cardId, { kind: CHAT_KIND, mode: 'start' }, { userInitiated: true }))
  }

  private async inNewCard(add: (cardId: CardId) => Promise<OpenResult>): Promise<OpenResult> {
    const id = brandString<CardId>('card-' + String(++this.sequence))
    this.cards.set([...this.cards.getSnapshot(), {
      id, canvasId: this.currentCanvas.getSnapshot(), status: 'open', placed: true, z: this.cards.getSnapshot().length,
      rect: { x: 0, y: 0, ...this.type.defaultSize }, componentIds: [], selected: undefined,
    }])
    try {
      return await add(id)
    } finally {
      this.cards.set(this.cards.getSnapshot().filter(card => card.id !== id || card.componentIds.length))
    }
  }

  async addComponent(cardId: CardId, first: NewComponent | GridStart, options: { userInitiated: boolean }): Promise<OpenResult> {
    // Other kinds merged into the same program (0310 §2.6 `both`) never reach this chat-only fake.
    if (first.kind !== CHAT_KIND) throw new Error('fake canvas: only the chat kind')
    const controller = new AbortController()
    const { signal } = controller
    this.pending.set(cardId, controller)
    try {
      let state: ChatState | undefined
      if (first.mode === 'state') state = first.state
      if (first.mode === 'init') state = await first.init(signal)
      if (first.mode === 'start') {
        const start = this.type.start
        if (start === undefined) throw new Error('fake canvas: the chat kind has no start')
        state = await start({
          signal, canvasId: this.currentCanvas.getSnapshot(), cardId, host: first.host,
          near: this.focused.getSnapshot()?.componentId,
        })
      }
      if (!state || signal.aborted) return { status: 'cancelled' }
      // CanvasModel drops the placeholder of a grid tab before publishing the component in the same commit step.
      if (first.mode === 'start') {
        controller.abort()
        if (this.withdrawSelection) return { status: 'cancelled' }
      }
      const parsed = this.type.state.parse(state)
      const same = this.components.getSnapshot().find(item => item.hostId === first.host &&
        this.type.identity!(this.type.state.parse(item.state)) === this.type.identity!(parsed))
      if (same) return await this.reveal(same.id, { userInitiated: options.userInitiated, focus: options.userInitiated })
      const id = brandString<ComponentId>('tab-' + String(++this.sequence))
      const publish = () => { this.components.set([...this.components.getSnapshot(), {
        cardId, id, state: parsed, status: 'open', title: '', hostId: first.host, kind: CHAT_KIND, openedFrom: undefined,
      }]) }
      if (this.publishAfterReturn) this.publications.push(publish)
      else publish()
      this.cards.set(this.cards.getSnapshot().map(card => card.id === cardId
        ? { ...card, componentIds: [...card.componentIds, id], selected: id } : card))
      if (options.userInitiated) this.focused.set({ componentId: id, cardId })
      return { status: 'opened', componentId: id, cardId }
    } finally {
      controller.abort()
      this.pending.delete(cardId)
    }
  }

  async reveal(id: CardId | ComponentId, options: RevealOptions): Promise<OpenResult> {
    const item = this.components.getSnapshot().find(entry => entry.id === id || entry.cardId === id)
    if (!item) return { status: 'rejected', reason: 'invalid-target' }
    this.components.set(this.components.getSnapshot().map(entry => entry.cardId === item.cardId ? { ...entry, status: 'open' } : entry))
    this.cards.set(this.cards.getSnapshot().map(card => card.id === item.cardId ? { ...card, status: 'open', selected: item.id } : card))
    if (options.focus) this.focused.set({ componentId: item.id, cardId: item.cardId })
    return { status: 'revealed', cardId: item.cardId, componentId: item.id }
  }

  async setState(id: ComponentId, state: unknown) {
    await Promise.resolve()
    this.components.set(this.components.getSnapshot().map(item => item.id === id ? { ...item, state } : item))
    return { status: 'written' } as const
  }

  async close(id: CardId | ComponentId) {
    for (const [card, request] of this.pending) {
      if (card === id) request.abort()
    }
    this.unmountBody()
    this.components.set(this.components.getSnapshot().filter(item => item.id !== id)
      .map(item => item.cardId === id ? { ...item, status: 'closed' } : item))
    this.cards.set(this.cards.getSnapshot().map(card => ({
      ...card, status: card.id === id ? 'closed' : card.status, componentIds: card.componentIds.filter(tab => tab !== id),
    })))
    this.focused.set(undefined)
    return true
  }

  unmountBody() {
    this.body?.abort()
    this.body = undefined
    this.runtime.renderSlot('canvas.component.body', {}, { entryKey: 'unmounted' })
  }

  mountBody(id: ComponentId) {
    const item = this.components.getSnapshot().find(entry => entry.id === id)!
    this.body = new AbortController()
    const info: CanvasComponentInfo<ChatKind> = {
      component: {
        ...item, state: this.type.state.parse(item.state), kind: CHAT_KIND, selected: createSnapshotStore(true),
        focused: createSnapshotStore(true), visible: this.visible, viewed: this.visible,
        focusRequest: this.focus, signal: this.body.signal,
      },
      actions: {
        claimFocus: () => { this.focused.set({ componentId: id, cardId: item.cardId }) },
        close: () => this.close(id),
        focusTaken: (seq) => { this.focus.set({ seq, taken: seq }) },
        setState: async (state) => {
          const next = this.type.state.parse(state)
          this.components.set(this.components.getSnapshot().map(entry => entry.id === id ? { ...entry, state: next } : entry))
          source.set({ ...info, component: { ...info.component, state: next } })
          return { status: 'written' }
        },
      },
    }
    const source = createSnapshotStore(info)
    return this.runtime.renderSlot('canvas.component.body', {}, { entryKey: this.type.implementation, hookContext: source })
  }
}
