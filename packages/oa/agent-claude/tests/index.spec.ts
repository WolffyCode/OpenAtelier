/** The module: Claude Code is registered while it is loaded, and nothing else depends on it. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import type { PaseoAgent } from '@openatelier/agent-directory-paseo'
import { apply, inject, name } from '../src/index.ts'

test('Claude Code is registered for as long as the module lives', async () => {
  assert.deepEqual([name, inject], ['oaAgentClaude', ['oaPaseoAgents', 'credentials']])
  const registered: PaseoAgent[] = []
  const unregister = vi.fn()
  const effects: (() => () => void)[] = []
  const host = {
    oaPaseoAgents: { register: (agent: PaseoAgent) => { registered.push(agent); return unregister } },
    credentials: { resolve: () => Promise.resolve(undefined) },
    effect: (register: () => () => void) => { effects.push(register) },
  }
  apply(host, { configDirectory: '/none' })
  assert.equal(registered.length, 0)
  const dispose = effects[0]!()
  const [claude] = registered
  assert.deepEqual([claude?.id, claude?.provider, claude?.modes.map(({ id, level }) => [id, level])], ['claude-code', 'claude', [
    ['default', 'ask-always'], ['acceptEdits', 'ask-beyond-workspace'], ['auto', 'reviewed'], ['bypassPermissions', 'never-ask'],
  ]])
  assert.deepEqual(await claude?.inspectDirectory?.('/none/repo'), { trusted: [], runs: [], plugins: [], widens: [], unreadable: [], layers: [] })
  dispose()
  assert.equal(unregister.mock.calls.length, 1)
})
