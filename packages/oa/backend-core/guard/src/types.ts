import type { Identity } from './process.ts'

export interface Program {
  program: string
  args: string[]
  env: Record<string, string>
  input: unknown
}

export interface Launch {
  root: string
  version: string
  versions: Record<string, string | number>
  backend: Program
}

export interface Address extends Identity { path: string }
/** `reply` is the backend's own answer to being opened. The guard passes it on unread and never logs it. */
export type Opened =
  | { guard: Address; state: 'started' | 'focused' | 'updated'; reply: unknown }
  | { guard: Address; state: 'cancelled' }

export type Opening = { type: 'opened' } | { type: 'update'; versions: Launch['versions'] }
export type Decision = { stop: string[] } | null

/** Observation time in Unix microseconds, tied to one particular predecessor. */
export type ExitObservation = Identity & { observedAt: number }

export interface Context {
  previousExit: ExitObservation | null
  root: string
  guard: string
  mode: 'fresh' | 'resume'
  args: string[]
  input: unknown
  updateFailed: boolean
  /** Runs after every start by a launching window, and when one finds this version already running. */
  onOpen(handler: () => Promise<unknown>): void
  /** Another version wants to take over. Null declines. */
  onUpdate(handler: (versions: Launch['versions']) => Promise<Decision>): void
}

export interface Worker {
  start(context: Context): Promise<void>
  stop(): Promise<void>
}

export type Command =
  | { type: 'start'; name: string; spec: Program }
  | { type: 'get' | 'stop'; name: string }
  | { type: 'quit' }
  | { type: 'open'; next: Address; version: string; versions: Launch['versions'] }
  | { type: 'commit' }

export type Offer = Opened | { state: 'retry' } | { state: 'transfer'; workers: [string, Address][] }
export type Control = { type: 'claim' | 'handover' | 'settled' | 'stop' } | Opening
export interface Boot extends Omit<Context, 'onOpen' | 'onUpdate'> { path: string; program: string }
