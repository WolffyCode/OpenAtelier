// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '../src/contract.ts'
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
  const computer = { system: 'macos', dataFolder: '/data', homeFolder: '/Users/me' }
  const localHostComputer = {
    describe: () => Promise.resolve({ ok: true, value: computer }), diagnostics: () => Promise.resolve({ ok: false, error: 'offline' }),
  }
  const unmount = vi.fn()
  const idle = { getSnapshot: () => undefined, subscribe: () => () => {} }
  const connection = { state: idle, retry: idle, reconnect: vi.fn() }
  ctx.provide('connection', connection as never)
  ctx.provide('remote', {
    localHostIdentity, localHostComputer,
    async $mount() {
      const releases = [ctx.provide('remote.localHostIdentity', localHostIdentity), ctx.provide('remote.localHostComputer' as never, localHostComputer as never)]
      return async () => {
        unmount()
        for (const release of releases) release()
      }
    },
  } as never)
  const plugin = ctx.plugin({ inject, apply })
  return { ctx, plugin, reply, requested: request.promise, unmount }
}

it('keeps hosts unavailable until the identity arrives, gives the local link from the start, and withdraws both on disposal', async () => {
  const { ctx, plugin, requested, reply, unmount } = connection()
  await requested
  expect(ctx.get('hosts')).toBeUndefined()
  const link = ctx.hostStatus.local
  expect(link.status.getSnapshot().state).toBe('starting')
  const identity = { id: 'f29d71b1-23f1-4742-b7c2-4f5d519c3a68', name: 'test-host' }
  expect(ctx.hostStatus.of(brandString<HostId>(identity.id))).toBeUndefined()
  reply.resolve({ ok: true, value: identity })
  await plugin.await()
  expect(ctx.hosts.local).toBe(identity.id)
  expect(ctx.hostStatus.of(ctx.hosts.local)).toBe(link)
  const list = ctx.hosts.list
  expect(list.getSnapshot()).toEqual([{
    ...identity, isLocal: true, icon: 'laptop', color: 'sky', way: { kind: 'page', address: window.location.host },
  }])
  expect(list.getSnapshot()).toBe(list.getSnapshot())
  expect(ctx.hosts.connectable).toEqual([])
  expect(ctx.hosts.sshNames.getSnapshot()).toEqual([])
  expect((await ctx.hosts.describe(ctx.hosts.local)).dataFolder).toBe('/data')
  await expect(ctx.hosts.diagnostics(ctx.hosts.local)).rejects.toMatchObject({ code: 'OA_HOST_UNANSWERED' })
  await expect(ctx.hosts.describe(brandString<HostId>('another'))).rejects.toMatchObject({ code: 'OA_HOST_UNANSWERED' })
  await plugin.dispose()
  expect(ctx.get('hosts')).toBeUndefined()
  expect(ctx.get('hostStatus')).toBeUndefined()
  expect(unmount).toHaveBeenCalledTimes(1)
})

it('unmounts the remote contribution when reading the identity fails', async () => {
  const { ctx, plugin, requested, reply, unmount } = connection()
  await requested
  reply.resolve({ ok: false, error: 'offline' })
  await expect(plugin.await()).rejects.toThrow('Failed to read local host identity')
  expect(ctx.get('hosts')).toBeUndefined()
  expect(ctx.get('hostStatus')).toBeUndefined()
  expect(unmount).toHaveBeenCalledTimes(1)
})
