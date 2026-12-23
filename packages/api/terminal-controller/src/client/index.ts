/** Client terminal model service; views are keyed independently from Host terminal identities. */
import { Service, type Context } from '@deepseek-ai/cordis'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import { TerminalView, type TerminalNamespace, type TerminalRemote } from './model.ts'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { directoryOfPlace, directoryPlace } from '@deepseek-ai/dsh-session/directory-place'
import {
  PREFILL_REFUSED_CHARACTERS, type PromptInsertion, type TerminalShell, type WebTerminalId, type WebTerminalInfo,
} from '../types.ts'
import { preferredShell, rememberShell } from './shell-preference.ts'
import { TerminalCloseRequests, type TerminalCloseRequest } from './close-requests.ts'
import { TerminalWindowHold } from './retention.ts'
import { TerminalBindings } from './bindings.ts'
import { TerminalInventory } from './inventory.ts'
import { TerminalRosters, type TerminalRosterListener } from './roster.ts'

export type { TerminalView, TerminalViewState, TerminalViewIssue, TerminalRenderFrame, TerminalNamespace, TerminalRemote } from './model.ts'
export type { TerminalRosterListener } from './roster.ts'

/** How a terminal started through {@link ClientTerminals.start} is launched. */
export interface TerminalLaunchOptions {
  /** A path returned by shell discovery; absent selects the remembered available shell or the default one. */
  readonly shellPath?: string
  /** Run in the shell as soon as it starts; only a directory place has it, since no Session's Agent is involved. */
  readonly command?: string
  /** One line left at the first prompt for the person to submit; a directory place only, and never with a command. */
  readonly prefill?: string
}

/** What a view is installed with: its identity, whether it may allocate, and how it starts. */
interface ViewStart extends TerminalLaunchOptions {
  readonly id: WebTerminalId
  readonly createWhenMissing: boolean
}

/**
 * The terminal Remote as seen from a directory that owns its terminals: no operation resolves a Session, so each one
 * that would takes the Host's directory form. A create request passes as it is, a `command` or
 * `prefill` included.
 * @param remote - the generated terminal namespace.
 * @param directory - the directory, as the caller names it.
 * @returns the operations of that directory.
 */
function remoteInDirectory(remote: TerminalNamespace, directory: string): TerminalRemote {
  return {
    environment: (_session, signal) => remote.environmentInDirectory(directory, signal),
    shells: (_session, signal) => remote.shellsInDirectory(directory, signal),
    create: (_session, request, signal) => remote.createInDirectory(directory, request, signal),
    attach: (_session, id, signal) => remote.attachInDirectory(directory, id, signal),
    rename: (_session, id, title) => remote.renameInDirectory(directory, id, title),
    close: (_session, id) => remote.closeInDirectory(directory, id),
    list: sessionId => remote.list(sessionId),
    watch: (sessionId, signal) => remote.watch(sessionId, signal),
    retain: (sessionId, id, signal) => remote.retain(sessionId, id, signal),
    handBack: (sessionId, id, confirmed) => remote.handBack(sessionId, id, confirmed),
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** React-free browser terminal views and explicit process cleanup. */
    webTerminals: ClientTerminals
  }
}

/** Host-discovered shell menu with the browser's remembered available choice. */
export interface TerminalLaunchShells {
  readonly shells: readonly TerminalShell[]
  readonly selectedShell: string | undefined
}

/** How {@link ClientTerminals.close} ended: the terminal is gone, or the Host could not end it and the request stays saved. */
export type TerminalCloseOutcome = 'ended' | 'failed'

/** A failed background close that can be retried without restoring its tab. */
export interface TerminalCloseFailure {
  readonly id: WebTerminalId
  readonly title: string
  readonly message: string
}

/** Session and occurrence lookup, independent tab and terminal identities and background cleanup. */
export class ClientTerminals extends Service {
  /** Failed cleanup tasks; successful and in-progress closes have no visible notification. */
  readonly closeFailures: SnapshotStore<readonly TerminalCloseFailure[]> = createSnapshotStore<readonly TerminalCloseFailure[]>([])
  private readonly requests = new TerminalCloseRequests()
  private readonly closing = new Map<WebTerminalId, Promise<void>>()
  /** Each close's cleanup as the Host reports it, for {@link ClientTerminals.close} to wait on; a failed one stays until its retry. */
  private readonly attempts = new Map<WebTerminalId, Promise<void>>()
  private readonly closed = new Set<WebTerminalId>(this.requests.pending().map(request => request.id))
  private disposed = false
  private readonly views = new Map<SessionId, Map<string, TerminalView>>()
  private readonly inventories = new Map<SessionId, TerminalInventory>()
  private readonly bindings = new TerminalBindings()
  private readonly holds = new Map<SessionId, Map<WebTerminalId, TerminalWindowHold>>()
  private readonly releasing = new Set<Promise<void>>()
  private readonly rosters: TerminalRosters
  /** Terminals this window bound to a tab before any view mounted. */
  private readonly adopted = new Set<WebTerminalId>()
  private openTabs: readonly { sessionId: SessionId; tabId: string; contentId: string }[] = []

  /**
   * @param ctx - Client root Context with Gateway and terminal Remote namespace.
   * @param remote - generated terminal namespace.
   */
  constructor(ctx: Context, private readonly remote: TerminalNamespace) {
    super(ctx, 'webTerminals')
    this.rosters = new TerminalRosters(ctx.remote, remote, (sessionId, terminals) => {
      this.inventories.get(sessionId)?.reconcile(terminals)
    }, (error) => { this.ctx.logger.warn('Terminal roster failed', error) })
    const connection = ctx.get('connection') as ConnectionHandle
    let connected = connection.generation.getSnapshot() !== undefined
    ctx.on('connection/reset', () => {
      this.rosters.resume()
      if (!connected) { connected = true; return }
      for (const [sessionId, inventory] of this.inventories) {
        void inventory.reset()?.catch((error: unknown) => {
          if (!this.disposed) {
            this.ctx.logger.warn('Terminal list refresh failed; retry terminal recovery', { sessionId, error })
          }
        })
      }
    })
    ctx.effect(() => async () => {
      this.disposed = true
      const listing = [...this.inventories.values()].map(inventory => inventory.dispose())
      this.inventories.clear()
      const detaching = [...this.views.values()].flatMap(views => [...views.values()].map(view => view.dispose()))
      this.views.clear()
      this.bindings.clear()
      const holds = [...this.holds.values()].flatMap(holds => [...holds.values()].map(hold => hold.dispose()))
      this.holds.clear()
      await Promise.all([...listing, ...detaching, ...holds, this.rosters.dispose(), ...this.releasing, ...this.closing.values()])
    }, 'terminal-controller.client.views')
    for (const request of this.requests.pending()) this.cleanup(request)
  }

  /**
   * Return the stable model for one sidebar occurrence.
   * @param sessionId - owning Session.
   * @param key - sidebar occurrence key.
   * @param contentId - globally unique content identity; layout-local tab ids are not persistence keys.
   * @param terminalId - existing Host identity when restoring a listed terminal; otherwise reuse the saved content identity.
   * @param shellPath - explicit shell for a new terminal; restored terminals retain their own shell.
   * @returns its observable state and terminal commands.
   */
  view(sessionId: SessionId, key: string, contentId: string, terminalId?: WebTerminalId, shellPath?: string): TerminalView {
    const views = this.viewsAt(sessionId)
    const existing = views.get(key)
    if (existing !== undefined) return existing
    const saved = terminalId ?? this.bindings.get(sessionId, contentId)
    const id = saved ?? randomUUID() as WebTerminalId
    this.bindings.set(sessionId, contentId, id)
    return this.install(sessionId, key, { id, createWhenMissing: saved === undefined, ...shellPath === undefined ? {} : { shellPath } })
  }

  /**
   * Start a terminal under an identity the caller chose, and keep its model under that identity. The process starts
   * at once, before any view of it mounts, so a caller that shows the terminal later, or never, still gets a running
   * shell. Asking again for the identity returns the model it already has.
   * @param place - the Session owning the terminal, or the key {@link directoryPlace} makes for a directory.
   * @param id - the terminal's identity, new to this Host lifetime.
   * @param launch - the shell to start and the command to run first or the line to leave at the prompt.
   * @returns its observable state and terminal commands.
   */
  start(place: SessionId, id: WebTerminalId, launch: TerminalLaunchOptions = {}): TerminalView {
    const views = this.viewsAt(place)
    const existing = views.get(id)
    if (existing !== undefined) return existing
    this.bindings.set(place, id, id)
    return this.install(place, id, { id, createWhenMissing: true, ...launch })
  }

  /**
   * Whether the Host takes a text as a {@link TerminalLaunchOptions.prefill}.
   * @param text - the line to leave at the prompt.
   * @returns false for more than one line, and for control and invisible characters.
   */
  canPrefill(text: string): boolean { return !PREFILL_REFUSED_CHARACTERS.test(text) }

  /**
   * Leave text at the prompt of a terminal, for the person to go on with; nothing is submitted.
   * @param directory - the directory the terminal is kept under.
   * @param id - the terminal.
   * @param text - one line {@link canPrefill} takes.
   * @returns `not-at-prompt` when nothing was written, as while a program runs.
   */
  async insertAtPrompt(directory: string, id: WebTerminalId, text: string): Promise<PromptInsertion> {
    // The insert RPC can otherwise pass a Return still travelling on the attachment stream.
    const views = this.views.get(directoryPlace(directory))
    if (views !== undefined) {
      for (const view of views.values()) if (view.id === id && view.hasPendingInput) return 'not-at-prompt'
    }
    const inserted = await this.remote.insertInDirectory(directory, id, text)
    if (!inserted.ok) throw inserted.error
    return inserted.value
  }

  private viewsAt(place: SessionId): Map<string, TerminalView> {
    let views = this.views.get(place)
    if (views === undefined) { views = new Map(); this.views.set(place, views) }
    return views
  }

  private install(place: SessionId, key: string, start: ViewStart): TerminalView {
    const view = new TerminalView(place, this.remoteAt(place), this.ctx.remote, this.inventory(place), start.id, start.createWhenMissing,
      start.shellPath, signal => this.hold(place, start.id).ready(signal), start)
    this.viewsAt(place).set(key, view)
    this.reconcileHolds()
    void view.refresh()
    return view
  }

  /** The Remote operations of the terminals kept under `place`; a directory place takes the ones that need no Session. */
  private remoteAt(place: SessionId): TerminalRemote {
    const directory = directoryOfPlace(place)
    return directory === undefined ? this.remote : remoteInDirectory(this.remote, directory)
  }

  /**
   * Watch one Session's retained terminals; every watcher in this window shares one Host stream.
   * @param sessionId - watched Session.
   * @param listener - receives each whole roster after the shared terminal list adopts it, dropping unlisted terminals.
   * @returns the release.
   */
  watch(sessionId: SessionId, listener: TerminalRosterListener): () => void {
    return this.rosters.watch(sessionId, listener)
  }

  /**
   * Read the Host terminal a tab's content is bound to in this window.
   * @param sessionId - owning Session.
   * @param contentId - the tab's globally unique content identity.
   * @returns the bound terminal, or undefined for an unbound tab.
   */
  boundTerminal(sessionId: SessionId, contentId: string): WebTerminalId | undefined {
    return this.bindings.get(sessionId, contentId)
  }

  /**
   * Bind a just-opened tab to an existing Host terminal so reload and later mounts attach to it.
   * @param sessionId - owning Session.
   * @param contentId - the tab's globally unique content identity.
   * @param id - existing Host terminal identity.
   */
  bind(sessionId: SessionId, contentId: string, id: WebTerminalId): void {
    this.bindings.set(sessionId, contentId, id)
    this.adopted.add(id)
    this.reconcileHolds()
  }

  /**
   * Report whether this window already shows, binds or is closing a terminal.
   * @param sessionId - owning Session.
   * @param id - Host terminal identity.
   * @returns true when opening another tab for it would duplicate or revive it.
   */
  isRepresented(sessionId: SessionId, id: WebTerminalId): boolean {
    if (this.adopted.has(id) || this.closed.has(id) || this.closing.has(id)) return true
    if ([...this.views.get(sessionId)?.values() ?? []].some(view => view.id === id)) return true
    return this.openTabs.some(tab => tab.sessionId === sessionId && this.bindings.get(sessionId, tab.contentId) === id)
  }

  private inventory(sessionId: SessionId): TerminalInventory {
    let inventory = this.inventories.get(sessionId)
    if (inventory === undefined) {
      inventory = new TerminalInventory(() => this.remote.list(sessionId))
      this.inventories.set(sessionId, inventory)
    }
    return inventory
  }

  /**
   * Discover available launch choices on demand without allocating a PTY.
   * @param sessionId - target Session.
   * @param signal - the menu request lifetime.
   * @returns installed shells and the currently usable browser preference.
   */
  async launchShells(sessionId: SessionId, signal: AbortSignal): Promise<TerminalLaunchShells> {
    const result = await this.remoteAt(sessionId).shells(sessionId, signal)
    if (!result.ok) throw new Error(result.error.message)
    const previous = preferredShell()
    return { shells: result.value, selectedShell: result.value.find(shell => shell.path === previous)?.path ?? result.value[0]?.path }
  }

  /**
   * Remember the guide selection before allocating its terminal tab.
   * @param path - shell selected from Host discovery.
   */
  selectShell(path: string): void { rememberShell(path) }

  /**
   * Save a close intent and release the tab immediately; cleanup outlives DOM unmount and reload.
   * @param sessionId - owning Session, or the key {@link directoryPlace} makes for a directory.
   * @param key - sidebar occurrence key, including an inactive restored tab.
   * @param contentId - globally unique content identity whose binding is removed.
   * @param terminalId - restored identity if the tab has no model yet.
   * @returns once the tab is released and the cleanup asked of the Host has been carried out, or was already being
   *   asked for: `ended`, or `failed` with the request left saved for a later retry. It never rejects, so a caller that
   *   does not wait for it is safe.
   */
  close(sessionId: SessionId, key: string, contentId: string, terminalId?: WebTerminalId): Promise<TerminalCloseOutcome> {
    const views = this.views.get(sessionId)
    const view = views?.get(key)
    const id = view?.id ?? terminalId ?? this.bindings.get(sessionId, contentId)
    if (id === undefined) return Promise.resolve('ended')
    const request: TerminalCloseRequest = { sessionId, id, title: view?.state.getSnapshot().title ?? key }
    this.closed.add(id)
    this.requests.save(request)
    this.bindings.delete(sessionId, contentId)
    views?.delete(key)
    if (views?.size === 0) this.views.delete(sessionId)
    this.cleanup(request, view)
    this.reconcileHolds()
    return this.settled(id)
  }

  /**
   * How a close asked of the Host ended.
   * - `ended`: the process is gone, its Session is gone, or this plugin no longer runs its cleanup.
   * - `failed`: the Host could not end it; the request stays saved for a later retry.
   */
  private settled(id: WebTerminalId): Promise<TerminalCloseOutcome> {
    const attempt = this.attempts.get(id)
    if (attempt === undefined) return Promise.resolve('ended')
    return attempt.then(() => 'ended', (error: unknown) => remoteErrorOf(error)?.code === 'session/not-found' ? 'ended' : 'failed')
  }

  /**
   * Reconcile this window's open terminal occurrences, including dormant saved Sessions.
   * @param tabs - terminal-kind membership supplied by the sidebar layout owner.
   */
  retainTabs(tabs: readonly { sessionId: SessionId; tabId: string; contentId: string }[]): void {
    this.openTabs = tabs
    this.reconcileHolds()
  }

  private hold(sessionId: SessionId, id: WebTerminalId): TerminalWindowHold {
    let holds = this.holds.get(sessionId)
    if (holds === undefined) { holds = new Map(); this.holds.set(sessionId, holds) }
    let hold = holds.get(id)
    if (hold === undefined || hold.failed) {
      if (hold !== undefined) this.release(hold)
      hold = new TerminalWindowHold(this.ctx.remote, this.remote, sessionId, id)
      holds.set(id, hold)
    }
    return hold
  }

  private reconcileHolds(): void {
    if (this.disposed) return
    const wanted = new Map<SessionId, Set<WebTerminalId>>()
    for (const tab of this.openTabs) {
      const id = this.bindings.get(tab.sessionId, tab.contentId)
      if (id === undefined || this.closed.has(id)) continue
      let ids = wanted.get(tab.sessionId)
      if (ids === undefined) { ids = new Set(); wanted.set(tab.sessionId, ids) }
      ids.add(id)
      const view = this.views.get(tab.sessionId)?.get(tab.tabId)
      if (view === undefined || view.state.getSnapshot().info !== undefined) {
        if (!this.holds.get(tab.sessionId)?.has(id)) this.hold(tab.sessionId, id)
      }
    }
    for (const [sessionId, holds] of this.holds) {
      for (const [id, hold] of holds) {
        if (!wanted.get(sessionId)?.has(id)) { holds.delete(id); this.release(hold) }
      }
      if (holds.size === 0) this.holds.delete(sessionId)
    }
  }

  private release(hold: TerminalWindowHold): void {
    const releasing = hold.dispose().finally(() => { this.releasing.delete(releasing) })
    this.releasing.add(releasing)
    void releasing.catch((error: unknown) => { this.ctx.logger.warn('Terminal hold release failed', error) })
  }

  /**
   * Read shared Session discovery without a live view or unfinished close.
   * @param sessionId - Session being displayed.
   * @param refresh - explicitly replace settled discovery, including a previous failure.
   * @returns terminals available for opening as recovered tabs.
   */
  async recover(sessionId: SessionId, refresh: boolean = false): Promise<WebTerminalInfo[]> {
    const available = await this.inventory(sessionId).read(refresh)
    const held = new Set([...(this.views.get(sessionId)?.values() ?? [])].map(view => view.id))
    const closing = new Set(this.requests.pending().map(request => request.id))
    return [...available.values()].filter(info => !held.has(info.id) && !closing.has(info.id) && !this.closed.has(info.id))
  }

  /**
   * Retry a saved close request without reopening its tab.
   * @param id - failed terminal identity.
   */
  retryClose(id: WebTerminalId): void {
    const record = this.requests.pending().find(item => item.id === id)
    if (record !== undefined) this.cleanup(record)
  }

  private cleanup(record: TerminalCloseRequest, view?: TerminalView): void {
    const closing = this.closing.get(record.id)
    if (closing !== undefined || this.disposed) return
    this.closeFailures.set(this.closeFailures.getSnapshot().filter(failure => failure.id !== record.id))
    const attempt = (async () => {
      if (view !== undefined) await view.close()
      else {
        const result = await this.remoteAt(record.sessionId).close(record.sessionId, record.id)
        if (!result.ok) throw result.error
      }
      this.inventories.get(record.sessionId)?.remove(record.id)
      this.requests.remove(record.id)
    })()
    this.attempts.set(record.id, attempt)
    const pending = attempt.catch((error: unknown) => {
      if (remoteErrorOf(error)?.code === 'session/not-found') {
        this.requests.remove(record.id)
        return
      }
      if (!this.disposed) this.closeFailures.set([...this.closeFailures.getSnapshot(), {
        id: record.id, title: record.title,
        message: error instanceof Error ? error.message : String(error),
      }])
    }).then(async () => {
      await view?.dispose()
      this.closing.delete(record.id)
    })
    this.closing.set(record.id, pending)
  }
}

/** Required Client transport and terminal namespace. */
export const inject = ['remote', 'remote.terminal', 'connection']

/**
 * Install the Client terminal models.
 * @param ctx - Client root Context.
 */
export function apply(ctx: Context): void {
  new ClientTerminals(ctx, ctx.remote.terminal)
}
