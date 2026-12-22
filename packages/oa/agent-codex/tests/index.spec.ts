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
  assert.deepEqual([agent?.id, agent?.provider, agent?.defaultModeId, agent?.switchCategories], ['codex', 'codex', 'auto', { plan_mode: 'planning' }])
  assert.ok(agent?.commands.some(command => command.action === 'plan' && command.name === 'plan'))
  const transports = agent?.mcpTransports
  assert.deepEqual([agent?.keepsSupplier, agent?.opensMentionsInLastTextOnly, transports], [true, false, { stdio: true, http: true }])
  assert.deepEqual(agent?.pluginParts.filter(({ support }) => support !== 'unsupported'), [{ part: 'mcp-servers', support: 'converted' }])
  assert.equal(agent?.loginOf('Codex\n  Version: 0.177.4'), 'unknown')
  const refused = 'unexpected status 401 Unauthorized: '
  assert.equal(agent?.isSignedOutFailure?.(`${refused}Missing bearer or basic authentication in header, url: https://host/v1/responses`), true)
  assert.equal(agent?.isSignedOutFailure?.(`${refused}Incorrect API key provided, url: https://host/v1/responses`), false)
  assert.deepEqual(await agent?.inspectDirectory?.('/none/repo'), { trusted: [], runs: [], plugins: [], widens: [], unreadable: [], layers: [] })
  dispose()
  assert.equal(unregister.mock.calls.length, 1)
})
