import { createHash } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { MacUpdater } from 'electron-updater/out/MacUpdater.js'
import { DownloadedUpdateHelper } from 'electron-updater/out/DownloadedUpdateHelper.js'
import type { DesktopUpdateState } from '../src/ipc.ts'
import { archiveName, archiveUrl } from '../src/updates/electron-updater/address.mjs'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('electron-updater', () => ({ default: { autoUpdater: {} } }))
const { DesktopUpdateCoordinator } = await import('../src/update-coordinator.ts')
const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of cleanup.splice(0)) await close() })

const version = '0.1.1'
const bytes = Buffer.from('sample archive')
const name = archiveName(version)
const file = { url: archiveUrl(version), size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') }
const info = { version, files: [file], releaseNotes: 'A change', releaseDate: '2026-12-30', path: file.url, sha512: file.sha512 }

/** Real cache writer and MacUpdater proxy, with a temporary base directory and no native installer. */
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'desktop-update-'))
  const cache = join(root, 'updater')
  const pending = join(cache, 'pending')
  const zip = join(pending, name)
  const metadata = join(pending, 'update-info.json')
  await mkdir(pending, { recursive: true })
  await writeFile(zip, bytes)
  await new DownloadedUpdateHelper(cache).setDownloadedFile(zip, null, info, { url: new URL(file.url), info: file }, name, true)
  const checkForUpdates = vi.fn(async () => ({ isUpdateAvailable: true, updateInfo: info }))
  const downloadUpdate = vi.fn(async () => { throw new Error('Unexpected archive request') })
  const setFeedURL = vi.fn()
  const native = Object.assign(new EventEmitter(), { setFeedURL, checkForUpdates: vi.fn() })
  const updater: MacUpdater = Object.assign(Object.create(MacUpdater.prototype), {
    app: { baseCachePath: root }, configOnDisk: { value: Promise.resolve({ updaterCacheDirName: 'updater' }) },
    nativeUpdater: native, checkForUpdates, downloadUpdate,
  })
  const beforeRestart = vi.fn(async () => true)
  const states: DesktopUpdateState[] = []
  const updates = new DesktopUpdateCoordinator(
    state => { states.push(state); return state }, beforeRestart, updater, () => true, () => '0.1.0',
  )
  cleanup.push(async () => {
    updates.dispose()
    const { server } = updater as object as { server?: Server }
    if (server) { server.close(); server.closeAllConnections() }
    await rm(root, { recursive: true, force: true })
  })
  return { updates, states, beforeRestart, updater, checkForUpdates, downloadUpdate, native, setFeedURL, pending, metadata, zip }
}

it('rebuilds the Mac installation feed from the checked cache without another transfer', async () => {
  const f = await fixture()
  const result = await f.updates.check()
  expect(result).toEqual({ phase: 'ready', version, notes: info.releaseNotes, bytes: bytes.length })
  expect(f.states.map(item => item.phase)).toEqual(['verifying', 'ready'])
  expect(f.setFeedURL).toHaveBeenCalledOnce()
  const { url, headers } = f.setFeedURL.mock.calls[0]![0]
  expect(new URL(url).hostname).toBe('127.0.0.1')
  const offer = await (await fetch(url, { headers })).json()
  expect(new URL(offer.url).origin).toBe(url)
  expect(Buffer.from(await (await fetch(offer.url)).arrayBuffer())).toEqual(bytes)
  expect(await f.updates.check(true)).toEqual(result)
  expect(f.checkForUpdates).toHaveBeenCalledOnce()
  expect(f.native.checkForUpdates).not.toHaveBeenCalled()
  expect(f.beforeRestart).not.toHaveBeenCalled()
  await expect(f.updates.install('0.1.2')).rejects.toThrow(/not ready/)
  await f.updates.install(version)
  expect(f.beforeRestart).toHaveBeenCalledOnce()
  expect(f.native.checkForUpdates).toHaveBeenCalledOnce()
  expect(f.downloadUpdate).not.toHaveBeenCalled()
})

it('joins concurrent checks and a download click, and waits for preparation after the event', async () => {
  const f = await fixture()
  const finish = Promise.withResolvers<void>()
  const started = once(f.updater, 'update-downloaded')
  const prepare = vi.fn(async () => {
    f.updater.emit('update-downloaded', { ...info, downloadedFile: f.zip })
    await finish.promise
  })
  Object.assign(f.updater, { updateDownloaded: prepare })
  const checking = f.updates.check()
  const manual = f.updates.check(true)
  const download = f.updates.download(version)
  await Promise.race([started, checking])
  expect(f.updates.state.phase).toBe('verifying')
  await expect(f.updates.install(version)).rejects.toThrow(/not ready/)
  finish.resolve()
  for (const result of await Promise.all([checking, manual, download])) expect(result.phase).toBe('ready')
  expect(prepare).toHaveBeenCalledOnce()
  expect(f.downloadUpdate).not.toHaveBeenCalled()
})

it.each(['missing', 'missing metadata', 'other version', 'changed digest', 'bad bytes', 'short', 'linked zip', 'linked metadata', 'linked folder'])(
  'offers a manual download for %s without fetching a ZIP', async (reason) => {
    const f = await fixture()
    switch (reason) {
      case 'missing': await rm(f.zip); break
      case 'missing metadata': await rm(f.metadata); break
      case 'other version': await writeFile(f.metadata, JSON.stringify({ fileName: archiveName('0.1.2'), sha512: file.sha512 })); break
      case 'changed digest': await writeFile(f.metadata, JSON.stringify({ fileName: name, sha512: 'wrong' })); break
      case 'bad bytes': await writeFile(f.zip, Buffer.alloc(bytes.length)); break
      case 'short': await writeFile(f.zip, 'short'); break
      default: {
        const path = reason === 'linked zip' ? f.zip : reason === 'linked metadata' ? f.metadata : f.pending
        await rename(path, path + '.original')
        await symlink(path + '.original', path)
      }
    }
    expect(await f.updates.check()).toMatchObject({ phase: 'available', version })
    expect(f.setFeedURL).not.toHaveBeenCalled()
    expect(f.downloadUpdate).not.toHaveBeenCalled()
    await expect(f.updates.install(version)).rejects.toThrow(/not ready/)
  },
)

it('requires a current release check and ignores a withdrawn release', async () => {
  const f = await fixture()
  f.checkForUpdates.mockRejectedValueOnce(new Error('offline'))
  expect(await f.updates.check(true)).toMatchObject({ phase: 'error', failedOperation: 'check' })
  f.checkForUpdates.mockResolvedValueOnce({ isUpdateAvailable: false, updateInfo: info })
  expect(await f.updates.check(true)).toEqual({ phase: 'idle' })
  expect(f.setFeedURL).not.toHaveBeenCalled()
  expect(f.downloadUpdate).not.toHaveBeenCalled()
})

it.each(['no event', 'wrong version', 'rejected'])('never advertises readiness after platform preparation with %s', async (reason) => {
  const f = await fixture()
  Object.assign(f.updater, { updateDownloaded: async () => {
    if (reason === 'wrong version') f.updater.emit('update-downloaded', { ...info, version: '0.1.2', downloadedFile: f.zip })
    if (reason === 'rejected') throw new Error('Proxy could not start')
  } })
  await f.updates.check()
  expect(f.updates.state).toMatchObject({ phase: 'error', failedOperation: 'check' })
  await expect(f.updates.install(version)).rejects.toThrow(/not ready/)
  expect(f.downloadUpdate).not.toHaveBeenCalled()
})

it('uses the previous download on an explicit 0.1.0 download action in a new process', async () => {
  const f = await fixture()
  const { execFileSync } = await import('node:child_process')
  const result = execFileSync(process.execPath, ['-e', `
    const { MacUpdater } = require('electron-updater/out/MacUpdater.js')
    const { NoOpLogger } = require('electron-updater/out/AppUpdater.js')
    const info = JSON.parse(process.argv[2])
    const updater = Object.assign(Object.create(MacUpdater.prototype), {
      app: { baseCachePath: process.argv[1] },
      configOnDisk: { value: Promise.resolve({ updaterCacheDirName: 'updater' }) },
      _logger: new NoOpLogger(),
    })
    updater.executeDownload({
      fileInfo: { info: info.files[0], url: new URL(info.files[0].url) },
      fileExtension: 'zip',
      downloadUpdateOptions: { updateInfoAndProvider: { info } },
      task: async () => { throw new Error('Unexpected archive transfer') },
      done: async event => { process.stdout.write(event.downloadedFile) },
    })
  `, join(f.pending, '../..'), JSON.stringify(info)], { env: { HOME: tmpdir() }, encoding: 'utf8', timeout: 5000 })
  expect(result).toBe(f.zip)
})

it.each(['pending', 'archive', 'metadata', 'other path'])('blocks a manual retry through a replaced %s', async reason => {
  const f = await fixture()
  await writeFile(f.zip, 'broken')
  expect((await f.updates.check()).phase).toBe('available')
  if (reason === 'other path') {
    await writeFile(f.metadata, JSON.stringify({ fileName: '../outside.zip', sha512: file.sha512 }))
  } else {
    const paths = { pending: f.pending, archive: f.zip, metadata: f.metadata }
    const path = paths[reason as keyof typeof paths]
    await rename(path, path + '.original')
    await symlink(path + '.original', path)
  }
  expect(await f.updates.download(version)).toMatchObject({ phase: 'error', failedOperation: 'download', downloadFailure: 'permission' })
  expect(f.downloadUpdate).not.toHaveBeenCalled()
})

it.each(['absent', 'damaged'])('allows an authorized transfer with an %s cache', async reason => {
  const f = await fixture()
  if (reason === 'absent') await rm(join(f.pending, '..'), { recursive: true })
  else await writeFile(f.zip, Buffer.alloc(bytes.length))
  expect((await f.updates.check()).phase).toBe('available')
  expect(f.downloadUpdate).not.toHaveBeenCalled()
  await f.updates.download(version)
  expect(f.downloadUpdate).toHaveBeenCalledOnce()
})

it('stops cache preparation when disposed and never publishes a late result', async () => {
  const f = await fixture()
  const start = once(f.updater, 'update-downloaded')
  const finish = Promise.withResolvers<void>()
  Object.assign(f.updater, { updateDownloaded: async () => {
    f.updater.emit('update-downloaded', { ...info, downloadedFile: f.zip })
    await finish.promise
  } })
  const check = f.updates.check()
  await start
  f.updates.dispose()
  finish.resolve()
  await check
  expect(f.states.map(item => item.phase)).toEqual(['verifying'])
  expect(f.updater.listenerCount('update-downloaded')).toBe(0)
})

it('keeps the last manual check failure visible when background checks also fail', async () => {
  const f = await fixture()
  f.checkForUpdates.mockRejectedValue(new Error('offline'))
  const first = await f.updates.check(true)
  await f.updates.check()
  expect(f.states).toEqual([first])
  expect(f.updates.state).toBe(first)
})
