import { createVolatile } from '@deepseek-ai/cosmokit'
import { Context } from '@deepseek-ai/cordis'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { InterruptibleActivityRegistry } from '@deepseek-ai/dsh-workspace/interruptible-activity'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { it, expect, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { IndexStore } from '../src/index-store.ts'
import * as directory from '../src/index.ts'
import { provider, hostId } from './provider.ts'
import { memorySecrets } from './support/extensions.ts'

it('binds directory ports and activity registration to the Cordis owner', async (context) => {
  const ctx = new Context()
  const { env } = isolation(context)
  const activities = new InterruptibleActivityRegistry({ warn: vi.fn() })
  const registration = vi.spyOn(activities, 'register')
  const signal = new AbortController().signal
  vi.stubEnv('OA_DATA_ROOT', env.OA_DATA_ROOT)
  try {
    ctx.provide('workspaceRegistry', { activities } as never)
    ctx.provide('credentials', memorySecrets() as never)
    ctx.provide('oaHostSource', { local: () => ({ id: hostId, name: 'test', isLocal: true, online: true }) })
    await ctx.plugin(TypertRegistry)
    const open = vi.spyOn(IndexStore, 'open')
    await ctx.plugin(directory, { agents: [{ id: 'remote', label: 'Remote' }], timeoutMs: 500 })
    expect(open).toHaveBeenCalledWith(env.OA_DATA_ROOT, hostId, 8_000)
    open.mockRestore()
    const { adapter, input } = provider()
    const release = ctx.oaProviderRegistry.register(adapter)
    const ref = await ctx.oaAgentDirectory.conversation.create(input, signal)
    expect(await ctx.oaAgentDirectory.index.list({ hostId }, signal)).toMatchObject([{ ref, reachable: true }])
    expect(registration).toHaveBeenCalledOnce()
    adapter.sessions.mockImplementationOnce(() => { throw new Error('offline') })
    const reader = ctx.oaSessionIndex.follow({ hostId }, signal)[Symbol.asyncIterator]()
    await reader.next()
    await vi.waitFor(async () => {
      await expect(ctx.oaSessionIndex.rename(ref, 'renamed', signal)).rejects.toMatchObject({ code: 'oa/offline' })
    })
    await reader.return?.()
    await activities.freeze(signal)
    await expect(ctx.oaConversation.create(input, signal)).rejects.toMatchObject({ code: 'oa/busy' })
    const [work, owner] = registration.mock.calls[0]!
    expect(owner).toBe(directory.name)
    vi.spyOn(work, 'thaw').mockImplementation(() => { throw new Error('failed') })
    expect(() => { activities.thaw() }).toThrow('thaw')
    expect(await activities.inspect(signal)).toBe('unknown')
    release()
  } finally {
    vi.unstubAllEnvs()
    await ctx.fiber.dispose()
  }
  expect(await activities.inspect(new AbortController().signal)).toBe('idle')
  expect(existsSync(join(env.OA_DATA_ROOT, 'oa/contract/index.json.lock'))).toBe(false)
})

it('requires a local deployment identity before creating a store', async () => {
  const ctx = new Context()
  try {
    ctx.provide('oaHostSource', { local: () => ({ id: hostId, name: 'remote', isLocal: false, online: true }) })
    await expect(directory.apply(ctx, { agents: [], standings: createVolatile({}), formerSuppliers: createVolatile({}), timeoutMs: 500 })).rejects.toThrow('Local Host identity')
  } finally { await ctx.fiber.dispose() }
})
