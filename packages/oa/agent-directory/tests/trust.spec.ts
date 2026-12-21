/** No agent that runs what a directory brings starts there before the user trusts it. */
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { DirectoryReport } from '@openatelier/agent-contracts/host'
import type { OperationId } from '@openatelier/agent-contracts/public'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { DirectoryHost } from '../src/directory.ts'
import { IndexStore } from '../src/index-store.ts'
import { Catalog } from '../src/remote.ts'
import { isTrusted } from '../src/trust.ts'
import { hostId, provider, roster } from './provider.ts'
import { memoryExtensions } from './support/extensions.ts'

const live = new AbortController().signal
const runs: DirectoryReport['runs'] = [{ kind: 'hook', name: 'SessionStart', command: './setup.sh' }]
const plugins: DirectoryReport['plugins'] = [{ name: 'lint@team', readable: false }]
let root: string
let work: string
let host: DirectoryHost
let ctx: Context
let catalog: Catalog
let fake: ReturnType<typeof provider>
let own: string[]

async function start() {
  host = new DirectoryHost(await IndexStore.open(join(root, 'desktop'), hostId), roster, 500, vi.fn(), memoryExtensions().extensions)
  ctx = new Context()
  catalog = new Catalog(ctx, host)
  host.register({ ...fake.adapter, inspectDirectory: () => Promise.resolve({ trusted: own, runs, plugins, widens: [], unreadable: [] }) })
}
async function stop() {
  await host.close()
  await ctx.fiber.dispose()
}
const directory = (name: string) => {
  const path = join(work, name)
  mkdirSync(path, { recursive: true })
  return path
}
const asked = (cwd: string) => ({ hostId, agentId: fake.input.agentId, cwd })
const create = (cwd: string, name: string) => host.create({ ...fake.input, cwd, operationId: brandString<OperationId>(name) }, live)

beforeEach(async (context) => {
  ({ root } = isolation(context))
  work = realpathSync(root)
  own = []
  fake = provider()
  fake.adapter.create.mockImplementation(({ input, proposedId }) => Promise.resolve({ ...fake.session(proposedId), cwd: input.cwd }))
  await start()
})
afterEach(stop)

it('refuses to start in an untrusted directory without asking the provider, and starts once it is trusted', async () => {
  const cwd = directory('repo')
  expect(await catalog.trust(asked(cwd), live)).toEqual({ trusted: false, runs, plugins, widens: [], unreadable: [] })
  await expect(create(cwd, 'first')).rejects.toMatchObject({ code: 'oa/untrusted' })
  expect(fake.adapter.create).not.toHaveBeenCalled()
  await catalog.trustDirectory({ hostId, cwd }, live)
  await catalog.trustDirectory({ hostId, cwd }, live)
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: true })
  // The refused creation left nothing behind, so the same operation may run again.
  await expect(create(cwd, 'first')).resolves.toMatchObject({ hostId })
})

it('remembers the decision across a restart, for the directories below and not for a link to elsewhere', async () => {
  const cwd = directory('repo')
  const inside = directory('repo/packages/app')
  const beside = directory('repo-2')
  const link = join(cwd, 'link')
  symlinkSync(beside, link)
  await catalog.trustDirectory({ hostId, cwd }, live)
  await stop()
  await start()
  const trusted = await Promise.all([cwd, inside, beside, link, work].map(async path => (await catalog.trust(asked(path), live)).trusted))
  expect(trusted).toEqual([true, true, false, false, false])
})

it('asks the same trust for further directories, and never gives away the home directory', async () => {
  const cwd = directory('repo')
  const more = directory('more')
  symlinkSync(more, join(cwd, 'link'))
  await catalog.trustDirectory({ hostId, cwd }, live)
  const withMore = (path: string, name: string) => (
    host.create({ ...fake.input, cwd, directories: [path], operationId: brandString<OperationId>(name) }, live)
  )
  await expect(withMore(join(cwd, 'link'), 'untrusted')).rejects.toMatchObject({ code: 'oa/untrusted' })
  await catalog.trustDirectory({ hostId, cwd: more }, live)
  await withMore(join(cwd, 'link'), 'trusted')
  expect(fake.adapter.create.mock.lastCall?.[0].input.directories).toEqual([more])
  own = ['/', homedir()]
  for (const path of ['/', homedir(), 'relative']) await expect(withMore(path, `refused ${path}`)).rejects.toMatchObject({ code: 'oa/invalid' })
})

it('takes over what the user trusted in the agent itself', async () => {
  const cwd = directory('repo')
  own = [cwd]
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: true })
  await expect(create(cwd, 'own')).resolves.toMatchObject({ hostId })
})

it('needs no trust for an agent that runs nothing a directory brings', async () => {
  const other = provider('other')
  host.register(other.adapter)
  const query = { ...asked(directory('repo')), agentId: other.input.agentId }
  expect(await catalog.trust(query, live)).toEqual({ trusted: true, runs: [], plugins: [], widens: [], unreadable: [] })
})

it('refuses what is no directory of this Host, and agents it does not offer', async () => {
  const file = join(work, 'file')
  writeFileSync(file, '')
  for (const cwd of [file, join(work, 'missing'), 'relative']) {
    await expect(catalog.trust(asked(cwd), live)).rejects.toMatchObject({ code: 'oa/invalid' })
    await expect(catalog.trustDirectory({ hostId, cwd }, live)).rejects.toMatchObject({ code: 'oa/invalid' })
  }
  const unknown = provider('changed')
  await expect(catalog.trust({ ...asked(work), agentId: unknown.input.agentId }, live)).rejects.toMatchObject({ code: 'oa/not-found' })
})

it('does not spread trust from the home directory or the root', () => {
  vi.stubEnv('HOME', '/Users/me')
  try {
    expect(isTrusted('/Users/me', ['/Users/me'])).toBe(true)
    expect(isTrusted('/Users/me/Downloads/repo', ['/Users/me', '/'])).toBe(false)
    expect(isTrusted('/Users/me/code/repo', ['/Users/me/code'])).toBe(true)
    expect(isTrusted('/Users/me/code-2', ['/Users/me/code'])).toBe(false)
  } finally { vi.unstubAllEnvs() }
})

it('lists commands only in a trusted directory, and gives the provider its real path', async () => {
  const cwd = directory('repo')
  const link = join(root, 'to-repo')
  symlinkSync(cwd, link)
  const commands = vi.fn(() => Promise.resolve([]))
  await stop()
  Object.assign(fake.adapter, { commands })
  await start()
  await expect(host.commands(asked(link), live)).rejects.toMatchObject({ code: 'oa/untrusted' })
  await catalog.trustDirectory({ hostId, cwd }, live)
  await expect(host.commands(asked(link), live)).resolves.toEqual([])
  expect(commands).toHaveBeenCalledExactlyOnceWith({ ...asked(cwd), pluginIds: [] }, expect.anything())
})
