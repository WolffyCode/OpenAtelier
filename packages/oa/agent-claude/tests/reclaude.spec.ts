/** reclaude: Claude Code on the user's organizations, each in a folder of its own, by one command for all of them. */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, onTestFinished, test, vi } from 'vitest'
import type { PaseoAgent } from '@openatelier/agent-directory-paseo'
import { configuration } from '../../agent-directory-paseo/tests/configured.ts'
import { apply, type OrganizationConfig } from '../src/reclaude.ts'

let root: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-organizations-')))
  const warned = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
  onTestFinished(() => {
    warned.mockRestore()
    rmSync(root, { recursive: true, force: true })
  })
})

function organization(id: string): OrganizationConfig {
  const directory = join(root, id)
  mkdirSync(directory)
  return { id, label: id, organization: `code-${id}`, directory, models: [{ id: 'opus', label: 'Opus' }] }
}

function commandAt(name: string): string {
  const path = join(root, name)
  writeFileSync(path, '#!/bin/sh\n')
  chmodSync(path, 0o755)
  return path
}

test('each organization is a connection in its own folder, and all of them follow the one command', async () => {
  const [one, two] = [organization('one'), organization('two')]
  const suppliers = [one, two, { ...one, id: 'gone', directory: join(root, 'none') }]
  const user = configuration<OrganizationConfig>({ suppliers })
  const registered: PaseoAgent[] = []
  apply({
    ...user.ctx, credentials: { resolve: () => Promise.resolve(undefined) }, effect: (register: () => void) => { register() },
    oaPaseoAgents: { register: (agent: PaseoAgent) => { registered.push(agent) } },
  } as never, user.config)
  const [agent] = registered
  assert.ok(agent)
  assert.deepEqual([agent.id, agent.provider, agent.hasOwnAccount], ['reclaude', 'reclaude', false])
  const started = () => agent.suppliers.map(({ command, places, fault }) => [command?.[0], places?.CLAUDE_CONFIG_DIR, fault === undefined])
  assert.deepEqual(started(), [['reclaude', one.directory, true], ['reclaude', two.directory, true], [undefined, undefined, false]])
  assert.equal((await agent.suppliers[0]?.environment())?.CLAUDE_CONFIG_DIR, one.directory)
  // The code tells the user which it is; the command goes by the folder.
  assert.ok(!JSON.stringify([agent.suppliers[0]?.command, await agent.suppliers[0]?.environment()]).includes('code-one'))
  const command = commandAt('elsewhere')
  user.change({ suppliers, place: { command } })
  assert.deepEqual(started().slice(0, 2), [[command, one.directory, true], [command, two.directory, true]])
  user.change({ suppliers, place: { command: join(root, 'missing') } })
  assert.deepEqual(started().map(([, , isUsable]) => isUsable), [false, false, false])
})
