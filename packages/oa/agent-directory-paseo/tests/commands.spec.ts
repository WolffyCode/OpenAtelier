/** The commands offered after `/`. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import type { AppCommand, PaseoAgent } from '../src/agent.ts'
import { commandList, PaseoCommands } from '../src/commands.ts'
import { ProviderFailure } from '../src/failure.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import { fakePaseo, fakeRuntime, hostId, noLaunches, providerSnapshot, scripted } from './fake-paseo.ts'

const action = (name: string, does: AppCommand['action'], aliases: string[] = []): AppCommand => (
  { name, aliases, description: name, kind: 'command', runner: 'app', action: does }
)
const agent: PaseoAgent = {
  ...scripted, hiddenCommands: ['color'], commands: [action('model', 'model'), action('branch', 'fork', ['fork']), action('exit', 'close')],
}
const reported = ['color', 'fork', 'model', 'compact'].map(name => ({ name, description: name, argumentHint: '' }))
const signal = new AbortController().signal
const failsWith = (code: string) => (error: unknown) => error instanceof ProviderFailure && error.code === code

test('a command OpenAtelier has an action for is never sent to the agent, not even while the action is missing', () => {
  assert.deepEqual(commandList(agent, reported, []).map(({ name, runner }) => [name, runner]), [['compact', 'agent'], ['exit', 'app']])
  assert.deepEqual(commandList(agent, reported, ['configure', 'fork']).map(({ name, runner }) => [name, runner]), [
    ['branch', 'app'], ['compact', 'agent'], ['exit', 'app'], ['model', 'app'],
  ])
})

test('a directory without a Session is asked through a draft, and a failure is no empty list', async () => {
  const { client, calls, state } = fakePaseo()
  const { runtime } = fakeRuntime(client)
  const commands = new PaseoCommands(runtime, scripted, [], noLaunches)
  state.commands = [{ name: 'compact', description: 'Compact', argumentHint: '' }]
  const query = { hostId, agentId: scripted.id }
  assert.deepEqual((await commands.draft({ ...query, cwd: '/work' }, signal)).map(({ name }) => name), ['compact'])
  assert.deepEqual(calls.listCommands.mock.calls[0]?.[0].draftConfig, { provider: 'scripted', cwd: '/work', model: 'opus' })
  await assert.rejects(commands.draft(query, signal), failsWith('invalid'))
  // The models come once the daemon has looked at the directory.
  state.entries = [providerSnapshot({ status: 'loading', models: undefined })]
  state.loaded = [providerSnapshot()]
  await commands.draft({ ...query, cwd: '/new' }, signal)
  assert.deepEqual(calls.listCommands.mock.lastCall?.[0].draftConfig, { provider: 'scripted', cwd: '/new', model: 'opus' })
  state.entries = []
  await assert.rejects(commands.draft({ ...query, cwd: '/work' }, signal), failsWith('offline'))
  state.entries = [providerSnapshot()]
  state.commandsError = 'no command'
  await assert.rejects(commands.draft({ ...query, cwd: '/work' }, signal), failsWith('offline'))
})

test('a connection with a command of its own is asked itself, also as the default, and the daemon is for the others', async () => {
  const { client, calls, state } = fakePaseo()
  const { runtime } = fakeRuntime(client)
  state.commands = [{ name: 'own', description: '', argumentHint: '' }]
  const commandsIn = vi.fn(() => Promise.resolve([{ name: 'color', description: '', argumentHint: '' }, { name: 'theirs', description: '', argumentHint: '' }]))
  const supplier = (id: string) => ({ id: brandString<SupplierId>(id), label: id, models: [], environment: () => Promise.resolve({}) })
  const suppliers = [{ ...supplier('work'), commandsIn }, supplier('relay')]
  const namesOn = async (definition: PaseoAgent, supplierId?: string) => {
    const asked = { hostId, agentId: agent.id, cwd: '/work', ...supplierId === undefined ? {} : { supplierId: brandString<SupplierId>(supplierId) } }
    const listed = await new PaseoCommands(runtime, definition, [], noLaunches).draft(asked, signal)
    return listed.filter(({ runner }) => runner === 'agent').map(({ name }) => name)
  }
  const both = { ...agent, suppliers }
  assert.deepEqual([await namesOn(both, 'work'), commandsIn.mock.calls, calls.listCommands.mock.calls.length], [['theirs'], [['/work']], 0])
  assert.deepEqual([await namesOn(both, 'relay'), await namesOn(both)], [['own'], ['own']])
  assert.deepEqual(await namesOn({ ...both, defaultSupplierId: brandString<SupplierId>('work') }), ['theirs'])
  commandsIn.mockRejectedValueOnce(new Error('no answer'))
  await assert.rejects(namesOn(both, 'work'), failsWith('offline'))
})
