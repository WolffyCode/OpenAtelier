/** The agent directory's Remote services as the specs play them, and the services of the interface around them. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentId, Capability, ConversationFrame, HostId, SessionEntry, WhenBusy } from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { createFakeBackend } from '@openatelier/backend-client/testing'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { onTestFinished, vi } from 'vitest'
import { dictionaries } from '../../src/client/locales.ts'
import { BusyEnter } from '../../src/client/queue/busy-enter.ts'

export const hostId = brandString<HostId>('host')
export const ref = { hostId, id: brandString<OaSessionId>('019b0000-0000-7000-8000-000000000001') }
export const sessionId: SessionId = toDshSessionId(ref.id)
export const translate = makeTranslate(dictionaries.en)

export const succeeded = <T>(value: T) => Promise.resolve({ ok: true as const, value })
export const refused = (code: string) => Promise.resolve({ ok: false as const, error: { code, message: 'for the log', details: {} } })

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

/** A Remote call the spec answers itself. */
const remoteCall = () => vi.fn<(...args: unknown[]) => unknown>()

/** A plugin scope with the directory mounted and every other service given by the spec. */
export function scopeWith(services: Readonly<Record<string, unknown>>) {
  const conversation = {
    follow: vi.fn<(ref: unknown, from: unknown, signal: AbortSignal) => unknown>(),
    fork: remoteCall(),
    earlier: remoteCall(), send: remoteCall(), create: remoteCall(), reconcile: remoteCall(), configure: remoteCall(), image: remoteCall(),
    followTask: vi.fn<(ref: unknown, task: unknown, from: unknown, signal: AbortSignal) => unknown>(),
    stopTask: remoteCall(), archiveTasks: remoteCall(),
    withdraw: remoteCall(), promote: remoteCall(),
    respond: vi.fn(() => succeeded({})),
  }
  const done = () => vi.fn(() => succeeded(undefined))
  const index = { archive: done(), unarchive: done(), markRead: done(), detach: done() }
  const catalog = { commands: remoteCall(), options: remoteCall() }
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('remote', { oaConversation: conversation, oaSessionIndex: index, oaAgentCatalog: catalog } as never)
  const backend = createFakeBackend(hostId)
  ctx.provide('oaBackend', backend.backend)
  for (const [name, service] of Object.entries(services)) ctx.provide(name as never, service as never)
  return { ctx, conversation, index, catalog, backend }
}

/** A form of the Host's settings that takes every change at once. */
export function formOf<T extends object>(value: T): ConfigForm<T> {
  const store = createSnapshotStore<ConfigFormSnapshot<T>>({ status: 'ready', value, base: {}, user: {}, revision: 1, writable: true })
  const set = (field: string, next: unknown): Promise<boolean> => {
    const now = store.getSnapshot()
    store.set({ ...now, value: { ...now.value, [field]: next } as T })
    return Promise.resolve(true)
  }
  return {
    getSnapshot: () => store.getSnapshot(), subscribe: listener => store.subscribe(listener), set,
    mutate: () => Promise.resolve(false), unset: () => Promise.resolve(false),
  }
}

/** What Enter does while a turn runs, for a user who picked this. */
export function busyEnterOf(behavior: WhenBusy): BusyEnter {
  return new BusyEnter(formOf({ busyEnter: behavior === 'queue' ? 'queue' : 'steer' }), formOf({ modEnter: false, interrupts: behavior === 'interrupt' }))
}
