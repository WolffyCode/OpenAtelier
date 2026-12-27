/** `ctx.oaBackend` in the backend: the same calls as in the interface, without the way between, and the hooks. */
import { type Context, Service } from '@deepseek-ai/cordis'
import {
  type Backend, backendRows, type BeforeCreate, type BeforeSend, type CallName, createBackendError, type HostBackend, hostCalls,
  type HostId, type OwnCalls, type PluginId, type Watch, type WatchItem, type WatchName,
} from '@openatelier/backend-contract'
import type { Kernel } from './kernel/contract.ts'
import { forwardRequest, type ForwardParts, forwardWatch, type RowName } from './passthrough/forward.ts'
import type { Windows } from './windows.ts'

/** What the service puts together. */
export interface BackendParts extends ForwardParts {
  readonly hostId: HostId
  readonly kernel: Pick<Kernel, 'connect' | 'observe' | 'restart'>
  readonly windows: Windows
}

type Stream = AsyncGenerator<WatchItem<unknown, unknown>, void, undefined>
type OwnName = keyof OwnCalls

function isRowName(name: CallName): name is RowName {
  return Object.hasOwn(backendRows, name)
}

async function* told<Value>(values: AsyncIterable<Value>): AsyncGenerator<WatchItem<Value, Value>, void, undefined> {
  let isFirst = true
  for await (const value of values) {
    yield { kind: isFirst ? 'snapshot' : 'update', value }
    isFirst = false
  }
}

function unanswered(name: OwnName): Error {
  return /* plain-error: Names a call nobody wrote yet. */ new Error(`The backend has no answer for ${name} yet`)
}

/** The backend of this computer. */
export class OaBackend extends Service implements Backend {
  /**
   * @param ctx - the backend's own context.
   * @param parts - what it puts together.
   */
  constructor(ctx: Context, private readonly parts: BackendParts) {
    super(ctx, 'oaBackend')
  }

  /**
   * @param hostId - which computer.
   * @returns its calls.
   */
  host(hostId: HostId): HostBackend {
    return hostCalls({
      request: (name, args, skippedHooks) => this.request(hostId, name, args, skippedHooks, new AbortController().signal),
      open: (name, args) => this.watchOf(hostId, name, args),
    })
  }

  /**
   * Adds to every conversation before it is created. The plugin's end takes it out again.
   * @param hook - what to add.
   * @returns takes it out before that.
   */
  beforeCreate(hook: BeforeCreate): () => void {
    const leave = this.ctx.effect(() => this.parts.hooks.beforeCreate(this.caller(), hook), 'oaBackend: before create')
    return () => { void leave() }
  }

  /**
   * Adds to every message before it is sent. The plugin's end takes it out again.
   * @param hook - what to add.
   * @returns takes it out before that.
   */
  beforeSend(hook: BeforeSend): () => void {
    const leave = this.ctx.effect(() => this.parts.hooks.beforeSend(this.caller(), hook), 'oaBackend: before send')
    return () => { void leave() }
  }

  /**
   * Carries out a call that answers once.
   * @param hostId - which computer.
   * @param name - the call.
   * @param args - its arguments.
   * @param skippedHooks - plugins to go without.
   * @param signal - gives up waiting for the connection.
   * @returns the answer.
   */
  async request(
    hostId: HostId, name: CallName, args: readonly unknown[], skippedHooks: readonly PluginId[], signal: AbortSignal,
  ): Promise<unknown> {
    this.requireHere(hostId)
    if (isRowName(name)) return forwardRequest(this.parts, name, args, skippedHooks, signal)
    if (name === 'kernel.restart') return this.parts.kernel.restart()
    throw unanswered(name)
  }

  /**
   * Carries out a call that answers with a stream.
   * @param hostId - which computer.
   * @param name - the call.
   * @param args - its arguments.
   * @param signal - ends it.
   * @returns the items.
   */
  open(hostId: HostId, name: WatchName, args: readonly unknown[], signal: AbortSignal): Stream {
    this.requireHere(hostId)
    if (isRowName(name)) return forwardWatch(this.parts, name, args, signal)
    switch (name) {
      case 'kernel.watch':
        return told(this.parts.kernel.observe(signal))
      case 'windows.watch':
        return this.parts.windows.watch(signal)
      default:
        throw unanswered(name)
    }
  }

  private watchOf(hostId: HostId, name: WatchName, args: readonly unknown[]): Watch<unknown, unknown> {
    const leaving = new AbortController()
    const items = this.open(hostId, name, args, leaving.signal)
    return { [Symbol.asyncIterator]: () => items, dispose: () => { leaving.abort() } }
  }

  /** Read from the context the plugin called through, so none can speak for another. */
  private caller(): PluginId {
    return this.ctx.fiber.name as PluginId
  }

  private requireHere(hostId: HostId): void {
    if (hostId === this.parts.hostId) return
    throw createBackendError({ message: `No computer has the id ${hostId}`, code: 'oa/host-unknown' })
  }
}
