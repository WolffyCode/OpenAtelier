import type { Identity } from './process.ts'

export interface Program {
  /** A verified Node executable in this build’s private copy. */
  node?: string
  program: string
  args: string[]
  env: Record<string, string>
  input: unknown
  /** A forced stop also ends what this program started. Leave it out if programs may leave on purpose, as in a terminal. */
  ownsDescendants?: boolean
}

export interface Launch {
  root: string
  version: string
  installed?: { file: string; content: string } | { directory: string; identity: string }
  /** Consent for this launch only, and only after the old backend itself times out again. */
  allowUnresponsive?: boolean
  backend: Program
}

export interface Address extends Identity { path: string; ownsDescendants?: boolean }
/** `reply` is the backend's own answer to being opened. The guard passes it on unread and never logs it. */
export interface Opened {
  guard: Address
  state: 'started' | 'focused' | 'updated'
  reply: unknown
}

/** Observation time in Unix microseconds, tied to one particular predecessor. */
export type ExitObservation = Identity & { observedAt: number }

export interface Context {
  self: Identity
  requestStop(): void
  previousExit: ExitObservation | null
  root: string
  guard: string
  /**
   * `resume` for ten seconds after the previous backend went away, across a change of version as well. Otherwise `fresh`.
   * Startup can outlast that, so ask again once the program is reachable.
   */
  mode(): 'fresh' | 'resume'
  args: string[]
  input: unknown
  /** Runs after every start by a launching window, and when one finds this version already running. */
  onOpen(handler: () => Promise<unknown>): void
  /** Throw a user-facing message to refuse replacement. */
  onReplace(handler: () => Promise<void>): void
}

export interface Worker {
  start(context: Context): Promise<void>
  stop(): Promise<void>
}

export type Command =
  | { type: 'start'; name: string; spec: Program }
  | { type: 'get' | 'settled' | 'stop'; name: string }
  | { type: 'quit' }
  | { type: 'open'; next: Address; version: string; allowUnresponsive?: boolean }
  | { type: 'commit' }

export interface Transfer { state: 'transfer'; workers: [string, Address][]; backendGoneAt: number | null }
export type Offer = (Opened & { state: 'focused' }) | { state: 'retry' } | Transfer
/** `at` orders the claims of successive guards. */
export type Control = { type: 'claim'; at: number } | { type: 'handover' | 'settled' | 'stop' | 'opened' | 'replace' }
export interface Boot extends Omit<Context, 'self' | 'requestStop' | 'mode' | 'onOpen' | 'onReplace'>, Pick<Program, 'program' | 'ownsDescendants'> {
  path: string
  goneAt: number | null
}
