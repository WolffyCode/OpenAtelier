/** Exercise the real config write and read path with a private kernel and no provider credentials or commands. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/backend-contract'
import { expect, it } from 'vitest'
import { desktop } from '../../backend/tests/kernel/fixture.ts'
import { backendOf } from '../../backend/tests/support/backend-of.ts'
import { startTestKernel } from '../../backend/tests/support/kernel.ts'
import { ProfileStore } from '../src/client/profiles/store.ts'

it('persists disabled and cleared options despite the daemon echoing a second copy of profile controls', {
  timeout: 60_000,
}, async (context) => {
  const { root, environment } = desktop(context)
  for (const command of ['claude', 'codex']) {
    writeFileSync(join(environment.PATH, command), '#!/bin/sh\nexit 1\n', { mode: 0o700, flag: 'wx' })
  }
  const { kernel, borrowed, stop } = startTestKernel({ root, environment, providers: {} })
  try {
    await kernel.connect(AbortSignal.timeout(30_000))
    const host = backendOf(borrowed, brandString<HostId>('test-host'), kernel.home)
    const store = new ProfileStore(host.config)
    const hidden = { systemPrompt: 'for creation only', extra: { keep: true } }
    const entry = { ...hidden, id: 'sample', provider: 'claude', model: 'small', name: 'Sample', options: { fast_mode: true } }
    await host.config.patch({ agentProfiles: [entry] })
    async function read() {
      const saved = (await host.config.get()).agentProfiles?.[0]
      if (!saved) throw new Error('Missing profile')
      expect(saved).toMatchObject(hidden)
      return saved
    }
    const original = await read()
    expect(original.featureValues).toEqual({ fast_mode: true })
    await store.write({ kind: 'edit', original, fields: { options: { fast_mode: false } } })
    const off = await read()
    expect(off.options).toEqual({ fast_mode: false })
    await store.write({ kind: 'edit', original: off, fields: { model: 'large' } })
    const changed = await read()
    expect(changed.options).toBeUndefined()
    await store.write({ kind: 'edit', original: changed, fields: { options: { fast_mode: true } } })
    await store.write({ kind: 'edit', original: await read(), fields: { provider: 'codex' } })
    expect((await read()).options).toBeUndefined()
  } finally {
    await stop()
  }
})
