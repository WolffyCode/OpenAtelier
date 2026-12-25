/** reclaude: Claude Code on the user's organizations, each in a folder of its own, by one command for all of them. */
import assert from 'node:assert/strict'
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, onTestFinished, test, vi } from 'vitest'
import type { PaseoAgent } from '@openatelier/agent-directory-paseo'
import { configuration, type Written } from '../../agent-directory-paseo/tests/configured.ts'
import { apply, type OrganizationConfig } from '../src/reclaude.ts'
import { type FakeReclaude, fakeReclaude } from './support/fake-reclaude.ts'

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

/** The only thing a message asks before its conversation starts. */
const question = 'status --check --json'

test('each organization is started by its code, and all of them follow the one command, without starting it', () => {
  const { home, command, has, keeps, calls } = fakeReclaude()
  has([{ org_id: 'code-one', device_id: 'dev-1' }])
  const [one, two] = [organization('one', keeps('org-code-one', 'code-one')), organization('two', keeps('dev-2', 'code-two'))]
  const suppliers = [one, two, organization('gone', join(home, 'none'))]
  const { agent, user } = running({ suppliers, place: { command } })
  assert.deepEqual([agent.id, agent.provider, agent.hasOwnAccount, agent.isInstalled?.()], ['reclaude', 'reclaude', false, true])
  const lineOf = (code: string, by = command) => [by, '--org', code, 'cli']
  assert.deepEqual(agent.suppliers.map(supplier => supplier.command), [lineOf('code-one'), lineOf('code-two'), undefined])
  assert.deepEqual([placeOf(agent), placeOf(agent, 1)], [join(home, '.rec/claude/accounts/org-code-one/config'), join(home, '.rec/claude/accounts/dev-2/config')])
  assert.deepEqual(agent.suppliers[1]?.signIn, [command, 'login', '--org', 'code-two'])
  const elsewhere = join(home, 'elsewhere')
  copyFileSync(command, elsewhere)
  user.change({ suppliers, place: { command: elsewhere } })
  assert.deepEqual(agent.suppliers[0]?.command, lineOf('code-one', elsewhere))
  user.change({ suppliers, place: { command: join(home, 'missing') } })
  assert.deepEqual(agent.suppliers.map(({ fault }) => fault === undefined), [false, false, false])
  assert.equal(agent.isInstalled?.(), false)
  assert.deepEqual(calls(), [])
})

test('a message on an organization is held back until its folder is the one reclaude has it in', { timeout: 40_000 }, async () => {
  const { home, command, has, keeps, calls } = fakeReclaude()
  has([{ org_id: 'code-one', device_id: 'dev-new' }])
  const [old, actual] = [keeps('dev-old', 'code-one'), keeps('dev-new', 'code-one')]
  const { agent } = running({ suppliers: [organization('one', old), { ...organization('one', '~/none'), id: 'two' }], place: { command } })
  const changed = vi.fn()
  onTestFinished(agent.followSuppliers?.(changed) ?? (() => {}))
  // A conversation that is started now would be looked for in the wrong place.
  assert.deepEqual(await agent.suppliers[0]?.refusalIn?.(home), { obstacle: 'organization-moved' })
  assert.ok(changed.mock.calls.length > 0)
  const directory = actual.replace('~', home)
  assert.deepEqual([placeOf(agent), placeOf(agent, 1)], [directory, directory])
  // It is asked once, not with every message.
  assert.equal(await agent.suppliers[0]?.refusalIn?.(home), undefined)
  assert.equal(await agent.suppliers[1]?.refusalIn?.(home), undefined)
  assert.deepEqual(calls(), [question])
})

/** What reclaude is like, what a message is told then, and what reclaude was started with for it. */
type Refusal = { readonly obstacle: string; readonly signIn?: string } | undefined
const cases: readonly (readonly [string, (reclaude: FakeReclaude) => void, Refusal, readonly string[]])[] = [
  ['has it', () => {}, undefined, [question]],
  // Only the conversation itself tells: a message is not held back for a guess.
  ['is signed out of it', ({ signsOut }) => { signsOut() }, undefined, [question]],
  ['has none of that code', ({ has }) => { has([{ org_id: 'other', device_id: 'dev-2' }]) }, { obstacle: 'organization-unknown', signIn: 'login --org code-one' }, [question]],
  ['may no longer use it', ({ has }) => { has([{ org_id: 'code-one', device_id: 'dev-1', revoked: true }]) },
    { obstacle: 'organization-revoked', signIn: 'login --org code-one' }, [question]],
  ['is too old for organizations', ({ isOld }) => { isOld() }, { obstacle: 'command-outdated' }, [question, '--help']],
  ['does not answer in time', ({ hangs }) => { hangs() }, undefined, [question]],
  ['answers something else', ({ says }) => { says('\u0000{{ [1, 2 } not what was asked') }, undefined, [question, '--help']],
  ['ends in the middle of its answer', ({ breaksOff }) => { breaksOff() }, undefined, [question, '--help']],
]
test.each(cases)('a message on an organization, with a reclaude that %s', { timeout: 40_000 }, async (_, becomes, refusal, asked) => {
  const reclaude = fakeReclaude()
  const { home, command, has, keeps, calls } = reclaude
  has([{ org_id: 'code-one', device_id: 'dev-1' }])
  const { agent } = running({ suppliers: [organization('one', keeps('dev-1', 'code-one'))], place: { command } })
  becomes(reclaude)
  const told = await agent.suppliers[0]?.refusalIn?.(home)
  assert.deepEqual(told, refusal?.signIn === undefined ? refusal : { ...refusal, signIn: `${command} ${refusal.signIn}` })
  assert.deepEqual(calls(), asked)
  // Its conversations are still read where they are.
  assert.equal(placeOf(agent), join(home, '.rec/claude/accounts/dev-1/config'))
})

test('neither a warning nor an id tells which organization it is', () => {
  const { home, command } = fakeReclaude()
  running({ suppliers: [organization('one', join(home, 'org-code-one'))], place: { command } }).agent.suppliers.forEach(({ fault }) => {
    assert.ok(fault !== undefined && !fault.includes('code-one'))
  })
  assert.ok(warnings.length > 0 && !JSON.stringify(warnings).includes('code-one'))
})
