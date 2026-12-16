/** Durable idempotency keys. Write admission and transport completion have separate lifetimes. */
import { createHash, randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ActivitySource, ProviderKey, AgentProvider, Reservation, SessionChannel } from '@openatelier/agent-contracts/host'
import type { CreateInput, MessageId, SendInput, SendReceipt, SessionRef } from '@openatelier/agent-contracts/public'
import { bind } from './bindings.ts'
import type { Binding, IndexStore, Snapshot } from './index-store.ts'
import { failure, providerFailure, uncertain, type Report } from './failures.ts'
import { waitFor } from './subscriptions.ts'

function digest(parts: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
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

/** A write persists its reservation before dispatch and never uses a reader's signal. */
export class Operations implements ActivitySource {
  private readonly writes = new Set<Promise<unknown>>()
  private readonly creates = new Pending<SessionRef>()
  private readonly sends = new Pending<SendReceipt>()
  private readonly sendTails = new Map<OaSessionId, Promise<undefined>>()
  private frozen = false

  constructor(private readonly store: IndexStore, private readonly publish: () => void,
    private readonly report: Report, private readonly reconcile: (row: Snapshot['creates'][number]) => Promise<void>) {}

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

  async create(input: CreateInput, select: () => Promise<{ provider: AgentProvider; signal: AbortSignal }>): Promise<SessionRef> {
    const { hostId, operationId, agentId, cwd } = input
    const hash = digest([agentId, cwd, input.modelId, input.modeId])
    return this.creates.once(operationId, hash, async () => {
      const prior = this.store.state.creates.find(entry => entry.operationId === operationId)
      if (prior) {
        if (prior.digest !== hash) throw failure('conflict')
        if (prior.failure) throw failure(prior.failure)
        if (prior.phase === 'reserved' || prior.phase === 'unknown') {
          await this.reconcile(prior)
          const bound = this.store.state.creates.find(row => row.operationId === operationId && row.phase === 'bound')
          if (!bound) throw failure('unknown-result')
          return { hostId, id: bound.proposedId }
        }
        return { hostId, id: prior.proposedId }
      }
      const { provider, signal } = await select()
      const proposedId = brandString<OaSessionId>(randomUUID())
      const reservation: Reservation = { input, proposedId }
      await this.persist(provider.key, 'create', (state) => {
        state.creates.push({
          operationId, digest: hash, agentId, cwd, proposedId, phase: 'reserved',
          provider: provider.key, instance: provider.instance,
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
        if (recovered) return { hostId, id: recovered }
        if (uncertain(code) && code !== 'unknown-result') throw failure('unknown-result', error)
        throw problem
      }
      const id = await this.persist(provider.key, 'create', (state) => {
        if (signal.aborted) throw failure('unknown-result')
        return bind(state, provider, created, reservation)
      })
      this.publish()
      return { hostId, id }
    })
  }

  private async serialize(id: OaSessionId, deliver: () => Promise<SendReceipt>): Promise<SendReceipt> {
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

  async send(ref: SessionRef, input: SendInput, select: () => {
    binding: Binding
    channel: SessionChannel
    signal: AbortSignal
  }): Promise<SendReceipt> {
    const { id } = ref
    const { operationId } = input
    const hash = digest(input.prompt.map(block => block.text))
    return this.sends.once(JSON.stringify([id, operationId]), hash, () => this.serialize(id, async () => {
      const previous = this.store.state.sends.find(row => row.id === id && row.operationId === operationId)
      if (previous) {
        if (previous.digest !== hash) throw failure('conflict')
        if (previous.status === 'failed') throw failure(previous.failure)
        if (previous.status === 'accepted') return { operationId, messageId: previous.messageId, status: previous.status }
      } else if (this.store.state.sends.some(row => row.id === id && row.status === 'unknown')) {
        throw failure('busy')
      }
      const { channel, signal, binding } = select()
      const messageId = previous?.messageId ?? brandString<MessageId>(randomUUID())
      if (!previous) {
        await this.persist(binding.native.provider, 'send', (state) => {
          state.sends.push({ id, operationId, digest: hash, messageId, status: 'unknown' })
        })
      }
      let receipt: SendReceipt
      try {
        signal.throwIfAborted()
        receipt = await channel.send(binding.native, input, messageId, signal)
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
            if (code === 'busy') state.sends.splice(index, 1)
            else state.sends[index] = { ...row, status: 'failed', failure: code }
            return false
          })
          if (!accepted) throw problem
        }
        receipt = { operationId, messageId, status: 'unknown' }
      }
      if (receipt.operationId !== operationId || receipt.messageId !== messageId) throw failure('conflict')
      try {
        const status = await this.confirm(id, messageId, receipt.status)
        return { operationId, messageId, status }
      } catch (error) {
        throw providerFailure(error, binding.native.provider, 'send', this.report, signal)
      }
    }))
  }

  async confirm(id: OaSessionId, message: MessageId, status: SendReceipt['status']): Promise<SendReceipt['status']> {
    const receipt = this.store.state.sends.find(send => send.id === id && send.messageId === message)
    if (!receipt || receipt.status === 'accepted') return receipt?.status ?? status
    if (status === 'unknown') return status
    await this.store.update((state) => {
      const index = state.sends.findIndex(send => send.id === id && send.messageId === message)
      const row = state.sends[index]
      if (!row) throw failure('storage')
      state.sends[index] = { id, operationId: row.operationId, messageId: message, digest: row.digest, status }
    })
    return status
  }
}
