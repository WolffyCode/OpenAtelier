import { Context } from '@deepseek-ai/cordis'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { InterruptibleActivityRegistry } from '@deepseek-ai/dsh-workspace'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { it, expect, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { IndexStore } from '../src/index-store.ts'
import * as directory from '../src/index.ts'
import { provider, hostId } from './provider.ts'

it('binds directory ports and activity registration to the Cordis owner', async (context) => {
  const ctx = new Context()
  const { env } = isolation(context)
  const activities = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const registration = vi.spyOn(activities, 'register')
  vi.stubEnv('OA_DATA_ROOT', env.OA_DATA_ROOT)
  try {
    ctx.provide('workspaceRegistry', { activities } as never)
    ctx.provide('oaHostSource', { local: () => ({ id: hostId, name: 'test', isLocal: true, online: true }) })
    await ctx.plugin(TypertRegistry)
    const open = vi.spyOn(IndexStore, 'open')
    await ctx.plugin(directory, { timeoutMs: 500 })
    expect(open).toHaveBeenCalledWith(env.OA_DATA_ROOT, hostId, 8_000)
    open.mockRestore()
    const { adapter, input } = provider()
    const release = ctx.oaProviderRegistry.register(adapter)
    const signal = new AbortController().signal
    const ref = await ctx.oaAgentDirectory.conversation.create(input, signal)
    expect(await ctx.oaEmbeddedClaim.resolve(ref, signal)).toBe('not-mine')
    expect(registration).toHaveBeenCalledOnce()
    adapter.sessions.mockImplementationOnce(() => { throw new Error('offline') })
    const reader = ctx.oaSessionIndex.follow({ hostId }, signal)[Symbol.asyncIterator]()
    await reader.next()
    await vi.waitFor(async () => {
      await expect(ctx.oaEmbeddedClaim.resolve(ref, signal)).rejects.toMatchObject({ code: 'oa/offline' })
    })
    await reader.return?.()
    await activities.freeze(signal)
    await expect(ctx.oaConversation.create(input, signal)).rejects.toMatchObject({ code: 'oa/busy' })
    activities.thaw()
    release()
  } finally {
    vi.unstubAllEnvs()
    await ctx.fiber.dispose()
  }
  expect(existsSync(join(env.OA_DATA_ROOT, 'oa/contract/index.json.lock'))).toBe(false)
})

it('requires a local deployment identity before creating a store', async () => {
  const ctx = new Context()
  try {
    ctx.provide('oaHostSource', { local: () => ({ id: hostId, name: 'remote', isLocal: false, online: true }) })
    await expect(directory.apply(ctx, { timeoutMs: 500 })).rejects.toThrow('Local Host identity')
  } finally { await ctx.fiber.dispose() }
})
