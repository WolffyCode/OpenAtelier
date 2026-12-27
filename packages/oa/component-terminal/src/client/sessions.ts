/**
 * The terminals this window knows: the model behind `ctx.terminal` and the terminal tabs. A terminal is not state of
 * this package's own. Its process and its screen belong to the DSH terminal controller, which keeps a model of it in
 * the browser (`ctx.webTerminals`) under the terminal's identity; this registry only finds those models by identity,
 * reads snapshots off them and tells when each one changes.
 * @module
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { ClientTerminals, TerminalView, TerminalViewState } from '@deepseek-ai/dsh-api-terminal-controller/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { directoryOfPlace } from '@deepseek-ai/dsh-session/directory-place'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { derived, ValueSource } from '@openatelier/canvas/client/observable'
import type { CanvasId, ComponentId } from '@openatelier/canvas/client/contract'
import type { CloseTerminalOutcome, InsertPathsOutcome, TerminalId, TerminalSnapshot, TerminalStatus } from './contract.ts'
import { shellWord } from './shell-words.ts'

/** What the tabs use of one terminal's model in the browser: its state and the commands a screen sends. */
export type TerminalModel = Pick<TerminalView, 'state' | 'mount' | 'write' | 'resize' | 'connect' | 'refresh' | 'acknowledge'>

/**
 * What the registry needs of the Host's terminal model in the browser (`ctx.webTerminals`): starting a terminal under
 * an identity, finding one, ending one, holding processes and discovering shells.
 */
export interface TerminalModels extends Pick<ClientTerminals, 'close' | 'retainTabs' | 'launchShells' | 'canPrefill' | 'insertAtPrompt'> {
  start(...args: Parameters<ClientTerminals['start']>): TerminalModel
  view(...args: Parameters<ClientTerminals['view']>): TerminalModel
}

/** How a terminal is started: what the Host runs. */
export interface TerminalLaunch {
  /** A path the shell discovery listed; without it the remembered available shell or the default one starts. */
  readonly shellPath?: string
  /** Run in the shell as soon as it starts. */
  readonly command?: string
  /** Left by the Host at the shell's first prompt, not submitted. */
  readonly prefill?: string
}

/** One terminal as this window has it: its identity, where the Host keeps it, and its model there. */
export interface TerminalSession {
  readonly id: TerminalId
  /** The key the Host keeps the terminal under: a `directoryPlace` key. */
  readonly place: SessionId
  readonly view: TerminalModel
  /** One close per process. Its tab can outlive it when the whole card was closed. */
  ending?: Promise<CloseTerminalOutcome>
  /** The canvas its tab is on, once seen there; undefined until the tab is placed or after it is gone. */
  canvasId: CanvasId | undefined
  /** True while a tab is being made for it and has not shown yet; nothing ends it meanwhile. */
  isAwaitingTab: boolean
  /** The tab that shows it, once seen on the canvas shown. */
  componentId: ComponentId | undefined
}

/** The terminal a session is, for {@link ClientTerminals.retainTabs}, which takes no model of its own. */
export interface RetainedTerminal {
  readonly sessionId: SessionId
  readonly tabId: string
  readonly contentId: string
}

/**
 * The status of a terminal, read off its model's state.
 * @param state - the model's state.
 * @returns how the terminal is.
 */
function statusOf(state: TerminalViewState): TerminalStatus {
  const info = state.info
  // Before the Host has said anything about the terminal, a missing one is the one failure that is final.
  if (info === undefined) {
    if (state.issue === 'missingTerminal') return 'unavailable'
    return state.phase === 'failed' ? 'failed' : 'starting'
  }
  if (info.state === 'exited') return 'exited'
  if (info.state === 'failed') return 'failed'
  return state.phase === 'closed' ? 'closed' : 'running'
}

/**
 * The snapshot of a terminal, as `ctx.terminal.getSnapshot` gives it.
 * @param session - the terminal.
 * @returns its snapshot.
 */
function snapshotOf(session: TerminalSession): TerminalSnapshot {
  const state = session.view.state.getSnapshot()
  const status = statusOf(state)
  return {
    id: session.id,
    title: state.info?.title ?? '',
    cwd: state.info?.cwd ?? state.environment?.cwd ?? '',
    status,
    isRunning: status === 'running',
    exitCode: state.info?.exitCode ?? null,
    ...state.error === undefined ? {} : { error: state.error },
  }
}

function sameSnapshot(left: TerminalSnapshot | undefined, right: TerminalSnapshot): boolean {
  if (left === undefined) return false
  return left.title === right.title && left.cwd === right.cwd && left.status === right.status
    && left.exitCode === right.exitCode && left.error === right.error
}

/** The executable's name of a shell path, without its folder and without `.exe`, in lower case. */
function executableName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1).replace(/\.exe$/u, '').toLowerCase()
}

/** Every terminal this window knows, each found by its identity in the Host's terminal model. */
export class TerminalSessions {
  private readonly sessions = new Map<TerminalId, TerminalSession>()
  private readonly snapshots = new Map<TerminalId, TerminalSnapshot>()
  private readonly sources = new Map<TerminalId, HostObservable<TerminalSnapshot | undefined>>()
  /** Counts a change of any terminal's snapshot, and a terminal coming or going. */
  readonly changes = new ValueSource(0)
  /** The terminals whose shell is alive. */
  readonly running: HostObservable<readonly TerminalSnapshot[]> = derived([this.changes],
    () => [...this.snapshots.values()].filter(snapshot => snapshot.isRunning),
    (left, right) => left.length === right.length && left.every((snapshot, index) => snapshot === right[index]))

  constructor(private readonly terminals: TerminalModels) {}

  /**
   * The terminal with that identity, if this window knows it.
   * @param id - the terminal.
   * @returns it, or undefined.
   */
  get(id: TerminalId): TerminalSession | undefined {
    return this.sessions.get(id)
  }

  /** @returns every terminal this window knows. */
  all(): readonly TerminalSession[] {
    return [...this.sessions.values()]
  }

  /**
   * Whether the Host takes a text to leave at a prompt.
   * @param text - the text.
   * @returns whether it does.
   */
  canPrefill(text: string): boolean {
    return this.terminals.canPrefill(text)
  }

  /**
   * Write paths at the prompt of a terminal: `ctx.terminal.insertPaths`.
   * @param id - the terminal.
   * @param paths - the paths.
   * @returns whether they are there, or why not.
   */
  async insertPaths(id: TerminalId, paths: readonly string[]): Promise<InsertPathsOutcome> {
    const session = this.sessions.get(id)
    const directory = session === undefined ? undefined : directoryOfPlace(session.place)
    if (directory === undefined || this.snapshotOf(id)?.isRunning !== true) return 'not-at-prompt'
    if (!paths.every(path => this.terminals.canPrefill(path))) return 'unwritable-path'
    // A space after each, so that what the user types next is a word of its own.
    return this.terminals.insertAtPrompt(directory, id, paths.map(path => `${shellWord(path)} `).join(''))
  }

  /**
   * Start a new terminal and know it. The process starts now, whatever shows the terminal later.
   * @param place - where the Host keeps it: a `directoryPlace` key.
   * @param launch - the shell to start and the command to run first or to leave at the prompt.
   * @returns the terminal.
   */
  start(place: SessionId, launch: TerminalLaunch): TerminalSession {
    const id = brandString<TerminalId>(randomUUID())
    const view = this.terminals.start(place, id, launch)
    const session: TerminalSession = { id, place, view, canvasId: undefined, isAwaitingTab: true, componentId: undefined }
    this.remember(session)
    return session
  }

  /**
   * Know a terminal that already has a tab and was not started here: one read back from the canvas's records, or
   * opened in another window. Nothing is started for it: the Host's terminal is attached to when a view mounts, and
   * when the Host has none the tab says so.
   * @param place - where the Host keeps it.
   * @param id - the terminal.
   * @returns the terminal.
   */
  adopt(place: SessionId, id: TerminalId): TerminalSession {
    const known = this.sessions.get(id)
    if (known !== undefined) return known
    const view = this.terminals.view(place, id, id, id)
    const session: TerminalSession = { id, place, view, canvasId: undefined, isAwaitingTab: false, componentId: undefined }
    this.remember(session)
    return session
  }

  /**
   * End the process once and retire its live snapshot. Only removing the tab releases its model.
   * @param session - the terminal.
   * @param keepTab - keep the closed view for a card that can reopen; otherwise forget it.
   * @returns once the process is gone, or the Host said it could not end it.
   */
  async end(session: TerminalSession, keepTab = false): Promise<CloseTerminalOutcome> {
    session.ending ??= this.terminals.close(session.place, session.id, session.id, session.id)
    const outcome = await session.ending
    if (this.sessions.get(session.id) === session) {
      if (!keepTab) this.sessions.delete(session.id)
      if (this.snapshots.delete(session.id)) this.changes.set(this.changes.getSnapshot() + 1)
    }
    return outcome
  }

  /**
   * A terminal as it is now.
   * @param id - the terminal.
   * @returns its snapshot; undefined for a terminal this window does not know.
   */
  snapshotOf(id: TerminalId): TerminalSnapshot | undefined {
    return this.snapshots.get(id)
  }

  /**
   * Follow a terminal's snapshot.
   * @param id - the terminal.
   * @param listener - called once the snapshot is another one than before, including when the terminal comes to be
   *   known or is forgotten.
   * @returns the release.
   */
  subscribe(id: TerminalId, listener: () => void): () => void {
    let source = this.sources.get(id)
    if (source === undefined) {
      source = derived([this.changes], () => this.snapshots.get(id))
      this.sources.set(id, source)
    }
    return source.subscribe(listener)
  }

  /**
   * The installed shells whose path or name is the one asked for.
   * @param place - where the terminal will be kept: the shells are the Host's own either way.
   * @param wanted - an executable path, or the name of an installed shell.
   * @param signal - the request's cancellation.
   * @returns the shell's path as the discovery lists it, or undefined when no installed shell is meant.
   */
  async shellPathOf(place: SessionId, wanted: string, signal: AbortSignal): Promise<string | undefined> {
    const { shells } = await this.terminals.launchShells(place, signal)
    const byName = shells.find(shell => executableName(shell.path) === executableName(wanted))
    return (shells.find(shell => shell.path === wanted) ?? byName)?.path
  }

  /**
   * Ask the Host's model to hold only the processes that are not being closed: a process nobody
   * holds is reclaimed once it has been idle for long.
   */
  hold(): void {
    this.terminals.retainTabs(this.retained())
  }

  /** Let go of every hold without ending a process: what this plugin does when it is unloaded. */
  release(): void {
    this.terminals.retainTabs([])
  }

  /** @returns every terminal still held, by the key the Host's model holds it under. */
  retained(): RetainedTerminal[] {
    return this.all().filter(session => session.ending === undefined)
      .map(session => ({ sessionId: session.place, tabId: session.id, contentId: session.id }))
  }

  private remember(session: TerminalSession): void {
    this.sessions.set(session.id, session)
    this.snapshots.set(session.id, snapshotOf(session))
    session.view.state.subscribe(() => { this.refresh(session) })
    this.changes.set(this.changes.getSnapshot() + 1)
  }

  private refresh(session: TerminalSession): void {
    if (session.ending !== undefined || this.sessions.get(session.id) !== session) return
    const next = snapshotOf(session)
    if (sameSnapshot(this.snapshots.get(session.id), next)) return
    this.snapshots.set(session.id, next)
    this.changes.set(this.changes.getSnapshot() + 1)
  }
}
