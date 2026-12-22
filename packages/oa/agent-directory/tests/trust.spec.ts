/** No agent that runs what a directory brings starts there before the user trusts it. */
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { DirectoryReport } from '@openatelier/agent-contracts/host'
import type { OperationId, SupplierId } from '@openatelier/agent-contracts/public'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { DirectoryHost } from '../src/directory.ts'
import { IndexStore } from '../src/index-store.ts'
import { Catalog } from '../src/remote.ts'
import { isTrusted } from '../src/trust.ts'
import { hostId, provider, roster } from './provider.ts'
import { memoryExtensions } from './support/extensions.ts'
import { trustAsShown } from './support/trust.ts'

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
/** Directories the agent takes files from. */
let layers: string[]
const reported = (): DirectoryReport => ({ trusted: own, runs, plugins, widens: [], unreadable: [], layers })

async function start(inspectDirectory: () => Promise<DirectoryReport> = () => Promise.resolve(reported())) {
  host = new DirectoryHost(await IndexStore.open(join(root, 'desktop'), hostId), roster, 500, vi.fn(), memoryExtensions().extensions)
  ctx = new Context()
  catalog = new Catalog(ctx, host)
  host.register({ ...fake.adapter, inspectDirectory })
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
const trust = (cwd: string) => trustAsShown(catalog, asked(cwd), live)
const create = (cwd: string, name: string) => host.create({ ...fake.input, cwd, operationId: brandString<OperationId>(name) }, live)

beforeEach(async (context) => {
  ({ root } = isolation(context))
  work = realpathSync(root)
  own = []
  layers = []
  fake = provider()
  fake.adapter.create.mockImplementation(({ input, proposedId }) => Promise.resolve({ ...fake.session(proposedId), cwd: input.cwd }))
  await start()
})
afterEach(stop)

it('refuses to start in an untrusted directory without asking the provider, and starts once it is trusted', async () => {
  const cwd = directory('repo')
  expect(await catalog.trust(asked(cwd), live)).toEqual({
    trusted: false, runs, plugins, widens: [], unreadable: [],
    shown: { agentId: fake.input.agentId, layers: [], id: expect.any(String) as string },
  })
  await expect(create(cwd, 'first')).rejects.toMatchObject({ code: 'oa/untrusted' })
  expect(fake.adapter.create).not.toHaveBeenCalled()
  await trust(cwd)
  await trust(cwd)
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
  await trust(cwd)
  await stop()
  await start()
  const trusted = await Promise.all([cwd, inside, beside, link, work].map(async path => (await catalog.trust(asked(path), live)).trusted))
  expect(trusted).toEqual([true, true, false, false, false])
})

it('asks the same trust for further directories, and never gives away the home directory', async () => {
  const cwd = directory('repo')
  const more = directory('more')
  symlinkSync(more, join(cwd, 'link'))
  await trust(cwd)
  const withMore = (path: string, name: string) => (
    host.create({ ...fake.input, cwd, directories: [path], operationId: brandString<OperationId>(name) }, live)
  )
  await expect(withMore(join(cwd, 'link'), 'untrusted')).rejects.toMatchObject({ code: 'oa/untrusted' })
  await trust(more)
  await withMore(join(cwd, 'link'), 'trusted')
  expect(fake.adapter.create.mock.lastCall?.[0].input.directories).toEqual([more])
  own = ['/', homedir()]
  for (const path of ['/', homedir(), 'relative']) await expect(withMore(path, `refused ${path}`)).rejects.toMatchObject({ code: 'oa/invalid' })
})

it('asks again once the agent would take files from another directory above, and not when it takes fewer', async () => {
  const above = directory('team')
  const cwd = directory('team/repo')
  const inside = directory('team/repo/app')
  const trusted = async (path: string) => (await catalog.trust(asked(path), live)).trusted
  layers = [cwd]
  expect(await trusted(cwd)).toBe(false)
  await trust(cwd)
  layers = [cwd, inside]
  expect(await Promise.all([cwd, inside].map(trusted))).toEqual([true, true])
  // The directory above became a repository with settings of its own.
  layers = [above, cwd]
  await expect(create(cwd, 'first')).rejects.toMatchObject({ code: 'oa/untrusted' })
  expect(await Promise.all([cwd, inside].map(trusted))).toEqual([false, false])
  await trust(cwd)
  await expect(create(cwd, 'first')).resolves.toMatchObject({ hostId })
  for (const now of [[cwd], [], [above, cwd]]) {
    layers = now
    expect(await trusted(cwd)).toBe(true)
  }
  await stop()
  await start()
  expect(await trusted(cwd)).toBe(true)
})

it('trusts what the card the user decided on showed, whichever was opened last and whether or not the Host was started anew', async () => {
  const above = directory('team')
  const cwd = directory('team/repo')
  layers = [cwd]
  const { shown } = await catalog.trust(asked(cwd), live)
  layers = [above, cwd]
  await catalog.trust(asked(cwd), live)
  await expect(catalog.trustDirectory({ hostId, cwd, shown }, live)).rejects.toMatchObject({ code: 'oa/stale' })
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: false })
  // A Host started anew knows no answer of before.
  layers = [cwd]
  const kept = (await catalog.trust(asked(cwd), live)).shown
  await stop()
  await start()
  await expect(catalog.trustDirectory({ hostId, cwd, shown: kept }, live)).rejects.toMatchObject({ code: 'oa/stale' })
  // It is gone when the user decides, and comes back later.
  await trust(cwd)
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: true })
  layers = [above, cwd]
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: false })
})

it('trusts the directory for every agent, and the ones above it only for the agent they were shown for', async () => {
  const above = directory('team')
  const cwd = directory('team/repo')
  const other = provider('other')
  let otherLayers = [cwd]
  host.register({ ...other.adapter, inspectDirectory: () => Promise.resolve({ ...reported(), layers: otherLayers }) })
  const ofOther = { ...asked(cwd), agentId: other.input.agentId }
  layers = [above, cwd]
  await trust(cwd)
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: true })
  expect(await catalog.trust(ofOther, live)).toMatchObject({ trusted: true })
  otherLayers = [above, cwd]
  expect(await catalog.trust(ofOther, live)).toMatchObject({ trusted: false, shown: { agentId: ofOther.agentId, layers: [above, cwd] } })
  await trustAsShown(catalog, ofOther, live)
  expect(await catalog.trust(ofOther, live)).toMatchObject({ trusted: true })
  await expect(catalog.trustDirectory({ hostId, cwd, shown: { agentId: provider('changed').input.agentId, layers: [], id: '' } }, live))
    .rejects.toMatchObject({ code: 'oa/not-found' })
  // Only an answer of the Host is taken, for the agent and the directory it was about, once, and nothing more than it found.
  otherLayers = [above, cwd]
  const answer = (await catalog.trust(ofOther, live)).shown
  const forged = [
    { ...answer, agentId: fake.input.agentId }, { ...answer, id: 'made-up' }, { ...answer, layers: [...answer.layers, work] },
  ]
  for (const shown of forged.slice(0, 2)) {
    await expect(catalog.trustDirectory({ hostId, cwd, shown }, live)).rejects.toMatchObject({ code: 'oa/stale' })
  }
  const next = (await catalog.trust(ofOther, live)).shown
  layers = [work, cwd]
  await catalog.trustDirectory({ hostId, cwd, shown: { ...next, layers: [...next.layers, work] } }, live)
  await expect(catalog.trustDirectory({ hostId, cwd, shown: next }, live)).rejects.toMatchObject({ code: 'oa/stale' })
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: false })
})

it('asks again for a directory trusted before the ones above it were kept, once there is something in them', async () => {
  const above = directory('team')
  const cwd = directory('team/repo')
  await trust(cwd)
  await stop()
  const index = join(root, 'desktop/oa/contract/index.json')
  const { trustedLayers, ...before } = JSON.parse(readFileSync(index, 'utf8')) as { trustedLayers: unknown[]; trusted: string[] }
  expect([before.trusted, trustedLayers]).toEqual([[cwd], [{ directory: cwd, agentId: fake.input.agentId, layers: [] }]])
  writeFileSync(index, JSON.stringify(before))
  await start()
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: true })
  layers = [above]
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: false })
})

it('takes over what the user trusted in the agent itself', async () => {
  const cwd = directory('repo')
  own = [cwd]
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: true })
  await expect(create(cwd, 'own')).resolves.toMatchObject({ hostId })
  // It does not tell what it knew of the directories above.
  layers = [work, cwd]
  expect(await catalog.trust(asked(cwd), live)).toMatchObject({ trusted: false })
})

it('needs no trust for an agent that runs nothing a directory brings, and trusts nothing on its word', async () => {
  const other = provider('other')
  host.register(other.adapter)
  const query = { ...asked(directory('repo')), agentId: other.input.agentId }
  await catalog.trustDirectory({ hostId, cwd: query.cwd, shown: { agentId: other.input.agentId, layers: [], id: '' } }, live)
  expect(await catalog.trust(asked(query.cwd), live)).toMatchObject({ trusted: false })
  expect(await catalog.trust(query, live)).toMatchObject({ trusted: true, runs: [], shown: { layers: [] } })
})

it('refuses what is no directory of this Host, and agents it does not offer', async () => {
  const file = join(work, 'file')
  writeFileSync(file, '')
  for (const cwd of [file, join(work, 'missing'), 'relative']) {
    await expect(catalog.trust(asked(cwd), live)).rejects.toMatchObject({ code: 'oa/invalid' })
    await expect(catalog.trustDirectory({ hostId, cwd, shown: { agentId: fake.input.agentId, layers: [], id: 'x' } }, live)).rejects.toMatchObject({ code: 'oa/invalid' })
  }
  const unknown = provider('changed')
  await expect(catalog.trust({ ...asked(work), agentId: unknown.input.agentId }, live)).rejects.toMatchObject({ code: 'oa/not-found' })
})

it('does not spread trust from the home directory or the root', () => {
  vi.stubEnv('HOME', '/Users/me')
  try {
    const trusts = (path: string, ...trusted: string[]) => isTrusted(path, [], trusted.map(known => ({ directory: known, layers: [] })))
    expect(trusts('/Users/me', '/Users/me')).toBe(true)
    expect(trusts('/Users/me/Downloads/repo', '/Users/me', '/')).toBe(false)
    expect(trusts('/Users/me/code/repo', '/Users/me/code')).toBe(true)
    expect(trusts('/Users/me/code-2', '/Users/me/code')).toBe(false)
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
  await trust(cwd)
  await expect(host.commands(asked(link), live)).resolves.toEqual([])
  expect(commands).toHaveBeenCalledExactlyOnceWith({ ...asked(cwd), pluginIds: [] }, expect.anything())
})

it('asks about the directory for the connection the Session runs on, the default one when none is chosen', async () => {
  const cwd = directory('repo')
  own = [cwd]
  const inspectDirectory = vi.fn(() => Promise.resolve(reported()))
  await stop()
  await start(inspectDirectory)
  await catalog.trust({ ...asked(cwd), supplierId: brandString<SupplierId>('work') }, live)
  await create(cwd, 'one')
  expect(inspectDirectory.mock.calls.map(call => (call as unknown[])[1])).toEqual(['work', 'official'])
})
