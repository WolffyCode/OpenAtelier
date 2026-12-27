/** Mount the generated host descriptors on the real Gateway client with a local transport. */
import { Context } from '@deepseek-ai/cordis'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import { apply, inject } from '@deepseek-ai/dsh-api-gateway/client'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { expect, it, vi } from 'vitest'
import remote from '@openatelier/agent-directory/remote'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentId, HostId, OperationId } from '@openatelier/agent-contracts/public'

it('mounts all generated namespaces, validates the wire and permits remounting', async () => {
  const ctx = new Context()
  const call = vi.fn(() => Promise.resolve({ ok: true, value: [] } as const))
  let readers = 0
  installConnection(ctx, { interactions: 'none', transport: { rpc: {
    call,
    async *open(_channel, endpoint, _payload, signal) {
      expect(endpoint).toBe('oaSessionIndex/follow')
      readers++
      try {
        yield { kind: 'baseline', entries: [] }
        if (!signal.aborted) await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => { resolve() }, { once: true })
        })
      } finally { readers-- }
    },
  } } })
  try {
    await ctx.plugin(TypertRegistry)
    await ctx.plugin({ apply, inject })
    const create = remote.methods['oaConversation/create']
    const parser = create.input({ strict: true }).create()
    const query = { hostId: brandString<HostId>('local'), cwd: '/project' }
    const input = { ...query, agentId: brandString<AgentId>('remote'), operationId: brandString<OperationId>('one') }
    expect(parser.parse({ input })).toEqual({ input })
    expect(() => parser.parse({ input: { ...input, cwd: false } })).toThrow()
    expect(() => parser.parse({ input: { ...input, native: 'not public' } })).toThrow()
    expect(remote.methods['oaAgentCatalog/upload']).toBeDefined()
    expect(remote.methods['oaConversation/fork']).toBeDefined()
    expect(remote.methods['oaAgentCatalog/profiles']).toBeDefined()
    expect(remote.methods['oaConversation/applyProfile']).toBeDefined()
    expect(remote.methods['oaAgentCatalog/searchForge']).toBeDefined()
    expect(remote.methods['oaConversation/workspaceFiles']).toBeDefined()
    expect(remote.descriptors).toHaveLength(59)
    for (let pass = 0; pass < 2; pass++) {
      const unmount = await ctx.remote.$mount(remote)
      expect(await ctx.remote.oaAgentCatalog.list(query)).toEqual({ ok: true, value: [] })
      expect(await ctx.remote.oaSessionIndex.list(query)).toEqual({ ok: true, value: [] })
      await ctx.remote.oaConversation.create(input)
      const reader = new AbortController()
      const stream = ctx.remote.oaSessionIndex.follow(query, reader.signal)[Symbol.asyncIterator]()
      expect((await stream.next()).value).toEqual({ kind: 'baseline', entries: [] })
      expect(readers).toBe(1)
      const done = stream.next()
      reader.abort()
      expect((await done).done).toBe(true)
      expect(readers).toBe(0)
      await unmount()
    }
    expect(call).toHaveBeenCalledTimes(6)
  } finally { await ctx.fiber.dispose() }
})
