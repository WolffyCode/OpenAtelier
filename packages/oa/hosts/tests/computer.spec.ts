/** What the Host tells of its computer, and that its diagnostics quote nothing. */
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { expect, it, onTestFinished, vi } from 'vitest'
import { computerName, LocalHostComputer } from '../src/computer.ts'
import { recentErrors } from '../src/recent-errors.ts'

function mount() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  vi.stubEnv('DSH_USER_AGENT_VERSION', '1.2.3')
  vi.stubEnv('OA_CHANNEL', 'dev')
  onTestFinished(() => { vi.unstubAllEnvs() })
  return { ctx, computer: new LocalHostComputer(ctx, join(tmpdir(), 'oa-data')) }
}

it('names the computer without the suffix of the network', async () => {
  const name = await computerName()
  expect(name).not.toBe('')
  expect(name).not.toMatch(/\.local$/iu)
})

it('tells its system, memory, version and folders, reading them once', async () => {
  const { computer } = mount()
  const facts = await computer.describe()
  expect(facts).toMatchObject({ version: '1.2.3', dataFolder: join(tmpdir(), 'oa-data'), homeFolder: homedir() })
  expect(facts.system).not.toBe('')
  expect(facts.memoryBytes).toBeGreaterThan(0)
  expect(await computer.describe()).toBe(facts)
})

it('tells recent errors by plugin, code and place, and quotes no message, key, name or home', async () => {
  const { ctx, computer } = mount()
  const secret = 'sk-1234567890'
  ctx.logger('relay').error(new HarnessError(`refused ${secret} for "my private question"\n    at fake (/etc/${secret}.ts:1:1)`, 'RELAY_REFUSED'))
  ctx.logger('chat').warn(`answer: ${secret}`, new TypeError(`cannot read ${homedir()}/notes.txt`))
  ctx.logger('chat').info('nothing to tell')
  ctx.logger('chat').warn('a warning in words')
  const text = await computer.diagnostics()
  const errors = text.split('\n').filter(line => line.startsWith('  '))
  expect(errors).toHaveLength(2)
  expect(errors[0]).toMatch(/ error relay RELAY_REFUSED \S*hosts\/tests\/computer\.spec\.ts:\d+$/u)
  expect(errors[1]).toMatch(/ warn chat TypeError \S*hosts\/tests\/computer\.spec\.ts:\d+$/u)
  expect(text).toContain('Host: OpenAtelier 1.2.3, dev')
  for (const kept of [secret, 'private question', 'notes.txt', homedir(), userInfo().username, hostname(), await computerName()]) {
    expect(text).not.toContain(kept)
  }
})

it('says that there were no errors, and takes no sentence for a code', async () => {
  const { computer } = mount()
  expect(await computer.diagnostics()).toMatch(/Recent errors: none$/u)
  const error = Object.assign(new Error('x'), { code: 'the user typed this' })
  const [line] = recentErrors([{ sn: 1, ts: 0, type: 'error', level: 0, name: 'chat', args: [error] }], homedir())
  expect(line).toMatch(/^1970-01-01T00:00:00\.000Z error chat Error /u)
})
