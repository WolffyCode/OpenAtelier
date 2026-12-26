/** The module: Codex is registered while it is loaded, and nothing else depends on it. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import type { PaseoAgent } from '@openatelier/agent-directory-paseo'
import { usable } from '../../agent-directory-paseo/src/catalog.ts'
import { commandList } from '../../agent-directory-paseo/src/commands.ts'
import { configuration } from '../../agent-directory-paseo/tests/configured.ts'
import { apply, inject, name } from '../src/index.ts'
import type { SupplierConfig } from '../src/suppliers.ts'

test('Codex is registered for as long as the module lives', () => {
  assert.deepEqual([name, inject], ['oaAgentCodex', ['oaPaseoAgents', 'credentials']])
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
  const [agent] = registered
  assert.deepEqual([agent?.id, agent?.provider, agent?.modes.map(({ id, level }) => [id, level]), agent?.switchCategories], ['codex', 'codex', [
    ['auto', 'ask-beyond-workspace'], ['auto-review', 'reviewed'], ['full-access', 'never-ask'],
  ], { plan_mode: 'planning' }])
  assert.ok(agent)
  const own = ['clear', 'exit', 'fork', 'plan']
  const others = ['diff', 'export', 'model', 'permissions', 'ps', 'rename', 'resume', 'skills']
  const reported = [...own, 'new', 'quit', 'q', ...others].map(name => ({ name, description: name, argumentHint: '' }))
  assert.deepEqual(commandList(agent, [], usable(agent)).map(command => command.name), own)
  const listed = commandList(agent, reported, usable(agent))
  assert.deepEqual(listed.filter(command => command.runner === 'agent').map(command => command.name), others)
  const transports = agent?.mcpTransports
  assert.deepEqual([agent?.opensMentionsInLastTextOnly, transports], [false, { stdio: true, http: true }])
  assert.deepEqual(agent?.pluginParts.filter(({ support }) => support !== 'unsupported'), [{ part: 'mcp-servers', support: 'converted' }])
  dispose()
  assert.equal(unregister.mock.calls.length, 1)
})
