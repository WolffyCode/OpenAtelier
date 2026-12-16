import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'

function connection() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const reply = Promise.withResolvers<{ ok: true; value: { id: string; name: string } } | { ok: false; error: string }>()
  const request = Promise.withResolvers<undefined>()
  const describe = () => {
    request.resolve(undefined)
    return reply.promise
  }
  const localHostIdentity = { describe }
  const unmount = vi.fn()
  ctx.provide('remote', {
    localHostIdentity,
    async $mount() {
      const release = ctx.provide('remote.localHostIdentity', localHostIdentity)
      return async () => {
        unmount()
        release()
      }
    },
  } as never)
  const plugin = ctx.plugin({ inject, apply })
  return { ctx, plugin, reply, requested: request.promise, unmount }
}

it('keeps hosts unavailable until the identity arrives and withdraws it on disposal', async () => {
  const { ctx, plugin, requested, reply, unmount } = connection()
  await requested
  expect(ctx.get('hosts')).toBeUndefined()
  const identity = { id: 'f29d71b1-23f1-4742-b7c2-4f5d519c3a68', name: 'test-host' }
  reply.resolve({ ok: true, value: identity })
  await plugin.await()
  expect(ctx.hosts.local).toBe(identity.id)
  const list = ctx.hosts.list
  expect(list.getSnapshot()).toEqual([{ ...identity, isLocal: true, online: true }])
  expect(list.getSnapshot()).toBe(list.getSnapshot())
  await plugin.dispose()
  expect(ctx.get('hosts')).toBeUndefined()
  expect(unmount).toHaveBeenCalledTimes(1)
})

it('unmounts the remote contribution when reading the identity fails', async () => {
  const { ctx, plugin, requested, reply, unmount } = connection()
  await requested
  reply.resolve({ ok: false, error: 'offline' })
  await expect(plugin.await()).rejects.toThrow('Failed to read local host identity')
  expect(ctx.get('hosts')).toBeUndefined()
  expect(unmount).toHaveBeenCalledTimes(1)
})
