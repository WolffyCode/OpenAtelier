/**
 * The notice model (E6, S11 二): every notice the plugins post, what is read, resolved and kept, how they merge by
 * Session, the line rolling out of the bell, and the marks the canvases draw. The bell, the center and the dots only
 * draw what this says, so they can come and go while the notices stay.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type { CanvasMark, CanvasMarkLevel } from '@openatelier/canvas/client/canvases-contract'
import type { ContentPlace } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { CanvasId, CardId, ComponentId } from '@openatelier/canvas/types'
import type { HostId } from '@openatelier/hosts/client/contract'
import {
  NOTICE_ACTIONS_MAX, QUESTION_CHOICES_MAX, type ClearedNotices, type MergedNotice, type NoticeActionEvent,
  type NoticeCenterService, type NoticeChannel, type NoticeKey, type NoticeKind, type NoticeLevel, type NoticeOpening,
  type NoticePatch, type NoticePost, type NoticeRoll, type NoticeView, type UnreadCount,
} from '../contract.ts'
import type { NoticePlaces } from './canvas-places.ts'
import { isWaiting, keptByRules, KeptNotices, readKept, writeKept, type NoticeRecord, type NoticeStorage } from './kept.ts'
import type { OutsideNotices } from './outside.ts'
import { RollingLine } from './rolling.ts'

/** A resolved `action` notice stays with the ones needing the user this long, showing what came of it (S11 2.7). */
export const SETTLE_MS = 2000
/** The host cuts a notice's title at this many characters (S11 2.2). */
export const TITLE_MAX_CHARS = 24
const DO_NOT_DISTURB_STORAGE_KEY = 'openatelier.notices.doNotDisturb'

/** Higher first: a notice waiting for the user is above one to read, which is above one only recorded. */
const LEVEL_RANK: Readonly<Record<NoticeLevel, number>> = { action: 2, info: 1, quiet: 0 }

/** What the model is built on. */
export interface NoticeModelOptions {
  readonly storage: NoticeStorage
  readonly places: NoticePlaces
  /** The host notices are recorded from; this window has only its own for now. */
  readonly host: HostId
  /** The notices that also go to the system. */
  readonly outside: Pick<OutsideNotices, 'offer' | 'prune'>
  /** @returns whether the user turned the kind off. */
  readonly isMuted: (kind: string) => boolean
}

/** A kind as its plugin registered it. */
export interface RegisteredKind {
  readonly pluginId: string
  /** Undefined when the plugin gave none. */
  readonly pluginName: (() => string) | undefined
  /** Registered by the application itself, not by a plugin. */
  readonly isFromApp: boolean
  readonly kind: NoticeKind
}

/** Who posts through a channel. */
type Poster = Omit<RegisteredKind, 'kind'>

/** A notice's records as one row of the center: the newest first, then the older ones of its group. */
interface NoticeGroup {
  readonly head: NoticeRecord
  readonly merged: readonly NoticeRecord[]
}

/** A card on a canvas. */
interface CardSpot {
  readonly canvasId: CanvasId
  readonly cardId: CardId
}

/** Where a notice is open, worked out once per refresh: the cards of its Session, or its card. */
interface NoticeSpot {
  readonly cards: readonly CardSpot[]
  /** Every tab showing its Session; none for a notice not about a Session. */
  readonly sessionPlaces: readonly ContentPlace[]
}

const NOWHERE: NoticeSpot = { cards: [], sessionPlaces: [] }

/** One row as drawn, where it is open and what it asks of the user. */
interface NoticeRow {
  readonly view: NoticeView
  readonly spot: NoticeSpot
  readonly mark: CanvasMark | undefined
}

const NO_UNREAD: UnreadCount = { count: 0, hasAction: false }

/**
 * @param pluginId - the plugin posting.
 * @param id - its id for the notice.
 * @returns the notice's key across plugins.
 */
function keyOf(pluginId: string, id: string): NoticeKey {
  return `${pluginId}/${id}` as NoticeKey
}

/**
 * @param record - a notice.
 * @returns its group: the one its plugin named, else its Session, else its card, else itself.
 */
function groupOf(record: NoticeRecord): string {
  const about = record.post.about
  if (record.post.groupKey !== undefined) return `${record.pluginId}/${record.post.groupKey}`
  if (about?.sessionId !== undefined) return `session/${about.sessionId}`
  if (about?.cardId !== undefined) return `card/${about.cardId}`
  return record.key
}

/**
 * @param posted - the level a notice was posted with, if any.
 * @param kind - its kind.
 * @returns the level it gets: the posted one, never above its kind's.
 */
function levelWithin(posted: NoticeLevel | undefined, kind: NoticeKind): NoticeLevel {
  if (posted === undefined) return kind.level
  return LEVEL_RANK[posted] <= LEVEL_RANK[kind.level] ? posted : kind.level
}

/**
 * @param pluginId - the plugin posting, named when buttons are dropped.
 * @param post - a notice as posted.
 * @returns it with no more buttons than its row draws (S11 2.2, 2.7).
 */
function withinActions(pluginId: string, post: NoticePost): NoticePost {
  const limit = post.ask === 'question' ? QUESTION_CHOICES_MAX : NOTICE_ACTIONS_MAX
  if (post.actions === undefined || post.actions.length <= limit) return post
  console.warn(`notices: ${pluginId} gave ${post.id} ${String(post.actions.length)} buttons; only the first ${String(limit)} are drawn`)
  return { ...post, actions: post.actions.slice(0, limit) }
}

/**
 * @param record - a notice.
 * @param now - current epoch ms.
 * @returns whether it was resolved a moment ago and still stands with the ones needing the user.
 */
function isSettlingAt(record: NoticeRecord, now: number): boolean {
  return record.resolvedAt !== undefined && now - record.resolvedAt < SETTLE_MS
}

/**
 * @param title - a posted title.
 * @returns it cut to {@link TITLE_MAX_CHARS} characters.
 */
function cutTitle(title: string): string {
  const characters = Array.from(title)
  return characters.length <= TITLE_MAX_CHARS ? title : characters.slice(0, TITLE_MAX_CHARS).join('')
}

/**
 * @param post - a notice.
 * @returns the Session opening it goes to: its target's, else the Session it is about.
 */
function sessionTargetOf(post: NoticePost): string | undefined {
  const { target } = post
  if (target === undefined) return post.about?.sessionId
  return 'sessionId' in target ? target.sessionId : undefined
}

/**
 * @param post - a notice.
 * @returns the card opening it goes to: its target's, else the card it is about.
 */
function cardTargetOf(post: NoticePost): { readonly cardId: CardId; readonly tabId?: ComponentId } | undefined {
  const { target, about } = post
  if (target !== undefined) return 'cardId' in target ? target : undefined
  if (about?.cardId === undefined) return undefined
  return about.tabId === undefined ? { cardId: about.cardId } : { cardId: about.cardId, tabId: about.tabId }
}

/** Every notice, and what the center, the bell and the canvases are drawn from; it is `ctx.noticeCenter`. */
export class NoticeModel implements NoticeCenterService {
  private records = new Map<NoticeKey, NoticeRecord>()
  private readonly kinds = new Map<string, RegisteredKind>()
  private readonly kindList = new ValueSource<readonly RegisteredKind[]>([])
  private readonly actionHandlers = new Map<string, Set<(event: NoticeActionEvent) => void>>()
  /** When each card of the canvas shown was last looked at, for the canvas a Session's notice names. */
  private readonly lastSeenAt = new Map<CardId, number>()
  /** Sessions with a card open since this window started: one of them losing its last card clears its news. */
  private readonly sessionsOpen = new Set<string>()
  /** The place picked last in 「去哪一张」, per Session. */
  private readonly pickedPlace = new Map<string, ContentPlace>()
  private readonly rollingLine = new RollingLine()
  private readonly isDoNotDisturb: ValueSource<boolean>
  private readonly views = new ValueSource<readonly NoticeView[]>([])
  private readonly unreadCount = new ValueSource<UnreadCount>(NO_UNREAD, sameUnread)
  private readonly roll = new ValueSource<NoticeRoll | undefined>(undefined)
  private readonly canvasMarks = new ValueSource<ReadonlyMap<CanvasId, CanvasMark>>(new Map(), sameMarks)
  private readonly cardMarks = new ValueSource<ReadonlyMap<CardId, CanvasMark>>(new Map(), sameMarks)
  /** The rows drawn last, by key: a row whose view is the same keeps its object, so it is not drawn again. */
  private drawnViews: ReadonlyMap<NoticeKey, NoticeView> = new Map()
  private settleTimer: ReturnType<typeof setTimeout> | undefined
  private readonly kept: KeptNotices
  private readonly releases: (() => void)[] = []

  /** Every notice kept, newest first, merged by group. */
  readonly notices: HostObservable<readonly NoticeView[]> = this.views
  /** The kinds registered now, in the order they were. */
  readonly registeredKinds: HostObservable<readonly RegisteredKind[]> = this.kindList
  readonly unread: HostObservable<UnreadCount> = this.unreadCount
  /** The line rolling out of the bell now. */
  readonly rolling: HostObservable<NoticeRoll | undefined> = this.roll
  readonly doNotDisturb: HostObservable<boolean>
  /** Per canvas with unread notices, the highest level and its newest notice's words (S13 十). */
  readonly unreadByCanvas: HostObservable<ReadonlyMap<CanvasId, CanvasMark>> = this.canvasMarks
  /** Per card of the canvas shown with unread notices, the same (S11 2.6: the dots at the edges). */
  readonly unreadByCard: HostObservable<ReadonlyMap<CardId, CanvasMark>> = this.cardMarks

  /** @param options - storage, the canvases and the host. */
  constructor(private readonly options: NoticeModelOptions) {
    this.isDoNotDisturb = new ValueSource(readKept(options.storage, DO_NOT_DISTURB_STORAGE_KEY) === 'true')
    this.doNotDisturb = this.isDoNotDisturb
    this.kept = new KeptNotices(options.storage)
    for (const record of keptByRules(this.kept.read(), Date.now())) this.records.set(record.key, record)
    for (const source of options.places.changes) this.releases.push(source.subscribe(() => { this.refresh() }))
    this.releases.push(this.rollingLine.line.subscribe(() => { this.publishRoll() }))
    this.refresh()
  }

  /**
   * @param pluginId - the plugin posting.
   * @param pluginName - its name in the settings, localized.
   * @returns its channel.
   */
  channel(pluginId: string, pluginName?: () => string): NoticeChannel {
    return this.channelOf({ pluginId, pluginName, isFromApp: false })
  }

  /**
   * @param pluginId - the part of the application posting (the backend link, updates).
   * @returns its channel; what it posts groups under 「软件和后台」.
   */
  appChannel(pluginId: string): NoticeChannel {
    return this.channelOf({ pluginId, pluginName: undefined, isFromApp: true })
  }

  private channelOf(poster: Poster): NoticeChannel {
    const { pluginId, isFromApp } = poster
    return {
      registerKind: kind => this.registerKind(poster, kind),
      post: (notice) => { this.post(pluginId, notice, isFromApp) },
      update: (id, patch) => { this.update(pluginId, id, patch) },
      withdraw: (id) => { this.withdraw(pluginId, id) },
      resolve: (id, outcome) => { this.resolve(pluginId, id, outcome) },
      onAction: handler => this.onAction(pluginId, handler),
    }
  }

  /** @param isHeld - the pointer rests on the rolling line. */
  holdRoll(isHeld: boolean): void {
    this.rollingLine.hold(isHeld)
  }

  dismissRoll(): void {
    this.rollingLine.dismiss()
  }

  /** @param key - a notice: it and the older ones of its group are read. */
  markRead(key: NoticeKey): void {
    const group = this.groupRecords(key)
    this.change(group.filter(record => !record.isRead).map(record => ({ ...record, isRead: true })))
  }

  /** Every notice is read but the `action` ones, which are read only when opened or dealt with. */
  markAllRead(): void {
    const unread = [...this.records.values()].filter(record => !record.isRead && record.level !== 'action')
    this.change(unread.map(record => ({ ...record, isRead: true })))
  }

  /**
   * @param key - a notice: it and the older ones of its group go, but an `action` one still waiting.
   * @returns what went.
   */
  clear(key: NoticeKey): ClearedNotices {
    return this.remove(this.groupRecords(key).filter(record => !isWaiting(record)))
  }

  /** @returns the read notices that went, the ones still waiting staying. */
  clearRead(): ClearedNotices {
    return this.remove([...this.records.values()].filter(record => record.isRead && !isWaiting(record)))
  }

  /**
   * @param key - a notice.
   * @param actionId - one of its buttons, or its wider yes: handed to its plugin. Pressing it reads the notice.
   */
  runAction(key: NoticeKey, actionId: string): void {
    const record = this.records.get(key)
    if (record === undefined) return
    if (!record.isRead) this.change([{ ...record, isRead: true }])
    for (const handler of this.actionHandlers.get(record.pluginId) ?? []) handler({ id: record.post.id, actionId })
  }

  /**
   * Go where a notice points (S11 2.10), reading it.
   * @param key - a notice.
   * @returns what it did, or the cards to choose from.
   */
  async open(key: NoticeKey): Promise<NoticeOpening> {
    const record = this.records.get(key)
    if (record === undefined) return { kind: 'went' }
    this.markRead(key)
    const places = this.options.places
    const sessionId = sessionTargetOf(record.post)
    if (sessionId !== undefined) {
      const sessionPlaces = places.sessionPlaces(sessionId)
      const [only] = sessionPlaces
      if (only === undefined) {
        await places.openSession(sessionId)
        return { kind: 'went' }
      }
      if (sessionPlaces.length === 1) {
        await places.go(only)
        return { kind: 'went' }
      }
      const preferred = this.preferredPlace(sessionId, sessionPlaces)
      return { kind: 'choose', places: sessionPlaces, ...preferred === undefined ? {} : { preferred } }
    }
    const card = cardTargetOf(record.post)
    if (card !== undefined) await places.goToCard(card.cardId, card.tabId, record.post.about?.canvasId)
    // A settings page opens from the settings, which come later; the notice is read all the same.
    return { kind: 'went' }
  }

  /**
   * Go to the card picked for a notice; it is the one picked next time.
   * @param key - a notice.
   * @param place - one of the places `open` offered.
   */
  async openPlace(key: NoticeKey, place: ContentPlace): Promise<void> {
    // Kept under the Session `open` asked about, so the next open finds the pick there.
    const record = this.records.get(key)
    const sessionId = record === undefined ? undefined : sessionTargetOf(record.post)
    if (sessionId !== undefined) this.pickedPlace.set(sessionId, place)
    await this.options.places.go(place)
  }

  /** @param isOn - only `action` notices roll out while on; kept on this device. */
  setDoNotDisturb(isOn: boolean): void {
    // Not kept, it still holds in this window until it closes.
    writeKept(this.options.storage, DO_NOT_DISTURB_STORAGE_KEY, String(isOn))
    this.isDoNotDisturb.set(isOn)
  }

  /** Write what is kept now rather than a moment later: the window is going away. */
  keepNow(): void {
    this.kept.flush()
  }

  /** Stop listening to the canvases and the timers, and write what is kept. */
  dispose(): void {
    for (const release of this.releases.splice(0)) release()
    this.rollingLine.dispose()
    if (this.settleTimer !== undefined) clearTimeout(this.settleTimer)
    this.options.places.retainSessions(new Set())
    this.kept.flush()
  }

  private registerKind(poster: Poster, kind: NoticeKind): () => void {
    const { pluginId } = poster
    const registered = this.kinds.get(kind.kind)
    if (registered !== undefined && registered.pluginId !== pluginId) {
      console.error(`notices: ${pluginId} cannot register the kind ${kind.kind}, which ${registered.pluginId} has`)
      return () => {}
    }
    const entry: RegisteredKind = { ...poster, kind }
    this.kinds.set(kind.kind, entry)
    this.kindsChanged()
    return () => {
      if (this.kinds.get(kind.kind) !== entry) return
      this.kinds.delete(kind.kind)
      this.kindsChanged()
    }
  }

  private kindsChanged(): void {
    this.kindList.set([...this.kinds.values()])
    this.refresh()
  }

  /** The level a notice gets: only recorded when the user turned its kind off, which one needing the user never is. */
  private levelOf(post: NoticePost, kind: NoticeKind): NoticeLevel {
    const level = levelWithin(post.level, kind)
    return level === 'info' && this.options.isMuted(kind.kind) ? 'quiet' : level
  }

  private post(pluginId: string, posted: NoticePost, isFromApp: boolean): void {
    const notice = withinActions(pluginId, posted)
    const registered = this.kinds.get(notice.kind)
    if (registered === undefined || registered.pluginId !== pluginId) {
      console.error(`notices: ${pluginId} posted ${notice.id} of the kind ${notice.kind} it has not registered; dropped`)
      return
    }
    const key = keyOf(pluginId, notice.id)
    const existing = this.records.get(key)
    // A plugin posts what still holds again when it starts; the same notice again changes nothing.
    if (existing !== undefined && deepEqualJson(existing.post, notice)) return
    const level = this.levelOf(notice, registered.kind)
    const fresh: NoticeRecord = {
      key, pluginId, hostId: this.options.host, post: notice, level, time: Date.now(), isRead: false, isFromApp,
    }
    // Something to read about a Session or card being looked at is read as it comes (S11 2.1); a request is not; a
    // quiet one always is (2.4: it is only kept, never counted or shown as unread).
    const isReadOnArrival = level === 'quiet' || (level !== 'action' && this.isLookedAt(this.spotOf(fresh)))
    const record = isReadOnArrival ? { ...fresh, isRead: true } : fresh
    this.records.set(key, record)
    const arrival = { key, level, isRead: record.isRead, isDoNotDisturb: this.isDoNotDisturb.getSnapshot() }
    this.rollingLine.offer({ ...arrival, source: groupOf(record) })
    const { summary, event = registered.kind.defaultEvent() } = notice
    this.options.outside.offer({ ...arrival, title: cutTitle(notice.title), event, ...summary === undefined ? {} : { summary } })
    this.refresh()
  }

  private update(pluginId: string, id: string, patch: NoticePatch): void {
    const record = this.records.get(keyOf(pluginId, id))
    const registered = this.kinds.get(record?.post.kind ?? '')
    if (record === undefined || registered === undefined) return
    const post = withinActions(pluginId, { ...record.post, ...patch })
    const level = this.levelOf(post, registered.kind)
    // Turned quiet, it is read as a quiet one coming is (S11 2.4).
    const isRead = record.isRead || level === 'quiet'
    this.change([{ ...record, post, level, isRead, time: Date.now() }])
  }

  private withdraw(pluginId: string, id: string): void {
    if (!this.records.delete(keyOf(pluginId, id))) return
    this.refresh()
  }

  private resolve(pluginId: string, id: string, outcome: string | undefined): void {
    const record = this.records.get(keyOf(pluginId, id))
    if (record === undefined || record.resolvedAt !== undefined) return
    if (record.level !== 'action') {
      console.warn(`notices: ${pluginId} resolved ${id}, which needs nothing of the user; nothing changes`)
      return
    }
    this.change([{ ...record, isRead: true, resolvedAt: Date.now(), ...outcome === undefined ? {} : { outcome } }])
  }

  private onAction(pluginId: string, handler: (event: NoticeActionEvent) => void): () => void {
    const handlers = this.actionHandlers.get(pluginId) ?? new Set()
    handlers.add(handler)
    this.actionHandlers.set(pluginId, handlers)
    return () => { handlers.delete(handler) }
  }

  /** Put changed records in and refresh. */
  private change(changed: readonly NoticeRecord[]): void {
    if (changed.length === 0) return
    for (const record of changed) this.records.set(record.key, record)
    this.refresh()
  }

  private remove(removed: readonly NoticeRecord[]): ClearedNotices {
    for (const record of removed) this.records.delete(record.key)
    if (removed.length > 0) this.refresh()
    return {
      count: removed.length,
      undo: () => {
        // A notice its plugin posted again meanwhile keeps the newer version.
        const back = removed.filter(record => !this.records.has(record.key))
        this.change(back)
      },
    }
  }

  /** The records shown in the same row as a notice: its group, or only it when it stands alone. */
  private groupRecords(key: NoticeKey): readonly NoticeRecord[] {
    const record = this.records.get(key)
    if (record === undefined) return []
    const now = Date.now()
    if (this.standsAlone(record, now)) return [record]
    const group = groupOf(record)
    return [...this.records.values()].filter(other => !this.standsAlone(other, now) && groupOf(other) === group)
  }

  /** A notice waiting for the user, or settling, is a row of its own: it never hides under newer news. */
  private standsAlone(record: NoticeRecord, now: number): boolean {
    return isWaiting(record) || isSettlingAt(record, now)
  }

  private spotOf(record: NoticeRecord): NoticeSpot {
    const about = record.post.about
    if (about?.sessionId !== undefined) {
      const sessionPlaces = this.options.places.sessionPlaces(about.sessionId)
      return { cards: sessionPlaces, sessionPlaces }
    }
    if (about?.cardId === undefined) return NOWHERE
    const canvasId = about.canvasId ?? this.options.places.currentCanvas()
    return { cards: [{ canvasId, cardId: about.cardId }], sessionPlaces: [] }
  }

  /** Whether a card of the canvas shown with the notice's Session or card on it is being looked at. */
  private isLookedAt(spot: NoticeSpot): boolean {
    const seen = this.options.places.seenCards()
    const current = this.options.places.currentCanvas()
    return spot.cards.some(card => card.canvasId === current && seen.has(card.cardId))
  }

  /** The place gone to last for a Session, else its card looked at last. */
  private preferredPlace(sessionId: string, places: readonly ContentPlace[]): ContentPlace | undefined {
    const picked = this.pickedPlace.get(sessionId)
    const isPickedStillThere = picked !== undefined && places.some(place => place.componentId === picked.componentId)
    if (isPickedStillThere) return picked
    return this.lastLookedAt(places)
  }

  private lastLookedAt<T extends CardSpot>(places: readonly T[]): T | undefined {
    let latest: T | undefined
    let latestAt = -1
    for (const place of places) {
      const seenAt = this.lastSeenAt.get(place.cardId) ?? -1
      if (seenAt > latestAt) {
        latest = place
        latestAt = seenAt
      }
    }
    return latest
  }

  /** Bring every derived value up to date with the records and the canvases. */
  private refresh(): void {
    const now = Date.now()
    const places = this.options.places
    for (const cardId of places.seenCards()) this.lastSeenAt.set(cardId, now)
    const spots = new Map<NoticeKey, NoticeSpot>()
    const spotOf = (record: NoticeRecord) => {
      const cached = spots.get(record.key)
      if (cached !== undefined) return cached
      const spot = this.spotOf(record)
      spots.set(record.key, spot)
      return spot
    }
    this.readWhatIsLookedAt(spotOf)
    this.clearNewsOfClosedSessions(spotOf)
    this.records = new Map(keptByRules([...this.records.values()], now).map(record => [record.key, record]))
    const drawn = this.drawnViews
    const rows = this.groups(now).flatMap((group): NoticeRow[] => {
      const spot = spotOf(group.head)
      const fresh = this.viewOf(group, spot, now)
      if (fresh === undefined) return []
      const before = drawn.get(fresh.key)
      const view = before !== undefined && deepEqualJson(before, fresh) ? before : fresh
      return [{ view, spot, mark: this.markOf(group) }]
    })
    this.drawnViews = new Map(rows.map(row => [row.view.key, row.view]))
    this.views.set(rows.map(row => row.view))
    this.unreadCount.set(unreadOf(rows))
    this.canvasMarks.set(highestMarks(rows.map(row => ({ keys: row.spot.cards.map(card => card.canvasId), mark: row.mark }))))
    const current = places.currentCanvas()
    const cardsShown = (row: NoticeRow) => row.spot.cards.filter(card => card.canvasId === current).map(card => card.cardId)
    this.cardMarks.set(highestMarks(rows.map(row => ({ keys: cardsShown(row), mark: row.mark }))))
    const isStillNew = (key: NoticeKey) => {
      const record = this.records.get(key)
      return record !== undefined && !record.isRead && record.resolvedAt === undefined
    }
    this.rollingLine.prune(isStillNew)
    this.options.outside.prune(isStillNew)
    this.publishRoll()
    this.scheduleSettling(now)
    this.kept.write([...this.records.values()])
    this.options.places.retainSessions(sessionsNamed(this.records.values()))
  }

  /** News about a Session or card being looked at is read (S11 2.4); a request waits to be opened or dealt with. */
  private readWhatIsLookedAt(spotOf: (record: NoticeRecord) => NoticeSpot): void {
    for (const record of this.records.values()) {
      const isNews = !record.isRead && record.level !== 'action'
      if (isNews && this.isLookedAt(spotOf(record))) this.records.set(record.key, { ...record, isRead: true })
    }
  }

  /** A Session whose last card was closed keeps its requests and drops its news (S11 2.4 第 5 条). */
  private clearNewsOfClosedSessions(spotOf: (record: NoticeRecord) => NoticeSpot): void {
    const closed = new Set<string>()
    for (const record of this.records.values()) {
      const sessionId = record.post.about?.sessionId
      if (sessionId === undefined) continue
      if (spotOf(record).cards.length > 0) this.sessionsOpen.add(sessionId)
      else if (this.sessionsOpen.has(sessionId)) closed.add(sessionId)
    }
    for (const sessionId of closed) {
      this.sessionsOpen.delete(sessionId)
      for (const record of [...this.records.values()]) {
        const isNewsOfClosed = record.post.about?.sessionId === sessionId && record.level === 'info'
        if (isNewsOfClosed) this.records.delete(record.key)
      }
    }
  }

  /** The rows, newest first: notices merged by group, the ones waiting for the user standing alone. */
  private groups(now: number): readonly NoticeGroup[] {
    const newestFirst = [...this.records.values()]
      .filter(record => this.kinds.has(record.post.kind))
      .toSorted((left, right) => right.time - left.time)
    const rows: { head: NoticeRecord; merged: NoticeRecord[] }[] = []
    const rowOfGroup = new Map<string, { head: NoticeRecord; merged: NoticeRecord[] }>()
    for (const record of newestFirst) {
      if (this.standsAlone(record, now)) {
        rows.push({ head: record, merged: [] })
        continue
      }
      const group = groupOf(record)
      const row = rowOfGroup.get(group)
      if (row !== undefined) {
        row.merged.push(record)
        continue
      }
      const fresh = { head: record, merged: [] }
      rowOfGroup.set(group, fresh)
      rows.push(fresh)
    }
    return rows
  }

  private viewOf(group: NoticeGroup, spot: NoticeSpot, now: number): NoticeView | undefined {
    const { head } = group
    const registered = this.kinds.get(head.post.kind)
    if (registered === undefined) return undefined
    const { kind } = registered
    const { post } = head
    const places = this.options.places
    // The card it names is the one looked at last, else one on the canvas shown, else any (S11 2.7 第三行).
    const shownCard = this.lastLookedAt(spot.cards) ?? spot.cards.find(card => card.canvasId === places.currentCanvas())
      ?? spot.cards[0]
    const canvasId = shownCard?.canvasId ?? post.about?.canvasId
    const canvas = canvasId === undefined ? undefined : places.canvasOf(canvasId)
    const tabOfCard = spot.sessionPlaces.find(place => place.cardId === shownCard?.cardId)?.componentId
    const tabId = post.about?.tabId ?? tabOfCard
    const sourceKindName = tabId === undefined ? undefined : places.kindNameOf(tabId)
    const merged = group.merged.map((record): MergedNotice => ({
      key: record.key,
      event: record.post.event ?? kind.defaultEvent(),
      ...record.post.summary === undefined ? {} : { summary: record.post.summary },
      time: record.time,
      isRead: record.isRead,
    }))
    return {
      key: head.key,
      kind: kind.kind,
      level: head.level,
      icon: kind.icon,
      tone: kind.tone,
      title: cutTitle(post.title),
      event: post.event ?? kind.defaultEvent(),
      ...kind.goLabel === undefined ? {} : { goLabel: kind.goLabel() },
      ...post.summary === undefined ? {} : { summary: post.summary },
      time: head.time,
      source: { pluginId: head.pluginId, hostId: head.hostId, ...post.about },
      ...sourceKindName === undefined ? {} : { sourceKindName },
      ...post.target === undefined ? {} : { target: post.target },
      actions: post.actions ?? [],
      ...post.ask === undefined ? {} : { ask: post.ask },
      ...post.command === undefined ? {} : { command: post.command },
      ...post.wider === undefined ? {} : { wider: post.wider },
      isResolved: head.resolvedAt !== undefined,
      isSettling: isSettlingAt(head, now),
      ...head.outcome === undefined ? {} : { outcome: head.outcome },
      isRead: head.isRead && group.merged.every(record => record.isRead),
      isFromApp: head.isFromApp,
      merged,
      cardCount: spot.sessionPlaces.length,
      ...canvas === undefined ? {} : { canvas },
    }
  }

  /**
   * What a row asks of the user, whatever its newest notice is: the highest level among its unread notices but `quiet`
   * ones, worded by the newest of that level; undefined when there is none.
   */
  private markOf(group: NoticeGroup): CanvasMark | undefined {
    let marking: NoticeRecord | undefined
    for (const record of [group.head, ...group.merged]) {
      if (record.isRead || record.level === 'quiet') continue
      if (marking === undefined || LEVEL_RANK[record.level] > LEVEL_RANK[marking.level]) marking = record
    }
    if (marking === undefined || marking.level === 'quiet') return undefined
    const level: CanvasMarkLevel = marking.level
    return { level, word: marking.post.event ?? this.kinds.get(marking.post.kind)?.kind.defaultEvent() ?? '' }
  }

  private publishRoll(): void {
    const line = this.rollingLine.line.getSnapshot()
    if (line === undefined) {
      this.roll.set(undefined)
      return
    }
    const views = this.views.getSnapshot()
    const viewOfRecord = (key: NoticeKey) => views.find(view => view.key === key || view.merged.some(merged => merged.key === key))
    const rolled = [...new Set(line.keys.map(viewOfRecord).filter(view => view !== undefined))]
    const isSame = (current: NoticeRoll | undefined) => current !== undefined && current.level === line.level
      && current.notices.length === rolled.length && current.notices.every((view, index) => view === rolled[index])
    if (rolled.length === 0) {
      this.roll.set(undefined)
      return
    }
    if (!isSame(this.roll.getSnapshot())) this.roll.set({ notices: rolled, level: line.level })
  }

  /** A resolved request moves out of 「要你处理」 when its 2 seconds are up. */
  private scheduleSettling(now: number): void {
    if (this.settleTimer !== undefined) clearTimeout(this.settleTimer)
    this.settleTimer = undefined
    const settling = [...this.records.values()].filter(record => isSettlingAt(record, now))
    if (settling.length === 0) return
    const nextEnd = Math.min(...settling.map(record => (record.resolvedAt ?? now) + SETTLE_MS))
    this.settleTimer = setTimeout(() => { this.refresh() }, nextEnd - now)
  }
}

/**
 * @param records - every notice held.
 * @returns the Sessions they are about, whose places the canvases keep worked out.
 */
function sessionsNamed(records: Iterable<NoticeRecord>): ReadonlySet<string> {
  const sessions = new Set<string>()
  for (const record of records) {
    const sessionId = record.post.about?.sessionId
    if (sessionId !== undefined) sessions.add(sessionId)
  }
  return sessions
}

/**
 * @param rows - every row.
 * @returns the bell's count: rows asking something of the user, and whether one of them needs the user.
 */
function unreadOf(rows: readonly NoticeRow[]): UnreadCount {
  const asking = rows.flatMap(row => row.mark === undefined ? [] : [row.mark])
  return { count: asking.length, hasAction: asking.some(mark => mark.level === 'action') }
}

/**
 * Per key, the mark of the highest level; at the same level the first given, which is the newest.
 * @param marked - what marks which keys, newest first; a row without a mark marks nothing.
 * @returns the marks.
 */
function highestMarks<K>(
  marked: readonly { readonly keys: readonly K[]; readonly mark: CanvasMark | undefined }[],
): ReadonlyMap<K, CanvasMark> {
  const marks = new Map<K, CanvasMark>()
  for (const { keys, mark } of marked) {
    if (mark === undefined) continue
    for (const key of keys) {
      const kept = marks.get(key)
      if (kept === undefined || LEVEL_RANK[mark.level] > LEVEL_RANK[kept.level]) marks.set(key, mark)
    }
  }
  return marks
}

function sameUnread(left: UnreadCount, right: UnreadCount): boolean {
  return left.count === right.count && left.hasAction === right.hasAction
}

function sameMarks<K>(left: ReadonlyMap<K, CanvasMark>, right: ReadonlyMap<K, CanvasMark>): boolean {
  if (left.size !== right.size) return false
  for (const [key, mark] of left) {
    const other = right.get(key)
    if (other?.level !== mark.level || other.word !== mark.word) return false
  }
  return true
}
