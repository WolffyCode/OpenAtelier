/** The module: Claude Code is registered while it is loaded, and nothing else depends on it. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import type { PaseoAgent } from '@openatelier/agent-directory-paseo'
import { configuration } from '../../agent-directory-paseo/tests/configured.ts'
import { apply, inject, name } from '../src/index.ts'
import type { SupplierConfig } from '../src/suppliers.ts'

test('Claude Code is registered for as long as the module lives', () => {
  assert.deepEqual([name, inject], ['oaAgentClaude', ['oaPaseoAgents', 'credentials']])
  const registered: PaseoAgent[] = []
  const unregister = vi.fn()
  const effects: (() => () => void)[] = []
  const { ctx, config } = configuration<SupplierConfig>()
  const host = {
    ...ctx, oaPaseoAgents: { register: (agent: PaseoAgent) => { registered.push(agent); return unregister } },
    credentials: { resolve: () => Promise.resolve(undefined) },
    effect: (register: () => () => void) => { effects.push(register) },
  }
  apply(host as never, { ...config, configDirectory: '/none' })
  assert.equal(registered.length, 0)
  const dispose = effects[0]!()
  const [claude] = registered
  assert.deepEqual([claude?.id, claude?.provider, claude?.modes.map(({ id, level }) => [id, level])], ['claude-code', 'claude', [
    ['default', 'ask-always'], ['acceptEdits', 'ask-beyond-workspace'], ['auto', 'reviewed'], ['bypassPermissions', 'never-ask'],
  ]])
  dispose()
  assert.equal(unregister.mock.calls.length, 1)
})
