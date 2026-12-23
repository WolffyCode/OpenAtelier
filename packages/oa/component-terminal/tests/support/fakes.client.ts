/**
 * Stand-ins for what the terminal package talks to, as its unit tests drive them: the Host's terminal model in the
 * browser, with a state the test moves for each terminal, and the canvas with the tabs a test gives it.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import { vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { TerminalViewState } from '@deepseek-ai/dsh-api-terminal-controller/client'
import { PREFILL_REFUSED_CHARACTERS, type WebTerminalId, type WebTerminalInfo } from '@deepseek-ai/dsh-api-terminal-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  CanvasId, CardId, CardSummary, ComponentId, ComponentSummary, CreateCardOptions, FocusTarget, NewComponent, OpenResult,
} from '@openatelier/canvas/client/contract'
import { terminalStateSchema } from '../../src/client/state.ts'
import type { CanvasOfTabs } from '../../src/client/tabs.ts'
import type { TerminalLaunch, TerminalModels } from '../../src/client/sessions.ts'

/** A shell as the discovery lists it. */
export interface FakeShell {
  readonly name: string
  readonly path: string
  readonly args: string[]
}

/** A tab as the fake canvas records it: the kind and the state it starts with. */
interface PublishedComponent {
  readonly kind: string
  readonly state: unknown
}

/** The terminal tab a test or the package asks the canvas for, which is always given its state. */
function publishedOf(component: NewComponent | undefined): PublishedComponent {
  if (component?.mode !== 'state') throw new Error('The fake canvas takes a tab with its state only')
  return component
}

/** The terminal limits the Host hands a view. */
export function environmentOf(cwd: string) {
  return { cwd, maxCols: 200, maxRows: 100, maxInputBytes: 1000, maxBufferedBytes: 100_000, scrollback: 100 }
}

/** A running terminal as the Host describes it. */
export function infoOf(id: WebTerminalId, cwd = '/users/me'): WebTerminalInfo {
  return {
    id, title: 'zsh', shell: { name: 'zsh', path: '/bin/zsh', args: ['-i'] }, cwd, rows: 24, cols: 80,
    state: 'running', exitCode: null, origin: 'user', control: 'user',
  }
}

/** The state of a view once the Host has started its terminal. */
export function runningState(id: WebTerminalId, cwd = '/users/me'): TerminalViewState {
  return { phase: 'connected', writable: true, environment: environmentOf(cwd), info: infoOf(id, cwd), title: 'zsh' }
}

/** One terminal's model as the Host's service keeps it: a state the test moves, and the commands it records. */
export class FakeView {
  readonly state = createSnapshotStore<TerminalViewState>({ phase: 'idle', writable: false })
  readonly mount = vi.fn(() => () => { this.unmounted() })
  readonly unmounted = vi.fn()
  readonly write = vi.fn()
  readonly resize = vi.fn()
  readonly connect = vi.fn()
  readonly refresh = vi.fn(async () => {})
  readonly acknowledge = vi.fn()

  constructor(readonly id: WebTerminalId) {}
}

/** A terminal the model was asked to start, or to find, or to end. */
export interface FakeTerminalCall {
  readonly place: SessionId
  readonly id: WebTerminalId
  readonly launch?: TerminalLaunch
}

/** The Host's terminal model in the browser, as a test drives it. */
export class FakeTerminalModels implements TerminalModels {
  private readonly views = new Map<WebTerminalId, FakeView>()
  readonly started: FakeTerminalCall[] = []
  readonly found: FakeTerminalCall[] = []
  readonly ended: FakeTerminalCall[] = []
  /** Each hold, as asked: the last one is what the Host keeps now. */
  readonly holds: string[][] = []
  /** What `close` answers: `failed` stands for a process the Host could not end. */
  closeOutcome: 'ended' | 'failed' = 'ended'
  shells: readonly FakeShell[] = [{ name: 'zsh', path: '/bin/zsh', args: ['-i'] }, { name: 'bash', path: '/bin/bash', args: ['-i'] }]

  /** @param id - a terminal. @returns its model, when the model has one. */
  viewOf(id: WebTerminalId): FakeView | undefined {
    return this.views.get(id)
  }

  /** @returns the identities of the terminals the last hold asked the Host to keep. */
  held(): string[] {
    return [...this.holds.at(-1) ?? []]
  }

  readonly insertAtPrompt = vi.fn<TerminalModels['insertAtPrompt']>(async () => 'inserted')

  canPrefill(text: string): boolean {
    return !PREFILL_REFUSED_CHARACTERS.test(text)
  }

  start(place: SessionId, id: WebTerminalId, launch: TerminalLaunch = {}): FakeView {
    this.started.push({ place, id, launch })
    return this.remember(id)
  }

  view(place: SessionId, _key: string, _contentId: string, id: WebTerminalId): FakeView {
    this.found.push({ place, id })
    return this.remember(id)
  }

  async close(place: SessionId, _key: string, _contentId: string, id: WebTerminalId): Promise<'ended' | 'failed'> {
    this.ended.push({ place, id })
    this.views.delete(id)
    return this.closeOutcome
  }

  retainTabs(tabs: readonly { readonly sessionId: SessionId; readonly tabId: string }[]): void {
    this.holds.push(tabs.map(tab => tab.tabId))
  }

  async launchShells(
    _place: SessionId, _signal: AbortSignal,
  ): Promise<{ shells: readonly FakeShell[]; selectedShell: string | undefined }> {
    return { shells: this.shells, selectedShell: this.shells[0]?.path }
  }

  private remember(id: WebTerminalId): FakeView {
    let view = this.views.get(id)
    if (view === undefined) {
      view = new FakeView(id)
      this.views.set(id, view)
    }
    return view
  }
}

/** A canvas with the cards and tabs a test gives it. Closing a tab removes its record; closing a card keeps them. */
export class FakeCanvas implements CanvasOfTabs {
  readonly cards = createSnapshotStore<readonly CardSummary[]>([])
  readonly components = createSnapshotStore<readonly ComponentSummary[]>([])
  readonly focused = createSnapshotStore<FocusTarget | undefined>(undefined)
  readonly currentCanvas = createSnapshotStore(brandString<CanvasId>('canvas-a'))
  private sequence = 0
  /** Set it to make the canvas refuse the next tab or card asked for, as it refuses one for a card that is gone. */
  refuseNext = false

  readonly open = vi.fn<CanvasOfTabs['open']>(async (request) => {
    if (request.scene !== 'openatelier.chat/terminal') return { status: 'cancelled' }
    const state = terminalStateSchema.parse(request.target)
    return this.createCard({ userInitiated: true, first: { kind: 'openatelier.terminal', mode: 'state', state } })
  })
  readonly addComponent = vi.fn<CanvasOfTabs['addComponent']>(async (cardId, component) => {
    if (this.refuseNext) return this.refused()
    const card = this.cards.getSnapshot().find(item => item.id === cardId)
    if (card === undefined || card.status !== 'open') return { status: 'cancelled' }
    const componentId = this.publish(cardId, publishedOf(component))
    this.cards.set(this.cards.getSnapshot().map(item => item.id === cardId
      ? { ...item, componentIds: [...item.componentIds, componentId], selected: componentId }
      : item))
    return { status: 'opened', cardId, componentId }
  })

  readonly createCard = vi.fn<CanvasOfTabs['createCard']>(async (options: CreateCardOptions): Promise<OpenResult> => {
    if (this.refuseNext) return this.refused()
    const cardId = brandString<CardId>(`card-${String(++this.sequence)}`)
    const componentId = this.publish(cardId, publishedOf(options.first))
    this.cards.set([...this.cards.getSnapshot(), {
      id: cardId, canvasId: this.currentCanvas.getSnapshot(), status: 'open', rect: { x: 0, y: 0, w: 480, h: 360 },
      componentIds: [componentId], selected: componentId, placed: true, z: this.sequence,
    }])
    return { status: 'opened', cardId, componentId }
  })

  readonly close = vi.fn(async (target: ComponentId | CardId): Promise<boolean> => {
    this.components.set(this.components.getSnapshot().filter(component => component.id !== target))
    return true
  })

  /**
   * Add an open card to the canvas with one tab per state.
   * @param states - the states of the card's tabs, in order; the first is shown.
   * @returns the card.
   */
  addCard(...states: unknown[]): CardId {
    const cardId = brandString<CardId>(`card-${String(++this.sequence)}`)
    const componentIds = states.map(state => this.publish(cardId, { kind: 'openatelier.terminal', state }))
    this.cards.set([...this.cards.getSnapshot(), {
      id: cardId, canvasId: this.currentCanvas.getSnapshot(), status: 'open', rect: { x: 0, y: 0, w: 480, h: 360 },
      componentIds, selected: componentIds[0], placed: true, z: this.sequence,
    }])
    return cardId
  }

  /**
   * The tab that shows a terminal.
   * @param terminalId - the terminal.
   * @returns its tab's summary, when the canvas has it.
   */
  tabOf(terminalId: WebTerminalId): ComponentSummary | undefined {
    return this.components.getSnapshot().find(component => (component.state as { terminalId?: string }).terminalId === terminalId)
  }

  /**
   * Remove a tab, as closing it does.
   * @param componentId - the tab.
   */
  removeTab(componentId: ComponentId): void {
    this.components.set(this.components.getSnapshot().filter(component => component.id !== componentId))
  }

  /**
   * Mark a card closed, which keeps the records of its tabs.
   * @param cardId - the card.
   */
  closeCard(cardId: CardId): void {
    this.cards.set(this.cards.getSnapshot().map(card => card.id === cardId ? { ...card, status: 'closed' } : card))
    // As the canvas publishes it: a tab's status is its card's.
    this.components.set(this.components.getSnapshot().map(component => component.cardId === cardId ? { ...component, status: 'closed' } : component))
  }

  private publish(cardId: CardId, component: PublishedComponent): ComponentId {
    const componentId = brandString<ComponentId>(`component-${String(++this.sequence)}`)
    this.components.set([...this.components.getSnapshot(), {
      id: componentId, cardId, kind: component.kind, hostId: undefined, state: component.state, title: component.kind,
      status: 'open', openedFrom: undefined,
    }])
    return componentId
  }

  private refused(): OpenResult {
    this.refuseNext = false
    return { status: 'cancelled' }
  }
}
