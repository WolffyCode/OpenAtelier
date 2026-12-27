/** A removed provider no longer advertises its sessions, but the daemon still owns their history. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/backend-contract'
import { expect, it, vi } from 'vitest'
import { createHooks } from '../../backend/src/hooks/index.ts'
import { createAdapters } from '../../backend/src/passthrough/adapters.ts'
import { OaBackend } from '../../backend/src/service.ts'
import { Windows } from '../../backend/src/windows.ts'
import { desktop } from '../../backend/tests/kernel/fixture.ts'
import { startTestKernel } from '../../backend/tests/support/kernel.ts'
import { createConversations, entryOf } from '../src/client/directory/conversations.ts'

it('keeps an old conversation readable after removing its provider and reconnecting', { timeout: 90_000 }, async (test) => {
  const { root, environment } = desktop(test)
  const script = join(import.meta.dirname, '../../backend/tests/kernel/held-agent.mjs')
  writeFileSync(join(environment.PATH, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o700 })
  writeFileSync(join(environment.PATH, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  const provider = 'claude-fixture'
  const { kernel, stop } = startTestKernel({
    root, environment, providers: { [provider]: { extends: 'claude', enabled: true, label: 'Fixture' } },
  })
  const ctx = new Context()
  const hostId = brandString<HostId>('fixture')
  const host = new OaBackend(ctx, {
    kernel, hostId, hooks: createHooks({ eachMs: 2000, togetherMs: 5000 }), windows: new Windows(), backlogLimit: 1000,
    adapters: createAdapters(() => Promise.resolve(false)), tellFailed: () => {},
  }).host(hostId)
  const controller = new AbortController()
  const timeout = 20_000
  try {
    const { id } = await host.chat.create({ provider, cwd: root, initialPrompt: 'Check history' })
    const history = async () => {
      const { entries } = await host.timeline.fetch(id)
      expect(JSON.stringify(entries)).toContain('finished')
    }
    await vi.waitFor(history, { timeout })
    const list = createConversations(host, controller.signal)
    await vi.waitFor(() => { expect(list.agents.getSnapshot().has(id)).toBe(true) }, { timeout })
    const { providers } = await host.providers.remove(provider)
    expect(providers[provider]).toBeUndefined()
    const disconnected = vi.fn()
    list.phase.subscribe(() => { if (list.phase.getSnapshot() === 'stale') disconnected() })
    await host.kernel.restart()
    await vi.waitFor(() => {
      expect(disconnected).toHaveBeenCalled()
      expect(list.phase.getSnapshot()).toBe('ready')
    }, { timeout })
    const directory = await host.agents.list({ filter: { includeArchived: true } })
    expect(directory.entries.some(entry => entry.agent.id === id)).toBe(false)
    const agents = list.agents.getSnapshot()
    expect(agents.has(id)).toBe(true)
    const entry = entryOf(agents.get(id)!, { hostId, providers, agents, serverId: 'fixture' })
    expect(entry.agentId).toBe('claude-code')
    expect(entry.actions).toContain('follow')
    expect(entry.actions).not.toContain('send')
    await history()
  } finally {
    controller.abort()
    await ctx.fiber.dispose()
    await stop()
  }
})
