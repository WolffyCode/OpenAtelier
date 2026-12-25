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
  assert.deepEqual([await namesOn(both, 'work'), commandsIn.mock.calls.length, calls.listCommands.mock.calls.length], [['theirs'], 1, 0])
  assert.deepEqual([await namesOn(both, 'relay'), await namesOn(both)], [['own'], ['own']])
  assert.deepEqual(await namesOn({ ...both, defaultSupplierId: brandString<SupplierId>('work') }), ['theirs'])
  // Without an account of its own it is asked on a connection, never by itself.
  const launcher = { ...both, hasOwnAccount: false }
  assert.deepEqual(await namesOn({ ...launcher, suppliers: [{ ...supplier('off'), isUnlisted: true as const }, ...suppliers] }), ['theirs'])
  const asked = calls.listCommands.mock.calls.length
  await assert.rejects(namesOn({ ...launcher, suppliers: [] }), failsWith('offline'))
  assert.equal(calls.listCommands.mock.calls.length, asked)
  commandsIn.mockRejectedValueOnce(new Error('no answer'))
  await assert.rejects(namesOn(both, 'work'), failsWith('offline'))
})

test('a connection\'s command is asked once for everyone waiting, and ends with the last of them', async () => {
  const { client } = fakePaseo()
  const { runtime } = fakeRuntime(client)
  const answers: PromiseWithResolvers<{ name: string; description: string; argumentHint: string }[]>[] = []
  const commandsIn = vi.fn((_directory: string, _signal: AbortSignal) => {
    const answer = Promise.withResolvers<{ name: string; description: string; argumentHint: string }[]>()
    answers.push(answer)
    return answer.promise
  })
  const supplierId = brandString<SupplierId>('work')
  const supplier = { id: supplierId, label: 'Work', models: [], environment: () => Promise.resolve({}), commandsIn }
  const commands = new PaseoCommands(runtime, { ...agent, suppliers: [supplier] }, [], noLaunches)
  const ask = (asker: AbortSignal, cwd = '/work') => commands.draft({ hostId, agentId: agent.id, cwd, supplierId }, asker)
  const [first, second] = [new AbortController(), new AbortController()]
  const [one, two, three] = [ask(first.signal), ask(second.signal), ask(signal, '/other')]
  assert.deepEqual(commandsIn.mock.calls.map(([directory]) => directory), ['/work', '/other'])
  const [, ofFirst] = commandsIn.mock.calls[0]!
  first.abort(new Error('left'))
  await assert.rejects(one, /left/u)
  assert.equal(ofFirst.aborted, false)
  second.abort(new Error('left too'))
  await assert.rejects(two, /left too/u)
  assert.equal(ofFirst.aborted, true)
  // The next one is not given what was ended for the others.
  const again = ask(signal)
  answers.forEach(({ resolve }) => { resolve([{ name: 'theirs', description: '', argumentHint: '' }]) })
  assert.ok((await Promise.all([again, three])).every(listed => listed.some(({ name }) => name === 'theirs')))
  assert.equal(commandsIn.mock.calls.length, 3)
})
