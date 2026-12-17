/**
 * Session surfaces: the places that show a Session's Conversation.
 *
 * Every mounted Conversation (the full page and each embedded one) registers its DOM root here. The registry answers
 * four questions that a single full-page selection cannot answer once several Conversations share the window: which
 * Sessions the user is reading (`viewing`), which Sessions have a surface at all (`shown`), which Session a
 * window-level command acts on (`commandTarget`), and which composer an external drop belongs to (`claimsDrop`).
 * The full-page selection (`mainView` retention) keeps only its own meaning: which Session fills the main column.
 */
import { notifySubscribers } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { UI_SESSION_FOCUS_OWNER_ALREADY_EXISTS } from './error-codes.ts'

/** One mounted Conversation. */
export interface SessionSurfaceRegistration {
  readonly sessionId: SessionId
  /** The surface's DOM root: focus, pointer presses and drops inside it belong to this Session. */
  readonly element: Element
  /** `main` is the full-page Conversation; `embedded` is any other host (canvas card, side chat, review page). */
  readonly kind: 'main' | 'embedded'
  /** Host-assigned instance identity; a registered focus owner names the command target by it. */
  readonly instance?: string
  /** Whether any part of the surface is on screen; omitted means on screen while registered. */
  readonly onScreen?: HostObservable<boolean>
  /** Whether the user reads it now (reading state counts it as viewed); omitted means the same as `onScreen`. */
  readonly viewed?: HostObservable<boolean>
}

/** A host that decides which surface instance window-level commands act on. */
export interface SessionFocusOwner {
  /** Instance of the current command target; `undefined` while commands have no target. */
  readonly commandInstance: HostObservable<string | undefined>
}

/** Registry of mounted Conversations (`ctx.uiSession.surfaces`). */
export interface SessionSurfaces {
  /**
   * Register one mounted Conversation.
   * @param registration - Session, DOM root, kind, instance and optional screen and reading sources.
   * @returns idempotent disposer.
   */
  register(registration: SessionSurfaceRegistration): () => void
  /**
   * Hand command-target selection to a host. While registered, `commandTarget` is the Session of the surface whose
   * `instance` equals `commandInstance`, and no DOM focus or recency fallback applies.
   * @param owner - the host's command instance source.
   * @returns idempotent disposer.
   * @throws Error when another focus owner is registered.
   */
  registerFocusOwner(owner: SessionFocusOwner): () => void
  /** Sessions whose surface the user reads now; window visibility and focus stay the reader's business. */
  readonly viewing: HostObservable<ReadonlySet<SessionId>>
  /** Sessions with at least one registered surface, on screen or not. */
  readonly shown: HostObservable<ReadonlySet<SessionId>>
  /**
   * The Session a window-level command acts on. With a focus owner: the surface named by its command instance.
   * Without one: the surface holding keyboard focus; else the surface the user acted in last while it is still on
   * screen; else, when no live surface was acted in, an on-screen full page; else none.
   */
  readonly commandTarget: HostObservable<SessionId | undefined>
  /**
   * The Session whose surface contains a DOM node; nested surfaces resolve to the innermost one.
   * @param target - event target or node.
   * @returns the owning Session, or `undefined` outside every surface.
   */
  surfaceAt(target: EventTarget | null): SessionId | undefined
  /**
   * Whether an external drop at `target` belongs to the composer whose drop receiver is `receiver`. Inside a surface,
   * only a receiver whose innermost surface is the innermost surface under the drop takes it, so a Session shown in
   * two places receives the drop once. Outside every surface, nobody takes it while a focus owner is registered;
   * otherwise only a receiver inside an on-screen full page does.
   * @param target - drop event target.
   * @param receiver - the composer's drop receiver element.
   * @returns whether that receiver takes the drop.
   */
  claimsDrop(target: EventTarget | null, receiver: Element): boolean
}

interface SurfaceEntry {
  readonly registration: SessionSurfaceRegistration
}

/** A published snapshot whose subscribers hear only real changes. */
class Published<T> implements HostObservable<T> {
  private readonly listeners = new Set<() => void>()

  constructor(private snapshot: T, private readonly label: string, private readonly same: (a: T, b: T) => boolean) {}

  getSnapshot = (): T => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** @returns whether the snapshot changed. */
  set(next: T): boolean {
    if (this.same(this.snapshot, next)) return false
    this.snapshot = next
    return true
  }

  notify(): void {
    notifySubscribers(this.listeners, this.label)
  }
}

function sameSessionSet(a: ReadonlySet<SessionId>, b: ReadonlySet<SessionId>): boolean {
  return a.size === b.size && [...a].every(id => b.has(id))
}

const NOTIFY_SCOPE = '[ui-session] surfaces'

/** The registry behind `ctx.uiSession.surfaces`; `install` binds it to the application document. */
export class SessionSurfaceRegistry implements SessionSurfaces {
  private readonly entries = new Set<SurfaceEntry>()
  /** The surface the user last pressed or focused; cleared when that surface goes away. */
  private lastActive: SurfaceEntry | undefined
  private focusOwner: SessionFocusOwner | undefined
  private doc: Document | undefined
  private readonly viewingSource = new Published<ReadonlySet<SessionId>>(new Set(), NOTIFY_SCOPE, sameSessionSet)
  private readonly shownSource = new Published<ReadonlySet<SessionId>>(new Set(), NOTIFY_SCOPE, sameSessionSet)
  private readonly targetSource = new Published<SessionId | undefined>(undefined, NOTIFY_SCOPE, Object.is)

  readonly viewing: HostObservable<ReadonlySet<SessionId>> = this.viewingSource
  readonly shown: HostObservable<ReadonlySet<SessionId>> = this.shownSource
  readonly commandTarget: HostObservable<SessionId | undefined> = this.targetSource

  register(registration: SessionSurfaceRegistration): () => void {
    const entry: SurfaceEntry = { registration }
    this.entries.add(entry)
    const republish = (): void => { this.publish() }
    const unsubscribeScreen = registration.onScreen?.subscribe(republish)
    const unsubscribeViewed = registration.viewed?.subscribe(republish)
    this.publish()
    let registered = true
    return () => {
      if (!registered) return
      registered = false
      unsubscribeScreen?.()
      unsubscribeViewed?.()
      this.entries.delete(entry)
      if (this.lastActive === entry) this.lastActive = undefined
      this.publish()
    }
  }

  registerFocusOwner(owner: SessionFocusOwner): () => void {
    if (this.focusOwner !== undefined) {
      throw new HarnessError('uiSession.surfaces: a focus owner is already registered', UI_SESSION_FOCUS_OWNER_ALREADY_EXISTS)
    }
    this.focusOwner = owner
    const unsubscribe = owner.commandInstance.subscribe(() => { this.publish() })
    this.publish()
    let registered = true
    return () => {
      if (!registered) return
      registered = false
      unsubscribe()
      this.focusOwner = undefined
      this.publish()
    }
  }

  surfaceAt(target: EventTarget | null): SessionId | undefined {
    return this.innermostAt(target)?.registration.sessionId
  }

  claimsDrop(target: EventTarget | null, receiver: Element): boolean {
    const receiverSurface = this.innermostAt(receiver)
    const dropSurface = this.innermostAt(target)
    if (dropSurface !== undefined) return receiverSurface === dropSurface
    if (this.focusOwner !== undefined || receiverSurface === undefined) return false
    return receiverSurface.registration.kind === 'main' && isOnScreen(receiverSurface)
  }

  /**
   * Follow focus and pointer presses so the fallback command target tracks the surface the user acted in.
   * @param doc - the application document.
   * @returns removes the listeners.
   */
  install(doc: Document): () => void {
    this.doc = doc
    const acted = (event: Event): void => {
      const entry = this.innermostAt(event.target)
      if (entry !== undefined) this.lastActive = entry
      this.publish()
    }
    // During focusout the next focus owner is not settled yet; read it once the focus change finished.
    const focusLeft = (): void => { queueMicrotask(() => { this.publish() }) }
    doc.addEventListener('focusin', acted, true)
    doc.addEventListener('pointerdown', acted, true)
    doc.addEventListener('focusout', focusLeft, true)
    this.publish()
    return () => {
      doc.removeEventListener('focusin', acted, true)
      doc.removeEventListener('pointerdown', acted, true)
      doc.removeEventListener('focusout', focusLeft, true)
      this.doc = undefined
    }
  }

  private innermostAt(target: EventTarget | null | undefined): SurfaceEntry | undefined {
    if (!(target instanceof Node)) return undefined
    let found: SurfaceEntry | undefined
    for (const entry of this.entries) {
      if (!entry.registration.element.contains(target)) continue
      const isInsideFound = found === undefined || found.registration.element.contains(entry.registration.element)
      if (isInsideFound) found = entry
    }
    return found
  }

  private resolveTarget(): SessionId | undefined {
    const owner = this.focusOwner
    if (owner !== undefined) {
      const instance = owner.commandInstance.getSnapshot()
      if (instance === undefined) return undefined
      return [...this.entries].find(entry => entry.registration.instance === instance)?.registration.sessionId
    }
    const focused = this.innermostAt(this.doc?.activeElement)
    if (focused !== undefined) return focused.registration.sessionId
    const last = this.lastActive
    if (last !== undefined) return isOnScreen(last) ? last.registration.sessionId : undefined
    const main = [...this.entries].find(entry => entry.registration.kind === 'main' && isOnScreen(entry))
    return main?.registration.sessionId
  }

  private publish(): void {
    const entries = [...this.entries]
    const viewingChanged = this.viewingSource.set(new Set(entries.filter(isViewed).map(entry => entry.registration.sessionId)))
    const shownChanged = this.shownSource.set(new Set(entries.map(entry => entry.registration.sessionId)))
    const targetChanged = this.targetSource.set(this.resolveTarget())
    // Publish every snapshot before notifying, so a listener of one source reads the others' current values.
    if (viewingChanged) this.viewingSource.notify()
    if (shownChanged) this.shownSource.notify()
    if (targetChanged) this.targetSource.notify()
  }
}

function isOnScreen(entry: SurfaceEntry): boolean {
  return entry.registration.onScreen?.getSnapshot() ?? true
}

function isViewed(entry: SurfaceEntry): boolean {
  return entry.registration.viewed?.getSnapshot() ?? isOnScreen(entry)
}
