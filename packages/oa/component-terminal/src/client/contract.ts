/**
 * What the terminal component offers: the canvas kind it registers, the state one of its tabs keeps, and the service
 * other plugins call as `ctx.terminal`. Types and constants only, so that other packages import them without the
 * plugin.
 * @module @openatelier/component-terminal/client/contract
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { CardId, ComponentId } from '@openatelier/canvas/client/contract'
import type { WebTerminalId } from '@deepseek-ai/dsh-api-terminal-controller/types'

/** The terminal component kind. */
export const TERMINAL_KIND = 'openatelier.terminal'
/** The literal type of {@link TERMINAL_KIND}. */
export type TerminalKind = typeof TERMINAL_KIND

/** Service name of {@link TerminalService}. */
export const TERMINAL_SERVICE = 'terminal'

/** A terminal's identity: the Host's terminal identity, fixed when the terminal is opened. */
export type TerminalId = WebTerminalId

/** The state of one terminal tab, as the canvas keeps it. */
export interface TerminalState {
  /** Which terminal the tab shows. */
  readonly terminalId: TerminalId
  /**
   * Where the Host keeps that terminal: the key `directoryPlace` makes for the directory the terminal was opened in
   * (`directory:~` for the user's home directory).
   */
  readonly place: SessionId
}

/** How to open a terminal. Every field is optional. */
export interface OpenTerminalOptions {
  /**
   * The directory the shell starts in. Without it the shell starts in the user's home directory.
   * @remarks A path that is not absolute is refused.
   */
  readonly cwd?: string
  /**
   * The shell to start: its executable path, or the name of an installed one (`zsh`, `bash`…). Without it the user's
   * login shell starts.
   */
  readonly shell?: string
  /** Run in the shell as soon as it starts, as if the user had typed it and pressed Enter. */
  readonly command?: string
  /** The tab, such as a conversation, whose link rule places the terminal; it takes the place of `cardId`. */
  readonly from?: ComponentId
  /**
   * One line left at the shell's first prompt for the user to submit; never together with `command`. The Host writes it
   * once the shell itself reads the keys. When no prompt shows in time it is not written, and the tab offers to copy it.
   */
  readonly prefill?: string
  /**
   * The card, on the canvas shown, whose new tab shows the terminal. Without it a new card opens beside the focused
   * one.
   */
  readonly cardId?: CardId
}

/** An open terminal that has its tab. */
export interface OpenedTerminal {
  readonly id: TerminalId
  readonly cardId: CardId
  readonly componentId: ComponentId
}

/** Why a terminal could not be opened; nothing was started and no tab was added. */
export type OpenTerminalRefusal =
  /** `cwd` is not an absolute directory. */
  | 'relative-directory'
  /** `shell` names no shell installed on this computer. */
  | 'shell-unavailable'
  /** The canvas did not take the tab: there is no card to show it in, or `cardId` names no open card of the canvas shown. */
  | 'no-card'
  /** `prefill` came with a `command`, or {@link TerminalService.canPrefill} is false for it. */
  | 'invalid-prefill'

/** The outcome of {@link TerminalService.open}. */
export type OpenTerminalResult =
  | ({ readonly status: 'opened' } & OpenedTerminal)
  /** `message` says the reason in the window's language, for the caller to show. */
  | { readonly status: 'rejected'; readonly reason: OpenTerminalRefusal; readonly message: string }

/** How a terminal is. */
export type TerminalStatus =
  /** Started, waiting for the Host to answer. */
  | 'starting'
  /** The shell process is alive. */
  | 'running'
  /** The shell process ended by itself (`exit`). */
  | 'exited'
  /** The shell could not start. */
  | 'failed'
  /** The Host no longer has this terminal: the application was restarted, or its process was reclaimed. */
  | 'unavailable'
  /** Ended through {@link TerminalService.close}, or by closing its tab or card. */
  | 'closed'

/** A terminal as it is now. */
export interface TerminalSnapshot {
  readonly id: TerminalId
  /** Its name, as its tab shows it: the shell's. */
  readonly title: string
  /**
   * The directory the terminal was opened in. It does not follow `cd`: it stays the same for the terminal's whole
   * life. Where the shell has gone since is not told yet; it would be a field of its own.
   */
  readonly cwd: string
  readonly status: TerminalStatus
  /** Whether the shell process is alive: `status` is `running`. */
  readonly isRunning: boolean
  /** The shell's exit code once it ended; null before. */
  readonly exitCode: number | null
  /** Why the terminal cannot be used, in the Host's or the connection's words. */
  readonly error?: string
}

/** What {@link TerminalService.insertPaths} came to. */
export type InsertPathsOutcome =
  /** They stand at the prompt, not submitted. */
  | 'inserted'
  /**
   * Nothing was written: a program runs in the terminal, Enter was pressed and no new prompt has come, the terminal has
   * ended, or its shell tells nothing of its prompts.
   */
  | 'not-at-prompt'
  /** Nothing was written: a path has a character that no prompt can hold, such as a line break. */
  | 'unwritable-path'

/** How {@link TerminalService.close} ended. */
export type CloseTerminalOutcome =
  /** The process is gone, or nothing of it was left to end. */
  | 'ended'
  /** The Host could not end the process. The request stays with the Host's model and is retried. */
  | 'failed'

/**
 * The terminal service: open terminals, read them, follow them and end them. The canvas tab, the grid and every
 * later caller (a conversation's "open a terminal here") go through the same commands.
 */
export interface TerminalService {
  /**
   * Open a terminal and show it in a tab.
   * @param options - where the shell starts, what it runs and where it shows.
   * @returns the terminal and its tab once the tab is placed; the terminal may still be `starting`. A refusal names
   *   its reason and leaves nothing behind.
   */
  open(options?: OpenTerminalOptions): Promise<OpenTerminalResult>
  /**
   * Whether a command can be left at a prompt through {@link OpenTerminalOptions.prefill}.
   * @param command - the text.
   * @returns false for more than one line, and for control and invisible characters.
   */
  canPrefill(command: string): boolean
  /**
   * Write paths in the command line a terminal's shell reads, after what the user typed there, each as one word, and leave
   * them for the user to go on with.
   * @param id - the terminal.
   * @param paths - the paths, in their order.
   * @returns whether they are there, or why not.
   */
  insertPaths(id: TerminalId, paths: readonly string[]): Promise<InsertPathsOutcome>
  /**
   * Read a terminal as it is now.
   * @param id - the terminal.
   * @returns its snapshot; undefined for a terminal this window knows nothing about.
   */
  getSnapshot(id: TerminalId): TerminalSnapshot | undefined
  /**
   * Follow a terminal: its title, directory and whether it runs.
   * @param id - the terminal.
   * @param listener - called after each change of its snapshot, not at once: read it with `getSnapshot`.
   * @returns the release.
   * @remarks To miss no change, follow first and read inside the listener: a change that falls between a read and
   *   the following would not be told.
   */
  subscribe(id: TerminalId, listener: () => void): () => void
  /**
   * The terminals this window knows whose shell is alive: those of every canvas shown since the window opened.
   */
  readonly running: HostObservable<readonly TerminalSnapshot[]>
  /**
   * End a terminal's process and close its tab.
   * @param id - the terminal.
   * @returns once the process is gone, or the Host has said it could not end it.
   */
  close(id: TerminalId): Promise<CloseTerminalOutcome>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The terminal service, provided by `@openatelier/component-terminal`. */
    terminal: TerminalService
  }
}
