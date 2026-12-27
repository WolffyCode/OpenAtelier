/**
 * The terminal tabs on the canvas: where a new terminal's tab goes, and what keeps the terminals in step with the
 * canvas shown. A tab is a canvas component whose state names a terminal; the canvas keeps that record, in every
 * window and across restarts. This module reads the canvas, sends it commands, and keeps nothing of its own but the
 * tab titles it hands out.
 * @module
 */
import { directoryOfPlace, directoryPlace, HOME_DIRECTORY } from '@deepseek-ai/dsh-session/directory-place'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  CanvasService, CardId, ComponentCreateContext, ComponentId, ComponentSummary, ComponentWriteResult, UnfinishedWork,
} from '@openatelier/canvas/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { derived } from '@openatelier/canvas/client/observable'
import type {
  CloseTerminalOutcome, OpenTerminalOptions, OpenTerminalRefusal, OpenTerminalResult, TerminalId, TerminalSnapshot,
  TerminalState,
} from './contract.ts'
import { TERMINAL_KIND } from './contract.ts'
import { OA_TERMINAL_CANNOT_OPEN } from './error-codes.ts'
import type { TerminalLaunch, TerminalSession, TerminalSessions } from './sessions.ts'
import { terminalStateSchema } from './state.ts'

/**
 * What the terminal tabs need of the canvas: the tabs and cards it shows, and the three commands that add a tab, add a
 * card and close a tab.
 */
export type CanvasOfTabs = Pick<CanvasService, 'components' | 'focused' | 'currentCanvas' | 'open' | 'addComponent' | 'createCard' | 'close'>

/** An absolute directory, on any platform: from the root, from a drive letter, or from a network root. */
const ABSOLUTE_DIRECTORY_PATTERN = /^(?:\/|[a-z]:[/\\]|\\\\)/iu

/** Where a new terminal's tab goes. */
export type TabPlacement =
  /** A new tab of an open card. */
  | { readonly kind: 'card'; readonly cardId: CardId }
  /** A new card beside the focused one. */
  | { readonly kind: 'new-card' }
  | { readonly kind: 'linked'; readonly from: ComponentId }
  /**
   * The canvas makes the tab itself from the state handed back: a grid tab turning into a terminal, or a tab copied.
   * The signal ends the making, whether or not the tab came to be.
   */
  | { readonly kind: 'in-place'; readonly signal: AbortSignal | undefined }

/** How opening a terminal ended. */
export type OpenOutcome =
  | ({ readonly status: 'opened' } & OpenedTab)
  /** The canvas places the tab itself: the state is what it places, and the terminal is the one that state names. */
  | { readonly status: 'handed'; readonly state: TerminalState; readonly session: TerminalSession }
  | { readonly status: 'rejected'; readonly reason: OpenTerminalRefusal }

/** A terminal and the tab the canvas made for it. */
export interface OpenedTab {
  readonly id: TerminalId
  readonly cardId: CardId
  readonly componentId: ComponentId
}

/** Every refusal the package words: the service's, and the one only the canvas can meet while it makes a tab. */
export type TabRefusal = OpenTerminalRefusal | 'another-host'

/** The words of a refusal of what was asked for, in the window's language. */
export type RefusalText = (reason: TabRefusal, asked: Pick<OpenTerminalOptions, 'cwd' | 'shell'>) => string

/** What the terminal tabs say, in the window's language. */
export interface TerminalWords {
  /** The kind's name: a tab's name while its terminal has none of its own. */
  readonly kind: () => string
  readonly refusal: RefusalText
  /** Changes when the window's language does. */
  readonly revision: HostObservable<unknown>
}

/**
 * The terminal tabs: where a new terminal's tab goes, and what keeps the terminals in step with the canvas shown.
 */
export class TerminalTabs {
  private readonly titles = new Map<TerminalId, HostObservable<string>>()
  private readonly unfinished = new Map<TerminalId, HostObservable<UnfinishedWork | undefined>>()

  constructor(
    private readonly sessions: TerminalSessions,
    private readonly canvas: CanvasOfTabs,
    private readonly trash: HostObservable<readonly { readonly id: string }[]>,
    private readonly localHost: HostId,
    private readonly words: TerminalWords,
  ) {}

  /**
   * Open a terminal and show it in a tab: `ctx.terminal.open`.
   * @param options - where the shell starts, what it runs first, and which card shows it.
   * @returns the terminal and its tab once the tab is placed, or the refusal; a refusal leaves nothing behind.
   */
  async open(options: OpenTerminalOptions = {}): Promise<OpenTerminalResult> {
    let placement: TabPlacement = { kind: 'new-card' }
    if (options.cardId !== undefined) placement = { kind: 'card', cardId: options.cardId }
    if (options.from !== undefined) placement = { kind: 'linked', from: options.from }
    const outcome = await this.openTerminal(options, placement)
    if (outcome.status === 'opened') return outcome
    const reason = outcome.status === 'rejected' ? outcome.reason : 'no-card'
    return { status: 'rejected', reason, message: this.words.refusal(reason, options) }
  }

  /**
   * The kind's `start`: the canvas is making a tab and asks for the terminal to fill it. A tab copied starts its
   * terminal in the directory of the one it was copied from.
   * @param context - the tab being made.
   * @returns the state of the new terminal's tab; undefined once the making was given up meanwhile.
   * @throws HarnessError `OA_TERMINAL_CANNOT_OPEN` when no terminal can be opened for that tab.
   */
  async start(context: ComponentCreateContext): Promise<TerminalState | undefined> {
    const isAnotherHost = context.host !== undefined && context.host !== this.localHost
    if (isAnotherHost) throw new HarnessError(this.words.refusal('another-host', {}), OA_TERMINAL_CANNOT_OPEN)
    const directory = this.directoryNear(context.near)
    const asked = directory === undefined ? {} : { cwd: directory }
    const outcome = await this.openTerminal(asked, { kind: 'in-place', signal: context.signal })
    // A tab the canvas makes itself is handed its state; `opened` is for a tab this package added, which never happens here.
    if (outcome.status === 'opened') return undefined
    if (outcome.status === 'handed') return outcome.state
    if (context.signal.aborted) return undefined
    throw new HarnessError(this.words.refusal(outcome.reason, asked), OA_TERMINAL_CANNOT_OPEN)
  }

  /**
   * The terminal a tab shows, known from now on when it was not.
   * @param state - the tab's state as the canvas keeps it.
   * @returns the terminal.
   */
  sessionOf(state: TerminalState): TerminalSession {
    return this.sessions.adopt(state.place, state.terminalId)
  }

  /**
   * Put a new terminal in a tab whose own terminal is gone, the way 「新建终端」 does: the same opening as everywhere
   * else, placed by writing the tab's state. The new terminal starts where the tab's own did, as a copied tab's does.
   * @param previous - the tab's state now.
   * @param write - the tab's own way to replace its state.
   * @returns the new terminal once its state is written; undefined when the tab could not be given one, in which case
   *   the terminal started for it is ended again.
   */
  async replace(previous: TerminalState, write: (next: TerminalState) => Promise<ComponentWriteResult>): Promise<TerminalId | undefined> {
    const directory = this.directoryOfTab(previous.place)
    const outcome = await this.openTerminal({ ...directory === undefined ? {} : { cwd: directory } }, { kind: 'in-place', signal: undefined })
    if (outcome.status !== 'handed') return
    const opened = outcome.session
    opened.isAwaitingTab = false
    if ((await write(outcome.state)).status !== 'written') {
      await this.endTerminal(opened)
      return
    }
    const gone = this.sessions.get(previous.terminalId)
    if (gone !== undefined) await this.endTerminal(gone)
    return opened.id
  }

  /**
   * End a terminal's process and close its tab: `ctx.terminal.close`. The canvas is not asked first, as a caller that
   * ends a terminal has decided to.
   * @param id - the terminal.
   * @returns once the process is gone, or the Host said it could not end it.
   */
  async close(id: TerminalId): Promise<CloseTerminalOutcome> {
    const session = this.sessions.get(id)
    if (session === undefined) return 'ended'
    const componentId = session.componentId
    const outcome = await this.sessions.end(session)
    this.sessions.hold()
    if (componentId !== undefined) await this.canvas.close(componentId)
    return outcome
  }

  /**
   * Keep the terminals in step with the canvas shown until released.
   * @returns the release; it lets go of this window's holds without ending a process.
   */
  watch(): () => void {
    const reconcile = (): void => { this.reconcile() }
    const stopComponents = this.canvas.components.subscribe(reconcile)
    const stopTrash = this.trash.subscribe(reconcile)
    this.reconcile()
    return () => {
      stopComponents()
      stopTrash()
      this.sessions.release()
    }
  }

  /**
   * Bring the terminals in step with the canvas shown. A tab that appeared is known from now on. A terminal whose tab is
   * gone from the canvas it was on is ended: its tab was closed, its card was closed, or its canvas was deleted. A tab
   * in a closed card keeps its record, and its terminal ends with the card.
   */
  reconcile(): void {
    const canvasId = this.canvas.currentCanvas.getSnapshot()
    const shown = this.shownTabs()
    const trashed = new Set(this.trash.getSnapshot().map(canvas => canvas.id))
    for (const session of this.sessions.all()) {
      const tab = shown.get(session.id)
      const isOpen = tab !== undefined && tab.status === 'open'
      if (isOpen) {
        session.canvasId = canvasId
        session.componentId = tab.id
        session.isAwaitingTab = false
        continue
      }
      if (session.isAwaitingTab) continue
      const isOnAnotherCanvas = session.canvasId !== undefined && session.canvasId !== canvasId && !trashed.has(session.canvasId)
      if (isOnAnotherCanvas) continue
      if (tab !== undefined && session.ending !== undefined) continue
      void this.endTerminal(session, tab !== undefined)
    }
    this.sessions.hold()
  }

  /**
   * The tab's name, as the kind says of it.
   * @param id - the terminal.
   * @returns the terminal's title while it has one; the kind's name before the Host has said the title and once the
   *   terminal is gone.
   */
  titleOf(id: TerminalId): HostObservable<string> {
    let title = this.titles.get(id)
    if (title === undefined) {
      title = derived([this.sessions.changes, this.words.revision], () => this.sessions.snapshotOf(id)?.title || this.words.kind())
      this.titles.set(id, title)
    }
    return title
  }

  /**
   * What a terminal has not finished, for the canvas to ask before its tab or card closes.
   * @param id - the terminal.
   * @returns its running process while it has one; undefined otherwise.
   */
  unfinishedOf(id: TerminalId): HostObservable<UnfinishedWork | undefined> {
    let unfinished = this.unfinished.get(id)
    if (unfinished === undefined) {
      unfinished = derived([this.sessions.changes], () => unfinishedWorkOf(this.sessions.snapshotOf(id)))
      this.unfinished.set(id, unfinished)
    }
    return unfinished
  }

  /**
   * Open a terminal and give it a tab. It is the one way a terminal comes to be: the grid, a tab's own 「新建终端」 and
   * `ctx.terminal.open` all come here. The process starts before the tab is placed, so a terminal whose card is out of
   * sight, or never seen, runs all the same.
   * @param options - where the shell starts, what it runs first.
   * @param placement - where the tab goes.
   * @returns the terminal and its tab, the state for the canvas to place, or the refusal. A refused opening starts
   *   nothing; one whose tab the canvas would not take ends the terminal it started.
   */
  private async openTerminal(options: OpenTerminalOptions, placement: TabPlacement): Promise<OpenOutcome> {
    const directory = options.cwd ?? HOME_DIRECTORY
    if (options.cwd !== undefined && !ABSOLUTE_DIRECTORY_PATTERN.test(options.cwd)) {
      return { status: 'rejected', reason: 'relative-directory' }
    }
    const isPrefillRefused = options.prefill !== undefined && (options.command !== undefined || !this.sessions.canPrefill(options.prefill))
    if (isPrefillRefused) return { status: 'rejected', reason: 'invalid-prefill' }
    const place = directoryPlace(directory)
    const shellPath = options.shell === undefined
      ? undefined
      : await this.sessions.shellPathOf(place, options.shell, new AbortController().signal)
    const isShellMissing = options.shell !== undefined && shellPath === undefined
    if (isShellMissing) return { status: 'rejected', reason: 'shell-unavailable' }
    const launch: TerminalLaunch = {
      ...shellPath === undefined ? {} : { shellPath },
      ...options.command === undefined ? {} : { command: options.command },
      ...options.prefill === undefined ? {} : { prefill: options.prefill },
    }
    const session = this.sessions.start(place, launch)
    // A process nobody holds is reclaimed once it has been idle for long: this window holds it from the start.
    this.sessions.hold()
    if (placement.kind === 'in-place') return this.handOver(session, placement.signal)
    const shown = await this.showIn(session, placement)
    if (shown !== undefined) return shown
    await this.endTerminal(session)
    return { status: 'rejected', reason: 'no-card' }
  }

  /**
   * Give the canvas the state of a tab it makes itself.
   * @param session - the terminal the tab will show.
   * @param signal - ends the making of the tab, whether or not the tab came to be.
   * @returns the state to place, or the refusal when the making is over already.
   */
  private handOver(session: TerminalSession, signal: AbortSignal | undefined): OpenOutcome {
    const state: TerminalState = { terminalId: session.id, place: session.place }
    if (signal?.aborted) {
      session.isAwaitingTab = false
      void this.endTerminal(session)
      return { status: 'rejected', reason: 'no-card' }
    }
    // Once the canvas is done making the tab, a terminal that did not get one has no reason to keep its process.
    signal?.addEventListener('abort', () => {
      session.isAwaitingTab = false
      queueMicrotask(() => { this.reconcile() })
    }, { once: true })
    return { status: 'handed', state, session }
  }

  /**
   * Add the tab of a started terminal to the canvas.
   * @param session - the terminal.
   * @param placement - the card that takes the tab, or a new card beside the focused one.
   * @returns the opening; undefined when the canvas did not take the tab.
   */
  private async showIn(
    session: TerminalSession, placement: Exclude<TabPlacement, { readonly kind: 'in-place' }>,
  ): Promise<OpenOutcome | undefined> {
    const first = { kind: TERMINAL_KIND, mode: 'state', state: { terminalId: session.id, place: session.place } } as const
    const focused = this.canvas.focused.getSnapshot()?.cardId
    const near = focused === undefined ? {} : { near: focused }
    const placeTab = () => {
      switch (placement.kind) {
        case 'linked':
          return this.canvas.open({ scene: CHAT_SCENES.terminal, target: first.state }, { from: placement.from, userInitiated: true })
        case 'card':
          return this.canvas.addComponent(placement.cardId, first, { userInitiated: true })
        case 'new-card':
          return this.canvas.createCard({ ...near, userInitiated: true, first })
      }
    }
    const result = await placeTab()
    const isShown = result.status === 'opened' || result.status === 'revealed'
    if (!isShown) return undefined
    session.isAwaitingTab = false
    session.componentId = result.componentId
    // The canvas shows the tab before the write is answered, so the terminal's canvas may be known already, and another
    // canvas may be shown by now.
    session.canvasId ??= this.canvas.currentCanvas.getSnapshot()
    return { status: 'opened', id: session.id, cardId: result.cardId, componentId: result.componentId }
  }

  /**
   * End a terminal and take its process out of this window's holds.
   * @param session - the terminal.
   * @param keepTab - whether its card still owns the tab.
   * @returns the ending; it never rejects, and a process the Host could not end is reported, not hidden.
   */
  private async endTerminal(session: TerminalSession, keepTab = false): Promise<void> {
    const outcome = await this.sessions.end(session, keepTab)
    this.sessions.hold()
    if (outcome === 'failed') {
      console.warn('terminal: the Host could not end a process; its request stays for a retry', session.id)
    }
  }

  /**
   * The directory of the terminal tab a new one is made beside, as a copied tab is.
   * @param near - that tab, when there is one.
   * @returns its directory; undefined without a terminal tab beside, or when that one is in the home directory, which
   *   is where a terminal goes without a directory.
   */
  private directoryNear(near: ComponentId | undefined): string | undefined {
    if (near === undefined) return undefined
    const component = this.canvas.components.getSnapshot().find(candidate => candidate.id === near)
    if (component?.kind !== TERMINAL_KIND) return undefined
    const parsed = terminalStateSchema.safeParse(component.state)
    if (!parsed.success) return undefined
    return this.directoryOfTab(parsed.data.place)
  }

  /**
   * The directory a terminal tab was opened in, for the terminal that takes its place or is made beside it.
   * @param place - the key the Host keeps the tab's terminal under.
   * @returns the directory; undefined for the home directory and for a record that names none, as a terminal goes to
   *   the home directory without one.
   */
  private directoryOfTab(place: SessionId): string | undefined {
    const directory = directoryOfPlace(place)
    const isNone = directory === undefined || directory === '' || directory === HOME_DIRECTORY
    return isNone ? undefined : directory
  }

  /** @returns the terminal tabs on the canvas shown, open or in a closed card, by the terminal each shows. */
  private shownTabs(): Map<TerminalId, ComponentSummary> {
    const shown = new Map<TerminalId, ComponentSummary>()
    for (const component of this.canvas.components.getSnapshot()) {
      if (component.kind !== TERMINAL_KIND) continue
      const parsed = terminalStateSchema.safeParse(component.state)
      if (!parsed.success) continue
      // A saved, closed card does not attach to a terminal on startup.
      if (component.status === 'open') this.sessionOf(parsed.data)
      shown.set(parsed.data.terminalId, component)
    }
    return shown
  }
}

/** The work a running terminal has not finished, for the canvas's question before a close. */
function unfinishedWorkOf(snapshot: TerminalSnapshot | undefined): UnfinishedWork | undefined {
  if (snapshot?.status !== 'running') return undefined
  return { kind: 'running', detail: snapshot.title }
}
