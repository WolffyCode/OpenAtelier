/** A notice model over canvases a test sets by hand, and this device's storage in memory. */
import { vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ContentPlace } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { CanvasId, CardId, ComponentId } from '@openatelier/canvas/types'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { NoticeCanvas, NoticeKey, NoticeKind } from '../../src/contract.ts'
import type { NoticePlaces } from '../../src/client/canvas-places.ts'
import type { NoticeStorage } from '../../src/client/kept.ts'
import { NoticeModel } from '../../src/client/model.ts'
import { OutsideNotices, type OutsideNotice } from '../../src/client/outside.ts'
import type { OutsideMode } from '../../src/settings.ts'

/** @returns storage kept in a map. */
export function memoryStorage(): NoticeStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>()
  return {
    values,
    get length() { return values.size },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
    removeItem: (key) => { values.delete(key) },
  }
}

export const CANVAS_A = brandString<CanvasId>('canvas-a')
export const CANVAS_B = brandString<CanvasId>('canvas-b')

/**
 * @param canvasId - the canvas.
 * @param card - the card's id; its tab is `<card>-tab`.
 * @returns a tab on a card.
 */
export function placeOn(canvasId: CanvasId, card: string): ContentPlace {
  return { canvasId, cardId: brandString<CardId>(card), componentId: brandString<ComponentId>(`${card}-tab`) }
}

/** Canvases a test changes by hand: where each Session is open, what is looked at, which canvas shows. */
export class FakeCanvases implements NoticePlaces {
  private readonly revision = new ValueSource(0)
  readonly changes = [this.revision]
  readonly sessions = new Map<string, readonly ContentPlace[]>()
  seen = new Set<CardId>()
  current = CANVAS_A
  readonly go = vi.fn(async (_place: ContentPlace) => {})
  readonly goToCard = vi.fn(async (_cardId: CardId, _tabId: ComponentId | undefined, _canvasId: CanvasId | undefined) => {})
  readonly openSession = vi.fn(async (_sessionId: string) => {})
  private readonly canvases: ReadonlyMap<CanvasId, NoticeCanvas> = new Map([
    [CANVAS_A, { id: CANVAS_A, name: '登录重构', color: 'purple' }],
    [CANVAS_B, { id: CANVAS_B, name: '发版', color: 'teal' }],
  ])

  sessionPlaces = (sessionId: string): readonly ContentPlace[] => this.sessions.get(sessionId) ?? []
  /** The Sessions the model asked last to keep worked out. */
  retained: ReadonlySet<string> = new Set()
  retainSessions = (sessionIds: ReadonlySet<string>): void => { this.retained = sessionIds }
  seenCards = (): ReadonlySet<CardId> => this.seen
  currentCanvas = (): CanvasId => this.current
  canvasOf = (canvasId: CanvasId): NoticeCanvas | undefined => this.canvases.get(canvasId)
  kindNameOf = (_componentId: ComponentId): string | undefined => '对话'

  /**
   * @param sessionId - a Session.
   * @param places - where it is open now.
   */
  open(sessionId: string, places: readonly ContentPlace[]): void {
    this.sessions.set(sessionId, places)
    this.bump()
  }

  /** @param cards - the cards looked at now. */
  look(cards: readonly string[]): void {
    this.seen = new Set(cards.map(card => brandString<CardId>(card)))
    this.bump()
  }

  /** @param canvasId - the canvas shown now. */
  show(canvasId: CanvasId): void {
    this.current = canvasId
    this.bump()
  }

  private bump(): void {
    this.revision.set(this.revision.getSnapshot() + 1)
  }
}

export const REPLIED: NoticeKind = { kind: 'chat.replied', level: 'info', icon: 'github/comment', tone: 'primary', defaultEvent: () => '回了话' }
export const APPROVAL: NoticeKind = {
  kind: 'chat.approval', level: 'action', icon: 'status/warning', tone: 'attention', defaultEvent: () => '等你批准', goLabel: () => '去批准',
}
export const SYNCED: NoticeKind = { kind: 'chat.synced', level: 'quiet', icon: 'github/comment', tone: 'muted', defaultEvent: () => '同步完了' }

/**
 * @param storage - this device's storage; a fresh one when not given.
 * @returns a model over fake canvases, the kinds turned off and what goes outside the window; it has
 * the chat plugin's channel with its three kinds registered.
 */
export function noticeModel(storage: NoticeStorage = memoryStorage()) {
  const canvases = new FakeCanvases()
  const muted = new Set<string>()
  const outside = {
    mode: 'action' as OutsideMode,
    show: vi.fn((_notice: OutsideNotice) => {}),
    close: vi.fn((_key: NoticeKey) => {}),
  }
  const model = new NoticeModel({
    storage, places: canvases, host: brandString<HostId>('local'), isMuted: kind => muted.has(kind),
    outside: new OutsideNotices(outside, () => outside.mode, (event, summary) => `${event}：${summary}`),
  })
  const chat = model.channel('chat')
  for (const kind of [REPLIED, APPROVAL, SYNCED]) chat.registerKind(kind)
  return { model, canvases, chat, storage, muted, outside }
}
