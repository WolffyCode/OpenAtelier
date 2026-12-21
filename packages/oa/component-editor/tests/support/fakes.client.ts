/**
 * Stand-ins for what the file package talks to: a canvas whose cards, tabs and focus a test arranges and the package's
 * commands change, and the live metadata of files, which a test moves file by file.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type {
  CanvasId, CardId, CardSummary, ComponentId, ComponentSummary, FocusTarget, NewComponent, OpenResult,
} from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { TabSessions } from '@openatelier/canvas/client/tab-sessions'
import { vi } from 'vitest'
import { EDITOR_KIND } from '../../src/contract.ts'
import { FileCards } from '../../src/client/file-cards.ts'
import { createEditorService, type CanvasOfFiles } from '../../src/client/service.ts'
import { addressOf, EditorSession, type FileResources } from '../../src/client/sessions.ts'
import { editorStateSchema } from '../../src/client/state.ts'

/** A canvas as the package's commands and a test change it. */
export class FakeCanvas implements CanvasOfFiles {
  readonly cards = new ValueSource<readonly CardSummary[]>([])
  readonly components = new ValueSource<readonly ComponentSummary[]>([])
  readonly focused = new ValueSource<FocusTarget | undefined>(undefined)
  readonly currentCanvas = new ValueSource(brandString<CanvasId>('canvas-a'))
  private sequence = 0

  readonly addComponent = vi.fn<CanvasOfFiles['addComponent']>(async (cardId, component) => {
    await Promise.resolve()
    const card = this.cards.getSnapshot().find(item => item.id === cardId)
    if (card?.status !== 'open') return { status: 'cancelled' }
    return this.opened(cardId, this.addTab(cardId, component))
  })

  readonly createCard = vi.fn<CanvasOfFiles['createCard']>(async ({ first }) => {
    await Promise.resolve()
    if (first === undefined) throw new Error('A file always brings its tab')
    const cardId = this.addCard()
    return this.opened(cardId, this.addTab(cardId, first))
  })

  readonly reveal = vi.fn<CanvasOfFiles['reveal']>(async (target) => {
    const tab = this.components.getSnapshot().find(item => item.id === target)
    if (tab === undefined) return { status: 'rejected', reason: 'invalid-target' }
    this.select(tab.id)
    return { status: 'revealed', cardId: tab.cardId, componentId: tab.id }
  })

  /** Add an empty open card on top of the others. @returns the card. */
  addCard(): CardId {
    const id = brandString<CardId>(`card-${++this.sequence}`)
    this.cards.set([...this.cards.getSnapshot(), {
      id, canvasId: this.currentCanvas.getSnapshot(), status: 'open', rect: { x: 0, y: 0, w: 400, h: 300 },
      componentIds: [], selected: undefined, placed: true, z: this.sequence,
    }])
    return id
  }

  /** Put a tab in a card and show it there. @returns the tab. */
  addTab(cardId: CardId, component: NewComponent | { readonly kind: string; readonly state: unknown }): ComponentId {
    const id = brandString<ComponentId>(`tab-${++this.sequence}`)
    const state = 'state' in component ? component.state : undefined
    this.components.set([...this.components.getSnapshot(), {
      id, cardId, kind: component.kind, hostId: undefined, state, title: id, status: 'open', openedFrom: undefined,
    }])
    this.cards.set(this.cards.getSnapshot().map(card => card.id === cardId
      ? { ...card, componentIds: [...card.componentIds, id], selected: id }
      : card))
    return id
  }

  /** Put a file in a card. @returns its tab. */
  addFile(cardId: CardId, path: string): ComponentId {
    return this.addTab(cardId, { kind: EDITOR_KIND, state: { path } })
  }

  /** Bring a tab to the front of its card and give it the focus, as a click on it does. */
  select(tabId: ComponentId): void {
    const tab = this.components.getSnapshot().find(item => item.id === tabId)
    if (tab === undefined) throw new Error(`No tab ${tabId}`)
    this.cards.set(this.cards.getSnapshot().map(card => card.id === tab.cardId ? { ...card, selected: tabId } : card))
    this.focused.set({ cardId: tab.cardId, componentId: tabId })
  }

  /** Close a card, which keeps its tabs' records. */
  closeCard(cardId: CardId): void {
    this.cards.set(this.cards.getSnapshot().map(card => card.id === cardId ? { ...card, status: 'closed' } : card))
    this.components.set(this.components.getSnapshot().map(tab => tab.cardId === cardId ? { ...tab, status: 'closed' } : tab))
  }

  /** Close a tab. */
  removeTab(tabId: ComponentId): void {
    this.components.set(this.components.getSnapshot().filter(tab => tab.id !== tabId))
  }

  private opened(cardId: CardId, componentId: ComponentId): OpenResult {
    this.focused.set({ cardId, componentId })
    return { status: 'opened', cardId, componentId }
  }
}

const LOADING: ResourceSnapshot<unknown> = { status: 'loading', value: undefined, failure: undefined }

/** The live metadata of files. */
export class FakeResources implements FileResources {
  private readonly files = new Map<string, ValueSource<ResourceSnapshot<unknown>>>()
  /** How many follow each address now. */
  readonly followers = new Map<string, number>()

  readonly source: FileResources['source'] = (address) => {
    const file = this.at(address)
    return {
      getSnapshot: file.getSnapshot,
      subscribe: (listener) => {
        const stop = file.subscribe(listener)
        this.followers.set(address, (this.followers.get(address) ?? 0) + 1)
        return () => {
          stop()
          this.followers.set(address, (this.followers.get(address) ?? 0) - 1)
        }
      },
    }
  }

  /** The file is there, at a version. */
  found(path: string, version = 'v1'): void {
    this.at(addressOf(path)).set({ status: 'live', value: { absolutePath: path, version }, failure: undefined })
  }

  /** The Host cannot give the file. */
  failed(path: string, code: string): void {
    const failure = Object.assign(new Error(`${code} at ${path}`), { code, details: { path } })
    this.at(addressOf(path)).set({ status: 'failed', value: undefined, failure: failure as never })
  }

  private at(address: string): ValueSource<ResourceSnapshot<unknown>> {
    let file = this.files.get(address)
    if (file === undefined) {
      file = new ValueSource(LOADING)
      this.files.set(address, file)
    }
    return file
  }
}

/** The package's model over the two stand-ins. */
export function setup() {
  const canvas = new FakeCanvas()
  const resources = new FakeResources()
  const trash = new ValueSource<readonly { readonly id: string }[]>([])
  const sessions = new TabSessions<EditorSession>({
    canvas, trash, kind: EDITOR_KIND,
    create: (tab) => {
      const state = editorStateSchema.safeParse(tab.state)
      return state.success ? new EditorSession(tab.id, state.data, resources) : undefined
    },
  })
  const cards = new FileCards(canvas)
  return { canvas, resources, trash, sessions, cards, editor: createEditorService(canvas, sessions, cards) }
}
