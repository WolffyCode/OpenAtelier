/** The agent directory's Remote services as the specs play them, and the services of the interface around them. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentId, Capability, ConversationFrame, TrustInput, HostId, QueueChange, SessionEntry, SessionRef } from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { onTestFinished, vi } from 'vitest'
import { dictionaries } from '../../src/client/locales.ts'
import type { Translate } from '../../src/client/errors.ts'

export const hostId = brandString<HostId>('host')
export const ref = { hostId, id: brandString<OaSessionId>('019b0000-0000-7000-8000-000000000001') }
export const sessionId: SessionId = toDshSessionId(ref.id)
export const translate: Translate = (key, params = {}) =>
  dictionaries.en[key].replace(/\{(\w+)\}/gu, (_match, name: string) => params[name] ?? '')

export const succeeded = <T>(value: T) => Promise.resolve({ ok: true as const, value })
export const refused = (code: string) => Promise.resolve({ ok: false as const, error: { code, message: 'for the log', details: {} } })

/** Nothing asks about a directory. */
export const trusting = { ask: () => Promise.resolve(true), retry: <T>(_session: SessionId, call: () => Promise<T>) => call() }

/** A Session as the directory lists it. */
export function entryOf(actions: readonly Capability[], changes: Partial<SessionEntry> = {}): SessionEntry {
  return {
    ref, agentId: brandString<AgentId>('agent'), title: 'Title', cwd: '/work', updatedAt: 1, archived: false, unread: false,
    reachable: true, status: 'idle', recovery: 'ready', actions, ...changes,
  }
}

/** A stream the spec writes to. */
export function feed() {
  const frames: ConversationFrame[] = []
  let wake = (): void => {}
  return {
    push: (frame: ConversationFrame) => { frames.push(frame); wake() },
    async* read(signal?: AbortSignal): AsyncGenerator<ConversationFrame> {
      const hasLeft = (): boolean => signal?.aborted ?? false
      signal?.addEventListener('abort', () => { wake() })
      while (!hasLeft()) {
        yield* frames.splice(0)
        if (hasLeft()) return
        await new Promise<void>((resolve) => { wake = resolve })
      }
    },
  }
}

type QueueAnswer = { readonly ok: true; readonly value: undefined } | { readonly ok: false; readonly error: unknown }

/** A Remote call the spec answers itself. */
const remoteCall = () => vi.fn<(...args: unknown[]) => unknown>()

/** A plugin scope with the directory mounted and every other service given by the spec. */
export function scopeWith(services: Readonly<Record<string, unknown>>) {
  const conversation = {
    follow: vi.fn<(ref: unknown, from: unknown, signal: AbortSignal) => unknown>(),
    earlier: remoteCall(), send: remoteCall(), create: remoteCall(), reconcile: remoteCall(), configure: remoteCall(), image: remoteCall(),
    followTask: vi.fn<(ref: unknown, task: unknown, from: unknown, signal: AbortSignal) => unknown>(),
    stopTask: remoteCall(), archiveTask: remoteCall(),
    changeQueue: vi.fn((_ref: SessionRef, _change: QueueChange): Promise<QueueAnswer> => succeeded(undefined)),
    respond: vi.fn(() => succeeded({})), cancel: vi.fn(() => succeeded(undefined)),
  }
  const done = () => vi.fn(() => succeeded(undefined))
  const index = { rename: done(), archive: done(), unarchive: done(), markRead: done() }
  const catalog = { trust: remoteCall(), commands: remoteCall(), trustDirectory: vi.fn((_input: TrustInput) => succeeded(undefined)) }
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('remote', { oaConversation: conversation, oaSessionIndex: index, oaAgentCatalog: catalog } as never)
  for (const [name, service] of Object.entries(services)) ctx.provide(name as never, service as never)
  return { ctx, conversation, index, catalog }
}
