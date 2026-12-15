/** Durable idempotency keys. Write admission and transport completion have separate lifetimes. */
import { createHash, randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ActivitySource, AgentProvider, Reservation, SessionChannel } from '@openatelier/agent-contracts/host'
import type { CreateInput, MessageId, SendInput, SendReceipt, SessionRef } from '@openatelier/agent-contracts/public'
import { bind } from './bindings.ts'
import type { Binding, IndexStore } from './index-store.ts'
import { failure, providerFailure } from './failures.ts'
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

  constructor(private readonly store: IndexStore, private readonly publish: () => void) {}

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

  async create(input: CreateInput, select: () => Promise<{ provider: AgentProvider; signal: AbortSignal }>): Promise<SessionRef> {
    const { hostId, operationId, agentId, cwd } = input
    const hash = digest([agentId, cwd, input.modelId, input.modeId])
    return this.creates.once(operationId, hash, async () => {
      const prior = this.store.state.creates.find(entry => entry.operationId === operationId)
      if (prior) {
        if (prior.digest !== hash) throw failure('conflict')
        if (prior.phase === 'reserved' || prior.phase === 'unknown') throw failure('unknown-result')
        return { hostId, id: prior.proposedId }
      }
      const { provider, signal } = await select()
      const proposedId = brandString<OaSessionId>(randomUUID())
      const reservation: Reservation = { input, proposedId }
      await this.store.update((state) => {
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
        const recovered = await this.store.update((state) => {
          const entry = state.creates.find(row => row.operationId === operationId)
          if (!entry) throw failure('storage')
          if (entry.phase === 'bound') return entry.proposedId
          entry.phase = 'unknown'
          return undefined
        })
        this.publish()
        if (recovered) return { hostId, id: recovered }
        const problem = providerFailure(error)
        if (problem.code === 'oa/offline' || problem.code === 'oa/timeout') throw failure('unknown-result', error)
        throw problem
      }
      const id = await this.store.update((state) => {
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
        return { operationId, messageId: previous.messageId, status: previous.status }
      }
      const { channel, signal, binding } = select()
      const messageId = brandString<MessageId>(randomUUID())
      await this.store.update((state) => {
        state.sends.push({ id, operationId, digest: hash, messageId, status: 'unknown' })
      })
      let receipt: SendReceipt
      try {
        signal.throwIfAborted()
        receipt = await channel.send(binding.native, input, messageId, signal)
        signal.throwIfAborted()
      } catch (error) {
        const problem = providerFailure(error)
        if (problem.code === 'oa/offline' || problem.code === 'oa/unknown-result'
          || problem.code === 'oa/timeout' || problem.code === 'oa/busy') {
          receipt = { operationId, messageId, status: 'unknown' }
        } else throw problem
      }
      if (receipt.operationId !== operationId || receipt.messageId !== messageId) throw failure('conflict')
      const status = await this.confirm(id, messageId, receipt.status)
      return { operationId, messageId, status }
    }))
  }

  async confirm(id: OaSessionId, message: MessageId, status: SendReceipt['status']): Promise<SendReceipt['status']> {
    return this.store.update((state) => {
      const row = state.sends.find(send => send.id === id && send.messageId === message)
      if (row && row.status !== 'accepted') row.status = status
      return row?.status ?? status
    })
  }
}
