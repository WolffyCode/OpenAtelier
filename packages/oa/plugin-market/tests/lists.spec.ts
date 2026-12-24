/** The lists plugins come from: which are used, which are not, and what stays when they are out of reach. */
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Lists } from '../src/host/lists.ts'
import { entryOf, fileServer, publish, releaseOf, scratchFolder, signingKey } from './packages.ts'

const signal = new AbortController().signal

async function lists() {
  const server = await fileServer()
  const key = signingKey()
  const folder = scratchFolder()
  const official = `${server.address}index.json`
  const open = async (added: readonly string[] = []): Promise<Lists> => {
    const opened = new Lists({
      folder: join(folder, 'lists'), official: { url: official, keys: [key.publicKey] }, stallTimeoutMs: 5000, now: () => 1000, log: () => {},
    })
    await opened.restore(added)
    return opened
  }
  const publishOfficial = (sequence: number, ids: readonly string[]): void => {
    publish(server, 'index.json', { sequence, plugins: ids.map(id => entryOf(id, [releaseOf(server, { name: id })])) }, key.privateKey)
  }
  return { server, open, publishOfficial }
}

const idsOf = (opened: Lists): readonly string[] => opened.offers().map(({ plugin }) => plugin.id)

it('shows the last good list without a network', async () => {
  const { server, open, publishOfficial } = await lists()
  publishOfficial(1, ['notes'])
  const first = await open()
  await first.refresh(signal)
  expect(first.official.status).toEqual({ state: 'fresh', fetchedAt: 1000 })
  server.isDown = true
  const second = await open()
  await second.refresh(signal)
  expect(second.official.status).toEqual({ state: 'kept', fetchedAt: 1000 })
  expect(idsOf(second)).toEqual(['notes'])
})

it('says there is no list when none was ever fetched', async () => {
  const { open } = await lists()
  const opened = await open()
  await opened.refresh(signal)
  expect(opened.official.status).toEqual({ state: 'none' })
})

it('uses neither a list that was changed on the way nor an older edition', async () => {
  const { server, open, publishOfficial } = await lists()
  publishOfficial(5, ['notes'])
  const opened = await open()
  await opened.refresh(signal)
  publishOfficial(6, ['notes', 'evil'])
  server.files.set('index.json', String(server.files.get('index.json')).replace('Something', 'Anything'))
  await opened.refresh(signal)
  expect(opened.official.status.state).toBe('refused')
  publishOfficial(4, ['old'])
  await opened.refresh(signal)
  expect(opened.official.status.state).toBe('refused')
  expect(idsOf(opened)).toEqual(['notes'])
})

it('counts the plugins of an added list as personal, and leaves out those with the name of an official one', async () => {
  const { server, open, publishOfficial } = await lists()
  publishOfficial(1, ['notes'])
  const release = releaseOf(server, { name: 'clock' })
  publish(server, 'other.json', { sequence: 1, plugins: [
    entryOf('clock', [release]), entryOf('notes', [release]), entryOf('fake', [release], { title: ' NOTES ' }), entryOf('@openatelier/canvas-plus', [release]),
  ] })
  const opened = await open()
  await opened.refresh(signal)
  expect(await opened.add(`${server.address}other.json`, signal)).toBe('added')
  expect(await opened.add(`${server.address}other.json`, signal)).toBe('known')
  expect(await opened.add(`${server.address}nothing.json`, signal)).toBe('unreadable')
  expect(opened.offers().map(({ plugin, origin }) => [plugin.id, origin])).toEqual([['notes', 'official'], ['clock', 'personal']])
  await opened.remove(`${server.address}other.json`)
  expect(idsOf(opened)).toEqual(['notes'])
})

it('knows an official package by its checksum alone', async () => {
  const { server, open, publishOfficial } = await lists()
  publishOfficial(1, ['notes'])
  const opened = await open()
  await opened.refresh(signal)
  const checksum = opened.find('notes')?.plugin.releases[0]?.sha256 ?? ''
  expect(opened.isOfficialPackage('notes', checksum)).toBe(true)
  expect(opened.isOfficialPackage('notes', 'b'.repeat(64))).toBe(false)
  expect(opened.isOfficialPackage('clock', checksum)).toBe(false)
  expect(server.files.size).toBeGreaterThan(0)
})
