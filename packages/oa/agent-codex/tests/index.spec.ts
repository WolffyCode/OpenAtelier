/** The module: Codex is registered while it is loaded, and nothing else depends on it. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import type { PaseoAgent } from '@openatelier/agent-directory-paseo'
import { apply, Config, inject, name } from '../src/index.ts'

test('Codex is registered for as long as the module lives', async () => {
  assert.deepEqual([name, inject], ['oaAgentCodex', ['oaPaseoAgents', 'credentials']])
  const registered: PaseoAgent[] = []
  const unregister = vi.fn()
  const effects: (() => () => void)[] = []
  const host = {
    oaPaseoAgents: { register: (agent: PaseoAgent) => { registered.push(agent); return unregister } },
    credentials: { resolve: () => Promise.resolve(undefined) },
    effect: (register: () => () => void) => { effects.push(register) },
  }
  apply(host, Config({ configDirectory: '/none' }))
  assert.equal(registered.length, 0)
  const dispose = effects[0]!()
  const [agent] = registered
  assert.deepEqual([agent?.id, agent?.provider, agent?.modes.map(({ id, level }) => [id, level]), agent?.switchCategories], ['codex', 'codex', [
    ['read-only', 'ask-always'], ['auto', 'ask-beyond-workspace'], ['auto-review', 'reviewed'], ['full-access', 'never-ask'],
  ], { plan_mode: 'planning' }])
  assert.ok(agent?.commands.some(command => command.action === 'plan' && command.name === 'plan'))
  const transports = agent?.mcpTransports
  assert.deepEqual([agent?.opensMentionsInLastTextOnly, transports], [false, { stdio: true, http: true }])
  assert.deepEqual(agent?.pluginParts.filter(({ support }) => support !== 'unsupported'), [{ part: 'mcp-servers', support: 'converted' }])
  assert.equal(agent?.loginOf('Codex\n  Version: 0.177.4'), 'unknown')
  assert.deepEqual(await agent?.inspectDirectory?.('/none/repo'), { trusted: [], runs: [], plugins: [], widens: [], unreadable: [], layers: [] })
  dispose()
  assert.equal(unregister.mock.calls.length, 1)
})

test('registers the configured default and refuses an unlisted connection', () => {
  const registered: PaseoAgent[] = []
  const host = {
    oaPaseoAgents: { register: (agent: PaseoAgent) => { registered.push(agent); return () => {} } },
    credentials: { resolve: () => Promise.resolve(undefined) },
    effect: (register: () => () => void) => { register() },
  }
  apply(host, Config({ defaultSupplier: 'official' }))
  assert.equal(registered[0]?.defaultSupplierId, 'official')
  assert.throws(() => { apply(host, Config({ defaultSupplier: 'missing' })) }, TypeError)
})
