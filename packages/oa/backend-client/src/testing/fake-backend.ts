/**
 * A backend that a test plays: it says what each call answers, sees what was asked, and takes the connection away. Values
 * pass as JSON, as they do between processes.
 */
import { backendRows } from '@openatelier/backend-contract'
import type {
  Backend, BackendCalls, BackendRow, CallName, HostBackend, HostId, KernelStatus, OwnCalls, PluginId, RequestName, WatchName,
} from '@openatelier/backend-contract'
import { createBackendError } from '../backend-error.ts'
import { type FakeWatch, type SnapshotOf, type UpdateOf, WatchChannel } from './fake-watch.ts'

const fakeVersion = '0.0.0-fake'
const ownNames = ['kernel.watch', 'kernel.restart', 'chat.resumeCommand', 'windows.watch', 'oa.list'] as const satisfies
  readonly (keyof OwnCalls)[]
/** Every call that answers with a stream. */
const watchNames: ReadonlySet<string> = new Set([
  'kernel.watch', 'windows.watch',
  ...Object.entries<BackendRow>(backendRows).flatMap(([name, row]) => {
    const isStream = row.kind === 'watch' || (row.kind === 'adapt' && row.isStream === true)
    return isStream ? [name] : []
  }),
])

type AnswerOf<Name extends RequestName> = (
  ...args: Parameters<BackendCalls[Name]>
) => Awaited<ReturnType<BackendCalls[Name]>> | ReturnType<BackendCalls[Name]>

/** What a call was made with. */
export interface FakeRequest<Name extends RequestName> {
  readonly args: Parameters<BackendCalls[Name]>
  /** The plugins the caller chose to go without. */
  readonly skippedHooks: readonly PluginId[]
}

/** The test's side of the fake backend. */
export interface FakeBackend {
  /** What the code under test gets as `ctx.oaBackend`. */
  readonly backend: Backend
  readonly hostId: HostId
  /**
   * Sets what a call answers from now on. A call without an answer rejects and names itself.
   * @param name - the call.
   * @param answer - gets the arguments. It may return a promise that the test settles later, or throw.
   */
  answer<Name extends RequestName>(name: Name, answer: AnswerOf<Name>): void
  /**
   * @param name - a call.
   * @returns every one made so far, oldest first.
   */
  requests<Name extends RequestName>(name: Name): readonly FakeRequest<Name>[]
  /**
   * Sets the state that a subscription yields as it opens, and again after `restorePaseo`. Without it nothing comes until
   * the test sends something.
   * @param name - the subscription.
   * @param snapshot - gets the arguments.
   */
  answerWatch<Name extends WatchName>(name: Name, snapshot: (...args: Parameters<BackendCalls[Name]>) => SnapshotOf<Name>): void
  /**
   * @param name - a subscription.
   * @returns every one opened so far, oldest first, closed ones too.
   */
  watches<Name extends WatchName>(name: Name): readonly FakeWatch<Name>[]
  /**
   * The paseo service is cut off from the backend. Waiting calls reject with `outcome: 'unknown'`; new ones reject without
   * it, as they were never sent. Subscriptions stay open and silent.
   */
  losePaseo(): void
  /** It is back: calls go through, and every open subscription yields its state again. */
  restorePaseo(): void
  /** The window is cut off from the backend. Waiting calls reject with `outcome: 'unknown'` and every subscription fails. */
  loseBackend(): void
  /**
   * The paseo service is gone for good. Calls and subscriptions fail with `oa/kernel-offline`.
   * @param status - why.
   */
  goOffline(status: Extract<KernelStatus, { state: 'offline' }>): void
}

interface OpenWatch {
  readonly name: WatchName
  readonly args: readonly unknown[]
  readonly channel: WatchChannel<unknown, unknown>
}

interface WaitingRequest {
  /** Whether the paseo service has to answer it, rather than the backend. */
  readonly needsPaseo: boolean
  reject(error: Error): void
}

/** @returns the value as the other process gets it: without functions, and undefined where there was nothing. */
function overWire(value: unknown): unknown {
  // A signal would become an empty object.
  const text = JSON.stringify({ value }, (_key, field: unknown) => field instanceof AbortSignal ? undefined : field)
  return (JSON.parse(text) as { value?: unknown }).value
}

/** @returns the error with the fields that JSON can hold. */
function errorOverWire(error: unknown): Error {
  const source = error instanceof Error ? error : createBackendError({ message: String(error) })
  const fields = overWire(Object.fromEntries(Object.entries(source))) as object
  return createBackendError({ ...fields, message: source.message })
}

/** @returns the error of a request that was sent and never answered. */
function lostUnderway(): Error {
  return createBackendError({ message: 'Connection lost', code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown' })
}

/** @returns whether the call is Paseo's rather than the backend's own. */
function needsPaseo(name: CallName): boolean {
  return name in backendRows
}

class Fake implements FakeBackend {
  readonly hostId: HostId
  readonly backend: Backend
  private readonly answers = new Map<string, (...args: unknown[]) => unknown>()
  private readonly snapshots = new Map<string, (...args: unknown[]) => unknown>()
  private readonly made: { name: string; args: readonly unknown[]; skippedHooks: readonly PluginId[] }[] = []
  private readonly opened: OpenWatch[] = []
  private readonly waiting = new Set<WaitingRequest>()
  private status: KernelStatus = { state: 'online', version: fakeVersion }

  constructor(hostId: HostId) {
    this.hostId = hostId
    this.snapshots.set('kernel.watch', () => this.status)
    this.snapshots.set('windows.watch', () => null)
    this.backend = { host: wanted => this.calls(wanted, []) }
  }

  answer<Name extends RequestName>(name: Name, answer: AnswerOf<Name>): void {
    this.answers.set(name, answer as (...args: unknown[]) => unknown)
  }

  requests<Name extends RequestName>(name: Name): readonly FakeRequest<Name>[] {
    return this.made.filter(request => request.name === name).map(({ args, skippedHooks }) => ({
      args: args as Parameters<BackendCalls[Name]>, skippedHooks,
    }))
  }

  answerWatch<Name extends WatchName>(name: Name, snapshot: (...args: Parameters<BackendCalls[Name]>) => SnapshotOf<Name>): void {
    this.snapshots.set(name, snapshot as (...args: unknown[]) => unknown)
  }

  watches<Name extends WatchName>(name: Name): readonly FakeWatch<Name>[] {
    return this.opened.filter(watch => watch.name === name).map(({ args, channel }) => ({
      args: args as Parameters<BackendCalls[Name]>,
      get isOpen() {
        return channel.isOpen
      },
      snapshot: (value: SnapshotOf<Name>) => { channel.push({ kind: 'snapshot', value: overWire(value) }) },
      update: (value: UpdateOf<Name>) => { channel.push({ kind: 'update', value: overWire(value) }) },
      fail: (error: Error) => { channel.fail(errorOverWire(error)) },
    }))
  }

  losePaseo(): void {
    this.setStatus({ state: 'reconnecting', version: fakeVersion })
    this.rejectWaiting(true)
  }

  restorePaseo(): void {
    this.setStatus({ state: 'online', version: fakeVersion })
    for (const watch of this.opened) {
      if (watch.channel.isOpen && needsPaseo(watch.name)) this.sendSnapshot(watch)
    }
  }

  loseBackend(): void {
    this.rejectWaiting(false)
    for (const { channel } of this.opened) channel.fail(lostUnderway())
  }

  goOffline(status: Extract<KernelStatus, { state: 'offline' }>): void {
    this.setStatus(status)
    this.rejectWaiting(true)
    for (const { name, channel } of this.opened) {
      if (needsPaseo(name)) channel.fail(this.offlineError())
    }
  }

  private setStatus(status: KernelStatus): void {
    this.status = status
    for (const { name, channel } of this.opened) {
      if (name === 'kernel.watch') channel.push({ kind: 'update', value: status })
    }
  }

  private offlineError(): Error {
    return createBackendError({ message: 'The paseo service is not connected', code: 'oa/kernel-offline' })
  }

  private rejectWaiting(onlyPaseo: boolean): void {
    for (const request of this.waiting) {
      if (request.needsPaseo || !onlyPaseo) request.reject(lostUnderway())
    }
  }

  private calls(hostId: HostId, skippedHooks: readonly PluginId[]): HostBackend {
    const groups: Record<string, Record<string, unknown>> = {}
    const add = (name: string, call: (...args: unknown[]) => unknown) => {
      const [group = '', short = ''] = name.split('.')
      const calls = groups[group] ??= {}
      calls[short] = call
    }
    const names = [...Object.keys(backendRows), ...ownNames] as CallName[]
    for (const name of names) {
      if (watchNames.has(name)) add(name, (...args) => this.open(hostId, name as WatchName, args))
      else add(name, (...args) => this.request(hostId, name, args, skippedHooks))
    }
    const withoutHooks = (plugins: readonly PluginId[]) => this.calls(hostId, plugins)
    return { ...groups, withoutHooks } as Partial<HostBackend> as HostBackend
  }

  /** @returns why no call can be made now. */
  private refusal(hostId: HostId, name: CallName): Error | undefined {
    if (hostId !== this.hostId) {
      return createBackendError({ message: `No computer has the id ${hostId}`, code: 'oa/host-unknown' })
    }
    if (!needsPaseo(name)) return undefined
    if (this.status.state === 'offline') return this.offlineError()
    if (this.status.state === 'reconnecting') {
      return createBackendError({ message: 'Transport not connected', code: 'DAEMON_CONNECTION_LOST' })
    }
    return undefined
  }

  private async request(
    hostId: HostId, name: CallName, args: readonly unknown[], skippedHooks: readonly PluginId[],
  ): Promise<unknown> {
    const refusal = this.refusal(hostId, name)
    if (refusal) throw refusal
    const received = args.map(overWire)
    this.made.push({ name, args: received, skippedHooks })
    const answer = this.answers.get(name)
    if (!answer) throw /* plain-error: Names what the test left out. */ new Error(`The fake backend has no answer for ${name}`)
    const lost = Promise.withResolvers<never>()
    const waiting: WaitingRequest = { needsPaseo: needsPaseo(name), reject: lost.reject }
    this.waiting.add(waiting)
    try {
      return overWire(await Promise.race([answer(...received), lost.promise]))
    } catch (error) {
      throw errorOverWire(error)
    } finally {
      this.waiting.delete(waiting)
    }
  }

  private open(hostId: HostId, name: WatchName, args: readonly unknown[]): WatchChannel<unknown, unknown> {
    const channel = new WatchChannel<unknown, unknown>()
    const refusal = this.refusal(hostId, name)
    const watch = { name, args: args.map(overWire), channel }
    // The official client keeps a subscription asked for while it reconnects and starts it afterwards.
    if (refusal && this.status.state !== 'reconnecting') {
      channel.fail(refusal)
      return channel
    }
    this.opened.push(watch)
    if (!refusal) this.sendSnapshot(watch)
    return channel
  }

  private sendSnapshot({ name, args, channel }: OpenWatch): void {
    const snapshot = this.snapshots.get(name)
    if (snapshot) channel.push({ kind: 'snapshot', value: overWire(snapshot(...args)) })
  }
}

/**
 * Starts a fake backend.
 * @param hostId - the one computer it knows.
 * @returns a backend that is online and has no answers yet.
 */
export function createFakeBackend(hostId = 'fake-host' as HostId): FakeBackend {
  return new Fake(hostId)
}
