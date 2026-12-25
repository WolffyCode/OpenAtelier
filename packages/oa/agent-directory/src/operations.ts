/** Durable idempotency keys. Write admission and transport completion have separate lifetimes. */
import { createHash, randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ActivitySource, Delivery, NativeSession, ProviderKey, AgentProvider, Reservation, SessionResources } from '@openatelier/agent-contracts/host'
import type { CreateInput, ImportInput, MessageId, OperationId, SendInput, SendReceipt, SessionRef } from '@openatelier/agent-contracts/public'
import { bind } from './bindings.ts'
import { nativeKey, type Binding, type IndexStore, type Snapshot } from './index-store.ts'
import { failure, providerFailure, uncertain, type Report } from './failures.ts'
import { waitFor } from './subscriptions.ts'

function digest(parts: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

/** @param input A message as the user sent it.
 * @returns What another try has to have in common with it.
 */
function digestOf({ prompt, whenBusy, from, to }: SendInput): string {
  return digest([prompt, whenBusy, from, ...to === undefined ? [] : [to]])
}

class Pending<T> {
  private readonly inFlight = new Map<string, { digest: string; result: Promise<T> }>()

  async once(key: string, hash: string, run: () => Promise<T>): Promise<T> {
    const pending = this.inFlight.get(key)
    if (pending) {
      if (pending.digest !== hash) throw failure('conflict')
      return pending.result
    }
    const result = run()
    this.inFlight.set(key, { digest: hash, result })
    try { return await result } finally { this.inFlight.delete(key) }
  }
}

/** Where a Session takes messages now. */
export interface SendTarget {
  readonly binding: Binding
  /** The provider that takes the message, another one than the binding's when the Session moves. */
  readonly provider: AgentProvider
  readonly signal: AbortSignal
  /** @returns The receipt, with the Session as it is afterwards when it was to move. */
  deliver(input: Delivery, id: MessageId): Promise<{ readonly receipt: SendReceipt; readonly session?: NativeSession }>
}

/** A message that waited, and what has it sent now. */
interface Waited {
  readonly messageId: MessageId
  readonly digest: string
  readonly reason: 'user' | 'turn-end'
}

function waitingIn(state: Snapshot, id: OaSessionId): Snapshot['queues'][number] | undefined {
  return state.queues.find(queue => queue.id === id)
}

/** Whether a message that waited is still to be sent: at the end of a turn only the first one of a queue that goes on. */
function isDue(state: Snapshot, id: OaSessionId, { messageId, reason }: Waited): boolean {
  const queue = waitingIn(state, id)
  if (reason === 'turn-end') return queue?.paused === false && queue.items[0]?.messageId === messageId
  return queue?.items.some(item => item.messageId === messageId) === true
}

/** Nothing that waits is sent until the user sends something.
 * @param state Snapshot being edited.
 * @param id Session the messages wait for.
 * @param problem Why the first of them could not be sent.
 */
export function hold(state: Snapshot, id: OaSessionId, problem?: Snapshot['queues'][number]['problem']): void {
  const queue = waitingIn(state, id)
  if (!queue) return
  queue.paused = true
  queue.revision++
  if (problem === undefined) delete queue.problem
  else queue.problem = problem
}

function release(state: Snapshot, id: OaSessionId): void {
  const queue = waitingIn(state, id)
  if (!queue) return
  queue.paused = false
  queue.revision++
  delete queue.problem
}

/** What a new Session starts with, once everything about it was checked. */
interface Selection {
  readonly provider: AgentProvider
  readonly signal: AbortSignal
  readonly cwd: string
  readonly directories: readonly string[]
  readonly resources: SessionResources
}

/** A new Session, or one made elsewhere that is taken over. */
type Start = CreateInput | ImportInput

/** The Host may assign an id before a delegated task is sent. */
export type Outgoing = SendInput & { readonly reservedId?: MessageId }

/** A write persists its reservation before dispatch and never uses a reader's signal. */
export class Operations implements ActivitySource {
  private readonly writes = new Set<Promise<unknown>>()
  private readonly creates = new Pending<SessionRef>()
  private readonly sends = new Pending<SendReceipt>()
  private readonly sendTails = new Map<OaSessionId, Promise<undefined>>()
  /** Queues the user stopped while the index does not say so. They hold all the same. */
  private readonly unstoredHolds = new Set<OaSessionId>()
  /** How often the user stopped each Session, by which a send knows of a stop while it waited for its answer. */
  private readonly stops = new Map<OaSessionId, number>()
  private frozen = false

  constructor(private readonly store: IndexStore, private readonly publish: () => void,
    private readonly report: Report, private readonly reconcile: (row: Snapshot['creates'][number]) => Promise<void>,
    private readonly registered: (key: AgentProvider['key']) => import('./bindings.ts').Registration | undefined,
    private readonly forgetEarlier: (key: AgentProvider['key']) => Promise<void>) {}

  inspect(): Promise<'active' | 'idle'> { return Promise.resolve(this.writes.size ? 'active' : 'idle') }

  async freeze(signal: AbortSignal): Promise<void> {
    this.frozen = true
    await waitFor(Promise.allSettled(this.writes), signal)
  }

  thaw(): void { this.frozen = false }

  stop() {
    this.frozen = true
    if (this.writes.size) return Promise.resolve({ kind: 'pending', reason: 'unconfirmed' } as const)
    return Promise.resolve({ kind: 'stopped' } as const)
  }

  /** After owner shutdown, confirm only once the last admitted write has finished. */
  whenDrained(confirm: () => void): void {
    void Promise.allSettled(this.writes).then(confirm)
  }

  async admit<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    if (signal.aborted) throw failure('cancelled')
    if (this.frozen) throw failure('busy')
    const task = Promise.resolve().then(run)
    this.writes.add(task)
    const done = (): void => { this.writes.delete(task) }
    void task.then(done, done)
    return waitFor(task, signal)
  }

  private async persist<T>(provider: ProviderKey, operation: string, edit: (state: Snapshot) => T): Promise<T> {
    try { return await this.store.update(edit) }
    catch (error) {
      if (remoteErrorOf(error)?.code === 'oa/storage') this.report({ provider, operation, category: 'storage' })
      throw error
    }
  }

  async create(
    input: Start, select: () => Promise<Selection>,
  ): Promise<SessionRef> {
    const { operationId, agentId } = input
    const { operationId: _operationId, hostId: _hostId, ...choices } = input
    const hash = digest([choices])
    return this.creates.once(operationId, hash, async () => {
      const prior = this.store.state.creates.find(entry => entry.operationId === operationId)
      if (prior) {
        if (prior.digest !== hash) throw failure('conflict')
        if (prior.failure) throw failure(prior.failure)
        if (prior.phase === 'reserved' || prior.phase === 'unknown') {
          await this.reconcile(prior)
        }
        return this.complete(input)
      }
      const { provider, signal, cwd, directories, resources } = await select()
      const parent = 'parent' in input ? input.parent : undefined
      const continued = 'origin' in input ? input.origin : undefined
      const origin = continued && { id: continued.ref.id, ...continued.until === undefined ? {} : { until: continued.until } }
      const proposedId = brandString<OaSessionId>(randomUUID())
      const reservation: Reservation = { input: { ...input, cwd, ...directories.length > 0 ? { directories } : {} }, proposedId, resources }
      await this.persist(provider.key, 'create', (state) => {
        state.creates.push({
          operationId, digest: hash, agentId, cwd, proposedId, phase: 'reserved',
          provider: provider.key, instance: provider.instance, ...provider.configure ? { configure: true } : {},
          parent, ...origin ? { origin } : {},
        })
      })
      this.publish()
      let created: Awaited<ReturnType<AgentProvider['create']>>
      try {
        signal.throwIfAborted()
        created = await provider.create(reservation, signal)
        signal.throwIfAborted()
      } catch (error) {
        const problem = providerFailure(error, provider.key, 'create', this.report, signal)
        const code = problem.details.code
        const recovered = await this.persist(provider.key, 'create', (state) => {
          const index = state.creates.findIndex(row => row.operationId === operationId)
          const entry = state.creates[index]
          if (!entry) throw failure('storage')
          if (entry.phase === 'bound') return entry.proposedId
          if (code === 'busy') state.creates.splice(index, 1)
          else if (uncertain(code)) entry.phase = 'unknown'
          else {
            entry.phase = 'failed'
            entry.failure = code
          }
          return undefined
        })
        this.publish()
        if (recovered) return this.complete(input)
        await this.forgetEarlier(provider.key)
        if (uncertain(code) && code !== 'unknown-result') throw failure('unknown-result', error)
        throw problem
      }
      await this.persist(provider.key, 'create', (state) => {
        if (signal.aborted) throw failure('unknown-result')
        return bind(state, provider, created, reservation)
      })
      this.publish()
      return this.complete(input)
    })
  }

  /** Only the persisted binding can authorize a retry. Provider creation is never replayed here. */
  private async complete(input: Start): Promise<SessionRef> {
    const record = this.store.state.creates.find(row => row.operationId === input.operationId)
    if (!record || (record.phase !== 'bound' && record.phase !== 'ready')) throw failure('unknown-result')
    const ref = { hostId: input.hostId, id: record.proposedId }
    if (record.phase === 'ready' || !record.configure) return ref
    const registration = this.registered(record.provider)
    const binding = this.store.state.bindings.find(row => row.id === ref.id && !row.removed)
    if (!binding || !registration?.provider.configure || registration.provider.instance !== record.instance
      || !registration.provider.agentIds.includes(record.agentId)) throw failure('offline', undefined, 'configure')
    const { provider, lifetime } = registration
    try {
      const { supplierId, modelId, modeId }: Partial<CreateInput> = input
      const actual = await registration.provider.configure(binding.native, { ...input, cwd: binding.cwd }, lifetime.signal)
      const matches = nativeKey(actual.native) === nativeKey(binding.native)
        && (supplierId === undefined || supplierId === actual.supplierId)
        && (modelId === undefined || modelId === actual.modelId)
        && (modeId === undefined || modeId === actual.modeId)
      if (!matches) throw failure('conflict')
      await this.store.update((state) => {
        if (lifetime.signal.aborted) throw failure('offline')
        bind(state, provider, actual)
        const current = state.creates.find(row => row.operationId === input.operationId)
        const result = state.bindings.find(row => row.id === ref.id)
        if (current?.phase !== 'bound' || result?.supplierId !== actual.supplierId || result?.modelId !== actual.modelId || result?.modeId !== actual.modeId) {
          throw failure('conflict')
        }
        current.phase = 'ready'
      })
    } catch (error) {
      const problem = providerFailure(error, record.provider, 'configure', this.report, lifetime.signal)
      throw failure(problem.details.code, error, 'configure')
    }
    this.publish()
    return ref
  }

  private async serialize<T>(id: OaSessionId, deliver: () => Promise<T>): Promise<T> {
    const previous = this.sendTails.get(id)
    const gate = Promise.withResolvers<undefined>()
    this.sendTails.set(id, gate.promise)
    try {
      await previous
      return await deliver()
    } finally {
      gate.resolve(undefined)
      if (this.sendTails.get(id) === gate.promise) this.sendTails.delete(id)
    }
  }

  /** Have a message wait for the turn to end. It is accepted once it is stored.
   * @param ref Session it is for.
   * @param input The message as the user sent it, which another try repeats.
   * @param paused Hold a notification for a removed connection until the user can resume sending.
   * @returns The receipt, the same for another try.
   */
  async enqueue(ref: SessionRef, input: Outgoing, paused = false): Promise<SendReceipt> {
    const { id } = ref
    const { operationId } = input
    const hash = digestOf(input)
    return this.serialize(id, async () => {
      const waiting = waitingIn(this.store.state, id)?.items ?? []
      const sent = this.sent(id, operationId)
      const previous = sent ?? waiting.find(item => item.operationId === operationId)
      if (previous) {
        if (previous.digest !== hash) throw failure('conflict')
        return { operationId, messageId: previous.messageId, status: sent?.status === 'unknown' ? 'unknown' : 'accepted' }
      }
      const messageId = input.reservedId ?? brandString<MessageId>(randomUUID())
      await this.store.update(async (state) => {
        const blocks = await this.store.stage(input.prompt)
        let queue = waitingIn(state, id)
        if (!queue) {
          queue = { id, revision: 0, paused: false, items: [] }
          state.queues.push(queue)
        }
        if (paused) queue.paused = true
        queue.items.push({ from: input.from, to: input.to, operationId, messageId, digest: hash, queuedAt: Date.now(), blocks })
        queue.revision++
      })
      return { operationId, messageId, status: 'accepted' }
    })
  }

  /** Send a message now.
   * @param ref Session it is for.
   * @param input The message.
   * @param select Finds where the Session takes messages.
   * @param waited The message waited in the queue, which it leaves once it was accepted.
   * @returns The receipt.
   */
  async send(ref: SessionRef, input: Outgoing, select: () => SendTarget, waited?: Waited): Promise<SendReceipt> {
    const { id } = ref
    const { operationId, prompt, whenBusy } = input
    const hash = waited?.digest ?? digestOf(input)
    return this.sends.once(JSON.stringify([id, operationId]), hash, () => this.serialize(id, async () => {
      const wasHeld = this.isHeld(id)
      const stops = this.stops.get(id)
      const previous = this.store.state.sends.find(row => row.id === id && row.operationId === operationId)
      if (previous) {
        if (previous.digest !== hash) throw failure('conflict')
        if (previous.status === 'failed') throw failure(previous.failure)
        if (previous.status === 'accepted') return { operationId, messageId: previous.messageId, status: previous.status }
        // Only the user decides what becomes of a message that waited and may have arrived.
        if (waited) return { operationId, messageId: previous.messageId, status: 'unknown' }
      } else if (this.store.state.sends.some(row => row.id === id && row.status === 'unknown')) {
        throw failure('busy')
      }
      const target = select()
      const { provider, signal, binding } = target
      const messageId = previous?.messageId ?? waited?.messageId ?? input.reservedId ?? brandString<MessageId>(randomUUID())
      if (!previous) {
        await this.persist(binding.native.provider, 'send', (state) => {
          // The user may have taken it back, moved it or stopped the queue in a write that was still going on.
          const isStopped = waited?.reason === 'turn-end' && this.isHeld(id)
          if (waited && (isStopped || !isDue(state, id, waited))) throw failure('stale')
          state.sends.push({ from: input.from, id, operationId, digest: hash, messageId, status: 'unknown' })
        })
      }
      let receipt: SendReceipt
      try {
        signal.throwIfAborted()
        // The queue is the directory's own, so an agent only ever hears of a message it is to take now.
        const now = { operationId, prompt, ...whenBusy === undefined || whenBusy === 'queue' ? {} : { whenBusy } }
        const delivered = await target.deliver(now, messageId)
        receipt = delivered.receipt
        const { session } = delivered
        // The provider's own word of it may come later, and the next message has to find it.
        if (session !== undefined) await this.store.update(state => bind(state, provider, session))
        signal.throwIfAborted()
      } catch (error) {
        const problem = providerFailure(error, binding.native.provider, 'send', this.report, signal)
        const code = problem.details.code
        // A preflight refusal says nothing about delivery on an earlier attempt.
        if (previous && !uncertain(code) && code !== 'busy') {
          const current = this.store.state.sends.find(row => row.messageId === messageId)
          if (current?.status !== 'accepted') throw problem
        }
        if (!previous && !uncertain(code)) {
          const accepted = await this.persist(binding.native.provider, 'send', (state) => {
            const index = state.sends.findIndex(entry => entry.messageId === messageId)
            const row = state.sends[index]
            if (!row) throw failure('storage')
            if (row.status === 'accepted') return true
            // One that waited stays where it is, to be sent again under its own id.
            if (code === 'busy' || waited) state.sends.splice(index, 1)
            else state.sends[index] = { ...row, status: 'failed', failure: code }
            if (code !== 'busy' && waited?.reason === 'turn-end') hold(state, id, code)
            return false
          })
          if (!accepted) throw problem
        }
        receipt = { operationId, messageId, status: 'unknown' }
      }
      if (receipt.operationId !== operationId || receipt.messageId !== messageId) throw failure('conflict')
      try {
        const status = await this.confirm(id, messageId, receipt.status)
        // Whatever the user sends themselves lets the rest go on, unless they stopped it again since.
        if (wasHeld && status === 'accepted' && this.stops.get(id) === stops) {
          this.unstoredHolds.delete(id)
          await this.store.update((state) => { release(state, id) })
        }
        return { operationId, messageId, status, ...receipt.withoutOrigin ? { withoutOrigin: true } : {} }
      } catch (error) {
        throw providerFailure(error, binding.native.provider, 'send', this.report, signal)
      }
    }))
  }

  /** Whether what waits for a Session stays until the user sends something. */
  isHeld(id: OaSessionId): boolean {
    return this.unstoredHolds.has(id) || waitingIn(this.store.state, id)?.paused === true
  }

  /** Hold what waits for a Session from now on, also when the index cannot be written.
   * @param id Session the user stopped.
   * @returns Whether the index says so too. Until it does, a restart forgets it.
   */
  async holdQueue(id: OaSessionId): Promise<boolean> {
    this.stops.set(id, (this.stops.get(id) ?? 0) + 1)
    if (!waitingIn(this.store.state, id)?.items.length) return true
    this.unstoredHolds.add(id)
    return this.storeHold(id)
  }

  /** @returns Whether nothing about the hold of a Session is left to store. */
  async storeHold(id: OaSessionId): Promise<boolean> {
    try {
      await this.store.update((state) => {
        const queue = waitingIn(state, id)
        if (this.unstoredHolds.has(id) && queue?.items.length && !queue.paused) hold(state, id)
      })
    } catch {
      // The hold counts without the index, and the caller stores it later.
      return false
    }
    this.unstoredHolds.delete(id)
    return true
  }

  /** @returns The record of a message, whatever became of it. */
  sent(id: OaSessionId, operationId: OperationId): Snapshot['sends'][number] | undefined {
    return this.store.state.sends.find(send => send.id === id && send.operationId === operationId)
  }

  /** The message is known not to have arrived, so other messages may go out. One confirmed meanwhile stays. One that waited
   * goes on waiting, and the user says when it is sent again. */
  async forget(id: OaSessionId, message: MessageId): Promise<void> {
    await this.store.update((state) => {
      const index = state.sends.findIndex(send => send.id === id && send.messageId === message && send.status === 'unknown')
      if (index < 0) return
      state.sends.splice(index, 1)
      if (waitingIn(state, id)?.items.some(item => item.messageId === message)) hold(state, id)
    })
  }

  async confirm(id: OaSessionId, message: MessageId, status: SendReceipt['status']): Promise<SendReceipt['status']> {
    const receipt = this.store.state.sends.find(send => send.id === id && send.messageId === message)
    if (!receipt || receipt.status === 'accepted') return receipt?.status ?? status
    if (status === 'unknown') return status
    await this.store.update((state) => {
      const index = state.sends.findIndex(send => send.id === id && send.messageId === message)
      const row = state.sends[index]
      if (!row) throw failure('storage')
      state.sends[index] = { id, operationId: row.operationId, messageId: message, digest: row.digest, from: row.from, status }
      const queue = waitingIn(state, id)
      if (!queue?.items.some(item => item.messageId === message)) return
      queue.items = queue.items.filter(item => item.messageId !== message)
      queue.revision++
    })
    return status
  }
}
