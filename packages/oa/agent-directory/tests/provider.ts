/** Test-owned agent and Session streams controlled by the consumer. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentProvider, AgentReport, InstanceId, NativeFrame, NativeId, NativeSession, ProviderKey, ReportFrame, SessionChannel } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentId, ConversationFrame, HostId, OperationId, SupplierId } from '@openatelier/agent-contracts/public'
import { vi } from 'vitest'
import { Roster } from '../src/roster.ts'

export const hostId = brandString<HostId>('local')
export const operationId = brandString<OperationId>('create')
/** A directory that is there: a Session starts in its real path. */
export const query = { hostId, cwd: import.meta.dirname }
export const prompt = { operationId: brandString<OperationId>('send'), prompt: [{ type: 'text', text: 'secret-prompt' }] } as const

/** Every agent the tests register, in the order they are listed. */
export const roster = new Roster(['remote', 'local', 'extra', 'slow', 'builtin', 'other', 'foreign', 'changed'].map(id => ({ id, label: 'Agent ' + id, enabled: true })))

export class Feed<T> {
  private readonly listeners = new Set<(value: T) => void>()
  get size() { return this.listeners.size }

  push(value: T): void {
    for (const listener of this.listeners) listener(value)
  }

  async *read(signal: AbortSignal, initial?: T) {
    const queue: T[] = []
    let ready = Promise.withResolvers<undefined>()
    const wake = (): void => { ready.resolve(undefined) }
    const add = (value: T): void => { queue.push(value); wake() }
    this.listeners.add(add)
    signal.addEventListener('abort', wake)
    try {
      if (initial) yield initial
      while (!signal.aborted) {
        await ready.promise
        ready = Promise.withResolvers<undefined>()
        yield* queue.splice(0)
      }
    } finally {
      this.listeners.delete(add)
      signal.removeEventListener('abort', wake)
    }
  }
}

export function provider(name = 'remote', presentation: AgentProvider['presentation'] = 'public') {
  const key = brandString<ProviderKey>(name)
  const instance = brandString<InstanceId>('installation')
  const agentId = brandString<AgentId>(name)
  const input = { ...query, operationId, agentId }
  const choice = { id: 'selected', label: 'Option', description: '' }
  const supplierId = brandString<SupplierId>('official')
  const entry: AgentReport = {
    hostId, id: agentId, login: 'authenticated', availability: 'ready',
    suppliers: [{ id: supplierId, label: 'Official', official: true, status: 'ready', models: [{ ...choice, strengths: [choice] }], defaultModelId: choice.id }],
    defaults: { supplierId }, modes: [{ ...choice, unattended: false }], inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: ['create'],
  }
  const session = (value: string): NativeSession => ({
    native: { provider: key, instance, id: brandString<NativeId>(value) },
    claimedId: brandString<OaSessionId>(value), agentId, title: 'Title ' + value, cwd: query.cwd,
    updatedAt: 10, archived: false, unread: true, reachable: true, status: 'idle', recovery: 'ready',
    actions: ['send', 'follow', 'respond', 'cancel', 'rename', 'archive', 'unarchive', 'mark-read'],
  })
  const catalog = new Feed<ReportFrame>()
  const sessions = new Feed<NativeFrame>()
  const created: NativeSession[] = []
  const conversation = new Feed<ConversationFrame>()
  const channel = {
    follow: vi.fn<SessionChannel['follow']>((_native, _from, signal) => conversation.read(signal)),
    respond: vi.fn<SessionChannel['respond']>().mockResolvedValue({}),
    cancel: vi.fn<SessionChannel['cancel']>().mockResolvedValue(undefined),
    send: vi.fn<SessionChannel['send']>((_native, request, messageId) =>
      Promise.resolve({ messageId, operationId: request.operationId, status: 'accepted' })),
  }
  const adapter = {
    key, instance, presentation, agentIds: [agentId], channel,
    refresh: vi.fn<AgentProvider['refresh']>().mockResolvedValue(undefined),
    catalog: vi.fn<AgentProvider['catalog']>(async function* (_query, signal) {
      yield { kind: 'baseline', entries: [{ ...entry, availability: 'loading', login: 'checking', capabilities: [] }] }
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      yield* catalog.read(signal, { kind: 'upsert', entry })
    }),
    sessions: vi.fn<AgentProvider['sessions']>(signal => sessions.read(signal, { kind: 'baseline', entries: [...created] })),
    create: vi.fn<AgentProvider['create']>((request) => {
      const row = session(request.proposedId)
      created.push(row)
      return Promise.resolve(row)
    }),
    mutate: vi.fn<AgentProvider['mutate']>().mockResolvedValue(undefined),
  } satisfies AgentProvider
  const configure = vi.fn<NonNullable<AgentProvider['configure']>>((native, request) => Promise.resolve({
    ...session(native.id), native,
    ...request.modelId ? { modelId: request.modelId } : {},
    ...request.modeId ? { modeId: request.modeId } : {},
  }))
  return { input, entry, adapter, catalog, sessions, conversation, channel, session, configure, created }
}
