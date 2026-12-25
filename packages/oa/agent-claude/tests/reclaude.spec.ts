/** reclaude: Claude Code on the user's organizations, each in a folder of its own, by one command for all of them. */
import assert from 'node:assert/strict'
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, onTestFinished, test, vi } from 'vitest'
import type { PaseoAgent } from '@openatelier/agent-directory-paseo'
import { configuration, type Written } from '../../agent-directory-paseo/tests/configured.ts'
import { apply, type OrganizationConfig } from '../src/reclaude.ts'
import { fakeReclaude } from './support/fake-reclaude.ts'

let warnings: unknown[]
beforeEach(() => {
  warnings = []
  const warned = vi.spyOn(process, 'emitWarning').mockImplementation((warning) => { warnings.push(warning) })
  onTestFinished(() => { warned.mockRestore() })
})

const organization = (id: string, directory: string): OrganizationConfig => (
  { id, label: id, organization: `code-${id}`, directory, models: [{ id: 'opus', label: 'Opus' }] }
)

/** @param written What the user configured.
 * @returns The agent as it is registered, and what tells of its changes.
 */
function running(written: Written) {
  const user = configuration<OrganizationConfig>(written)
  const registered: PaseoAgent[] = []
  const stops: (() => unknown)[] = []
  apply({
    ...user.ctx, credentials: { resolve: () => Promise.resolve(undefined) }, effect: (run: () => () => unknown) => { stops.push(run()) },
    oaPaseoAgents: { register: (agent: PaseoAgent) => {
      registered.push(agent)
      return () => {}
    } },
  } as never, user.config)
  onTestFinished(() => { stops.forEach((stop) => { stop() }) })
  const [agent] = registered
  assert.ok(agent)
  return { agent, user }
}
const placeOf = (agent: PaseoAgent, index = 0) => agent.suppliers[index]?.places?.CLAUDE_CONFIG_DIR

test('each organization is started by its code, and all of them follow the one command', { timeout: 40_000 }, async () => {
  const { home, command, has, keeps, calls } = fakeReclaude()
  has([{ org_id: 'code-one', device_id: 'dev-1' }, { org_id: 'code-two', device_id: 'dev-2' }])
  const [one, two] = [organization('one', keeps('org-code-one', 'code-one')), organization('two', keeps('dev-2', 'code-two'))]
  const suppliers = [one, two, organization('gone', join(home, 'none'))]
  const { agent, user } = running({ suppliers, place: { command } })
  assert.deepEqual([agent.id, agent.provider, agent.hasOwnAccount], ['reclaude', 'reclaude', false])
  const lineOf = (code: string, by = command) => [by, '--org', code, 'cli']
  assert.deepEqual(agent.suppliers.map(supplier => supplier.command), [lineOf('code-one'), lineOf('code-two'), undefined])
  assert.deepEqual([placeOf(agent), placeOf(agent, 1)], [join(home, '.rec/claude/accounts/org-code-one/config'), join(home, '.rec/claude/accounts/dev-2/config')])
  assert.deepEqual(await agent.suppliers[1]?.check?.({}), { version: '2.1.360' })
  assert.deepEqual(agent.suppliers[1]?.signIn, [command, 'login', '--org', 'code-two'])
  // Nothing was started without an organization, and nothing was asked of the account but where it is.
  assert.deepEqual(calls().filter(call => !/^--org code-\w+ cli |^status --check --json$/u.test(call)), [])
  const elsewhere = join(home, 'elsewhere')
  copyFileSync(command, elsewhere)
  user.change({ suppliers, place: { command: elsewhere } })
  assert.deepEqual(agent.suppliers[0]?.command, lineOf('code-one', elsewhere))
  user.change({ suppliers, place: { command: join(home, 'missing') } })
  assert.deepEqual(agent.suppliers.map(({ fault }) => fault === undefined), [false, false, false])
})

test('an organization is read where reclaude has it, whatever folder is written', { timeout: 40_000 }, async () => {
  const { home, command, has, keeps } = fakeReclaude()
  has([{ org_id: 'code-one', device_id: 'dev-new' }])
  const [old, actual] = [keeps('dev-old', 'code-one'), keeps('dev-new', 'code-one')]
  const { agent } = running({ suppliers: [organization('one', old), { ...organization('one', '~/none'), id: 'two' }], place: { command } })
  const changed = vi.fn()
  onTestFinished(agent.followSuppliers?.(changed) ?? (() => {}))
  const before = agent.suppliers[0]
  // It was not told yet where it is, so a conversation that is started then would be looked for in the wrong place.
  assert.deepEqual(await before?.refusalIn?.(home), { obstacle: 'organization-moved' })
  assert.ok(changed.mock.calls.length > 0)
  const directory = actual.replace('~', home)
  assert.deepEqual([placeOf(agent), placeOf(agent, 1)], [directory, directory])
  assert.equal(await agent.suppliers[0]?.refusalIn?.(home), undefined)
  assert.deepEqual(await agent.suppliers[0]?.check?.({}), { version: '2.1.360' })
})

test('an organization that is not there, or may no longer be used, tells why and starts nothing', { timeout: 40_000 }, async () => {
  const { home, command, has, keeps, calls } = fakeReclaude()
  has([{ org_id: 'code-out', device_id: 'dev-1', revoked: true }])
  keeps('dev-1', 'code-out')
  const { agent } = running({ suppliers: [organization('out', '~/folders'), organization('none', '~/folders')], place: { command } })
  assert.deepEqual(await Promise.all(agent.suppliers.map(async supplier => supplier.check?.({}))), [
    { problem: 'organization-revoked' }, { problem: 'organization-unknown' },
  ])
  assert.deepEqual(await agent.suppliers[0]?.refusalIn?.(home), {
    obstacle: 'organization-revoked', signIn: `${command} login --org code-out`,
  })
  // Its conversations are still read where they are.
  assert.equal(placeOf(agent), join(home, '.rec/claude/accounts/dev-1/config'))
  assert.deepEqual([...new Set(calls())], ['status --check --json'])
  const old = fakeReclaude()
  old.explains('Usage: reclaude [options]')
  const { agent: outdated } = running({ suppliers: [organization('one', old.keeps('org-code-one', 'code-one'))], place: { command: old.command } })
  assert.deepEqual(await outdated.suppliers[0]?.check?.({}), { problem: 'command-outdated' })
  assert.deepEqual(await outdated.suppliers[0]?.refusalIn?.(home), { obstacle: 'command-outdated' })
})

test('an organization that is not said to be anywhere is tried in the folder that is written', { timeout: 40_000 }, async () => {
  const { home, command, keeps } = fakeReclaude()
  const { agent } = running({ suppliers: [organization('one', keeps('mine', 'code-one'))], place: { command } })
  assert.equal(await agent.suppliers[0]?.refusalIn?.(home), undefined)
  assert.deepEqual(await agent.suppliers[0]?.check?.({}), { version: '2.1.360' })
})

test('the models are asked of an organization that works, and of nothing while there is none', { timeout: 40_000 }, async () => {
  const { command, has, keeps, calls } = fakeReclaude()
  has([{ org_id: 'code-one', device_id: 'dev-1' }])
  const { agent, user } = running({ place: { command } })
  assert.deepEqual([agent.listedModels, calls()], [[], []])
  user.change({ suppliers: [organization('one', keeps('dev-1', 'code-one'))], place: { command } })
  await agent.suppliers[0]?.check?.({})
  await vi.waitFor(() => { assert.equal(agent.listedModels?.length, 1) }, 10_000)
  assert.deepEqual(agent.listedModels, [{
    id: 'claude-opus-7', label: 'Opus 7', description: 'Newer', strengths: ['low', 'high'].map(level => ({ id: level, label: level, description: '' })),
  }])
  await agent.suppliers[0]?.check?.({})
  assert.equal(calls().filter(call => call.includes('stream-json')).length, 1)
})

test('neither a warning nor an id tells which organization it is', () => {
  const { home, command } = fakeReclaude()
  running({ suppliers: [organization('one', join(home, 'org-code-one'))], place: { command } }).agent.suppliers.forEach(({ fault }) => {
    assert.ok(fault !== undefined && !fault.includes('code-one'))
  })
  assert.ok(warnings.length > 0 && !JSON.stringify(warnings).includes('code-one'))
})
