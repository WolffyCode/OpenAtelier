/** Test-owned agent and Session streams controlled by the consumer. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentProvider, InstanceId, NativeFrame, NativeId, NativeSession, ProviderKey, SessionChannel } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentEntry, AgentId, CatalogFrame, ConversationFrame, HostId, OperationId } from '@openatelier/agent-contracts/public'
import { vi } from 'vitest'

export const hostId = brandString<HostId>('local')
export const operationId = brandString<OperationId>('create')
export const query = { hostId, cwd: '/project' }
export const prompt = { operationId: brandString<OperationId>('send'), prompt: [{ type: 'text', text: 'secret-prompt' }] } as const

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
  const entry: AgentEntry = {
    hostId, id: agentId, label: name, login: 'authenticated', availability: 'ready',
    defaults: {}, modes: [choice], models: [choice], capabilities: ['create'],
  }
  const session = (value: string): NativeSession => ({
    native: { provider: key, instance, id: brandString<NativeId>(value) },
    claimedId: brandString<OaSessionId>(value), agentId, title: 'Title ' + value, cwd: query.cwd,
    updatedAt: 10, archived: false, unread: true, reachable: true, status: 'idle', recovery: 'ready',
    actions: ['send', 'follow', 'respond', 'cancel', 'rename', 'archive', 'unarchive', 'mark-read'],
  })
  const catalog = new Feed<CatalogFrame>()
  const sessions = new Feed<NativeFrame>()
  const created: NativeSession[] = []
  const conversation = new Feed<ConversationFrame>()
  const channel = {
    follow: vi.fn<SessionChannel['follow']>((_native, _from, signal) => conversation.read(signal)),
    respond: vi.fn<SessionChannel['respond']>().mockResolvedValue(undefined),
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
  return { input, entry, adapter, catalog, sessions, conversation, channel, session, configure }
}
