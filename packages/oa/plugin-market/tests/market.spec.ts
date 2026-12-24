/** The market from a window's side: what it installs, updates, removes and refuses, and what is left when that fails. */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { PluginMarket } from '../src/host/market.ts'
import { PluginRecords } from '../src/host/records.ts'
import type { MarketFrame, MarketPlugin, MarketState } from '../src/types.ts'
import { BROKEN, FakePackageManager } from './package-manager.ts'
import {
  entryOf, fileServer, manifestOf, packageFile, publish, releaseOf, scratchFolder, signatureOver, signingKey, type PackageParts,
} from './packages.ts'

async function openMarket() {
  const server = await fileServer()
  const key = signingKey()
  const folder = scratchFolder()
  const root = join(folder, 'market')
  const profile = join(folder, 'profile')
  const manager = new FakePackageManager(profile)
  const trash = vi.fn(async (path: string) => {
    await rename(path, join(folder, 'trashed'))
    return true
  })
  let clock = 0
  const start = async (): Promise<PluginMarket> => {
    const market = new PluginMarket({
      root, profile, manager, records: await PluginRecords.open(join(root, 'installed.json')), official: { url: `${server.address}index.json`, keys: [key.publicKey] },
      stallTimeoutMs: 5000, now: () => (clock += 1), log: () => {}, trash,
    })
    onTestFinished(() => { market.close() })
    await market.start()
    return market
  }
  let sequence = 0
  const offer = (...plugins: readonly unknown[]): void => { publish(server, 'index.json', { sequence: (sequence += 1), plugins }, key.privateKey) }
  const save = (parts: PackageParts, content = packageFile(parts)): string => {
    const path = join(folder, `${parts.name.replace('/', '_')}-${parts.version ?? '1.0.0'}.tgz`)
    writeFileSync(path, content)
    return path
  }
  return { server, key, folder, root, manager, trash, start, offer, save, market: await start() }
}

/** The state as a window that just opened gets it. */
async function stateOf(market: PluginMarket): Promise<MarketState> {
  const ending = new AbortController()
  for await (const frame of market.follow(ending.signal)) {
    ending.abort()
    if (frame.type === 'baseline') return frame.value
  }
  throw new TypeError('The market gave no state')
}

async function pluginOf(market: PluginMarket, id: string): Promise<MarketPlugin | undefined> {
  return (await stateOf(market)).plugins.find(plugin => plugin.id === id)
}

/** Wait until nothing waits or runs any more. */
async function settled(market: PluginMarket): Promise<MarketState> {
  return vi.waitFor(async () => {
    const state = await stateOf(market)
    expect(state.jobs.filter(({ phase }) => phase !== 'failed')).toEqual([])
    return state
  }, { interval: 5 })
}

async function installNotes(opened: Awaited<ReturnType<typeof openMarket>>): Promise<void> {
  const { market, offer, server } = opened
  offer(entryOf('notes', [releaseOf(server, { name: 'notes' })]))
  await market.check(0)
  market.install('notes')
  await settled(market)
}

it('installs an official plugin of the list', async () => {
  const opened = await openMarket()
  await installNotes(opened)
  const state = await stateOf(opened.market)
  expect(state.plugins).toMatchObject([{ id: 'notes', origin: 'official', installed: { version: '1.0.0', isEnabled: true } }])
  expect(state.jobs).toEqual([])
  expect(state.lastDone).toMatchObject({ sequence: 1, id: 'notes', kind: 'install', version: '1.0.0' })
})

it('installs nothing of a package that is not the one the list names', async () => {
  const { market, offer, server, manager } = await openMarket()
  offer(entryOf('notes', [{ ...releaseOf(server, { name: 'notes' }), sha256: 'b'.repeat(64) }]), entryOf('clock', [releaseOf(server, { name: 'clock' }, packageFile({ name: 'other' }))]))
  await market.check(0)
  market.install('notes')
  market.install('clock')
  const { jobs, plugins } = await settled(market)
  expect(jobs.map(({ id, failure }) => [id, failure])).toEqual([['notes', 'mismatch'], ['clock', 'mismatch']])
  expect(plugins.some(({ installed }) => installed !== undefined)).toBe(false)
  expect(manager.asked).toEqual([])
})

it('updates, and never shows the plugin as gone or as somebody else’s meanwhile', async () => {
  const opened = await openMarket()
  await installNotes(opened)
  const { market, offer, server, root } = opened
  offer(entryOf('notes', [releaseOf(server, { name: 'notes', version: '1.1.0' }), releaseOf(server, { name: 'notes' })]))
  await market.check(0)
  expect((await pluginOf(market, 'notes'))?.installed).toMatchObject({ version: '1.0.0', update: '1.1.0' })
  const frames: MarketFrame[] = []
  const following = new AbortController()
  const reading = (async () => { for await (const frame of market.follow(following.signal)) frames.push(frame) })()
  market.install('notes')
  // What the package manager tells in the middle of the update.
  await market.refresh()
  await settled(market)
  following.abort()
  await reading
  const seen = frames.flatMap(({ value }) => value.plugins ?? [])
  expect(seen.every(({ origin, installed }) => origin === 'official' && installed !== undefined)).toBe(true)
  expect(seen.at(-1)?.installed).toMatchObject({ version: '1.1.0' })
  expect(seen.at(-1)?.installed).not.toHaveProperty('update')
  expect(readdirSync(join(root, 'packages'))).toHaveLength(1)
})

it('puts the version from before back when the newer one breaks, when it is not installed, and leaves it when the network goes', async () => {
  const opened = await openMarket()
  await installNotes(opened)
  const { market, offer, server, manager } = opened
  offer(entryOf('notes', [releaseOf(server, { name: 'notes', version: '1.1.0', files: { 'index.js': BROKEN } }), releaseOf(server, { name: 'notes' })]))
  await market.check(0)
  const attempt = async (): Promise<readonly unknown[]> => {
    market.install('notes')
    const { jobs, plugins } = await settled(market)
    return [jobs[0]?.failure, plugins[0]?.installed?.version, plugins[0]?.installed?.isEnabled, plugins[0]?.installed?.problem]
  }
  expect(await attempt()).toEqual(['broken', '1.0.0', true, undefined])
  manager.nextResult = { application: 'failed', packageResult: { exitCode: 1, output: 'no space', kind: 'disk-full' } as never }
  expect(await attempt()).toEqual(['disk-full', '1.0.0', true, undefined])
  server.isDown = true
  expect(await attempt()).toEqual(['network', '1.0.0', true, undefined])
})

it('turns off a plugin that breaks when it is first started, and tries it again when asked', async () => {
  const { market, offer, server, manager } = await openMarket()
  offer(entryOf('notes', [releaseOf(server, { name: 'notes', files: { 'index.js': BROKEN } })]))
  await market.check(0)
  market.install('notes')
  const { jobs, plugins, lastDone } = await settled(market)
  expect(jobs).toEqual([])
  expect(lastDone).toBeUndefined()
  expect(plugins[0]?.installed).toMatchObject({ isEnabled: false, problem: { kind: 'broken', message: 'it is broken' } })
  await market.setEnabled('notes', true)
  expect(manager.asked.slice(-2)).toEqual(['enable notes', 'disable notes'])
})

it('asks before the commands of a package run, and runs them only after a yes', async () => {
  const { market, offer, server, manager } = await openMarket()
  offer(entryOf('notes', [releaseOf(server, { name: 'notes', scripts: { postinstall: 'node setup.js' } })]))
  await market.check(0)
  market.install('notes')
  expect((await settled(market)).jobs).toMatchObject([{ failure: 'scripts', detail: 'node setup.js' }])
  expect(manager.asked).toEqual([])
  manager.nextResult = { application: 'failed', pendingBuilds: ['notes@1.0.0', 'stranger@2.0.0'] }
  market.retry('notes', true)
  expect((await settled(market)).jobs).toEqual([])
  expect(manager.asked).toEqual(['install notes', 'install notes with scripts'])
})

it('does one thing at a time, and goes on when one in the middle is cancelled', async () => {
  const { market, offer, server, manager } = await openMarket()
  offer(...['one', 'two', 'three'].map(name => entryOf(name, [releaseOf(server, { name })])))
  await market.check(0)
  const gate = Promise.withResolvers<undefined>()
  manager.gate = gate.promise
  for (const name of ['one', 'two', 'three']) market.install(name)
  await vi.waitFor(() => { expect(manager.asked).toEqual(['install one']) })
  expect((await stateOf(market)).jobs.map(({ phase }) => phase)).toEqual(['installing', 'queued', 'queued'])
  market.cancel('two')
  gate.resolve(undefined)
  const { plugins } = await settled(market)
  expect(plugins.map(({ id, installed }) => [id, installed !== undefined])).toEqual([['one', true], ['two', false], ['three', true]])
})

it('leaves nothing of a cancelled installation', async () => {
  const { market, offer, server, manager } = await openMarket()
  offer(entryOf('notes', [releaseOf(server, { name: 'notes' })]))
  await market.check(0)
  const gate = Promise.withResolvers<undefined>()
  manager.gate = gate.promise
  market.install('notes')
  await vi.waitFor(() => { expect(manager.asked).toEqual(['install notes']) })
  market.cancel('notes')
  gate.resolve(undefined)
  const { jobs, plugins } = await settled(market)
  expect(jobs).toEqual([])
  expect(plugins[0]?.installed).toBeUndefined()
})

it('removes a plugin and keeps what it stored unless that goes as well', async () => {
  const opened = await openMarket()
  const { market, trash } = opened
  const keep = (): void => {
    mkdirSync(market.folderOf('notes'), { recursive: true })
    writeFileSync(join(market.folderOf('notes'), 'notes.json'), '[]')
  }
  await installNotes(opened)
  keep()
  market.remove('notes', false)
  await settled(market)
  expect(existsSync(market.folderOf('notes'))).toBe(true)
  market.install('notes')
  await settled(market)
  market.remove('notes', true)
  const { lastDone } = await settled(market)
  expect(trash).toHaveBeenCalledExactlyOnceWith(market.folderOf('notes'))
  expect(lastDone).toMatchObject({ kind: 'remove', id: 'notes' })
  expect(lastDone).not.toHaveProperty('isDataLeft')
  market.install('notes')
  await settled(market)
  keep()
  trash.mockResolvedValueOnce(false)
  market.remove('notes', true)
  expect((await settled(market)).lastDone).toMatchObject({ isDataLeft: true })
})

it('says who a package from this computer is from by its signature, never by what it says', async () => {
  const { market, save, key, server, offer } = await openMarket()
  const listed = { name: 'notes' }
  offer(entryOf('notes', [releaseOf(server, listed)]))
  await market.check(0)
  const claiming = { name: 'todo', plugin: { origin: 'official', author: 'WolffyCode' } }
  expect(await market.inspect(save(claiming))).toMatchObject({ plugin: { origin: 'personal' } })
  expect(await market.inspect(save(listed, Buffer.from(server.files.get('notes-1.0.0.tgz') ?? '')))).toMatchObject({ plugin: { origin: 'official' } })
  const signed = { name: 'signed' }
  const content = packageFile(signed)
  const path = save(signed, content)
  writeFileSync(`${path}.sig`, signatureOver(content, key.privateKey))
  expect(await market.inspect(path)).toMatchObject({ plugin: { origin: 'official' } })
  writeFileSync(`${path}.sig`, signatureOver(content, signingKey().privateKey))
  expect(await market.inspect(path)).toMatchObject({ plugin: { origin: 'personal' } })
})

it('refuses what is no plugin, what takes an official name, what does not fit and what is older', async () => {
  const { market, save, folder, server, offer } = await openMarket()
  offer(entryOf('notes', [releaseOf(server, { name: 'notes' })]))
  await market.check(0)
  const refusalOf = async (parts: PackageParts): Promise<unknown> => (await market.inspect(save(parts))).refusal
  writeFileSync(join(folder, 'garbage.tgz'), 'not a package')
  expect(await market.inspect(join(folder, 'garbage.tgz'))).toEqual({ scripts: [], refusal: { kind: 'not-plugin' } })
  expect(await refusalOf({ name: 'notes', version: '9.0.0' })).toEqual({ kind: 'impostor' })
  expect(await refusalOf({ name: '@openatelier/canvas-plus' })).toEqual({ kind: 'impostor' })
  expect(await refusalOf({ name: 'later', plugin: { api: '^2.0', needsApp: '0.9.0' } })).toEqual({ kind: 'incompatible', needsApp: '0.9.0' })
  const { ticket = '' } = await market.inspect(save({ name: 'todo', version: '0.3.1' }))
  market.installInspected(ticket)
  await settled(market)
  expect(await refusalOf({ name: 'todo', version: '0.2.0' })).toEqual({ kind: 'older', installed: '0.3.1' })
  expect(() => { market.installInspected(ticket) }).toThrow('not looked into')
})

it('follows the folder of a plugin that is being made while it is turned on, and leaves the folder alone when it is taken out', async () => {
  const { market, folder, manager } = await openMarket()
  const made = join(folder, 'made')
  mkdirSync(made)
  writeFileSync(join(made, 'package.json'), JSON.stringify(manifestOf({ name: 'made' })))
  const { ticket = '' } = await market.inspect(made)
  market.installInspected(ticket)
  await settled(market)
  writeFileSync(join(made, 'package.json'), JSON.stringify(manifestOf({ name: 'made', plugin: { title: 'Renamed' } })))
  await vi.waitFor(async () => { expect(await pluginOf(market, 'made')).toMatchObject({ title: 'Renamed', origin: 'folder' }) }, { timeout: 5000 })
  expect(manager.asked.slice(-2)).toEqual(['disable made', 'enable made'])
  await market.setEnabled('made', false)
  const asked = manager.asked.length
  writeFileSync(join(made, 'package.json'), JSON.stringify(manifestOf({ name: 'made', plugin: { title: 'Again' } })))
  await vi.waitFor(async () => { expect(await pluginOf(market, 'made')).toMatchObject({ title: 'Again' }) }, { timeout: 5000 })
  expect(manager.asked).toHaveLength(asked)
  market.remove('made', false)
  await settled(market)
  expect(existsSync(join(made, 'package.json'))).toBe(true)
})

it('turns off at the start what broke while the application was away', async () => {
  const opened = await openMarket()
  await installNotes(opened)
  opened.market.close()
  opened.manager.spoil('notes')
  const again = await opened.start()
  expect((await pluginOf(again, 'notes'))?.installed).toMatchObject({ isEnabled: false, problem: { kind: 'broken' } })
})

it('turns off a plugin whose part in a browser does not start', async () => {
  const opened = await openMarket()
  await installNotes(opened)
  await opened.market.reportBroken('notes', 'cannot draw')
  await opened.market.reportBroken('unknown', 'cannot draw')
  expect((await pluginOf(opened.market, 'notes'))?.installed).toMatchObject({ isEnabled: false, problem: { kind: 'broken', message: 'cannot draw' } })
  expect(opened.manager.asked.slice(1)).toEqual(['disable notes'])
})

it('keeps the added lists, and what was installed from one after it is gone', async () => {
  const { market, server, start } = await openMarket()
  publish(server, 'other.json', { sequence: 1, plugins: [entryOf('clock', [releaseOf(server, { name: 'clock' })])] })
  const url = `${server.address}other.json`
  expect(await market.addList(url)).toBe('added')
  market.install('clock')
  await settled(market)
  market.close()
  const again = await start()
  expect((await stateOf(again)).addedLists).toMatchObject([{ url, count: 1 }])
  await again.removeList(url)
  expect(await pluginOf(again, 'clock')).toMatchObject({ origin: 'personal', installed: { version: '1.0.0' } })
})
