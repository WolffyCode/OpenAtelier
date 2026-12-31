/** Exercise the handoff and cache recovery together without starting an Electron application. */
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { DownloadedUpdateHelper } from 'electron-updater/out/DownloadedUpdateHelper.js'
import { expect, it, vi } from 'vitest'
import { archiveName, archiveUrl, feed } from '../src/updates/electron-updater/address.mjs'
import { updateChannels } from '../src/ipc.ts'

const state = vi.hoisted(() => ({
  handlers: new Map<string, (event: object, value?: string) => unknown>(),
  version: '0.1.0', home: '', check: vi.fn(), download: vi.fn(), proxy: vi.fn(), native: vi.fn(),
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true, isInApplicationsFolder: () => true, getVersion: () => state.version,
    getPath: (key: string) => state.home + ({ exe: '/Test.app/Contents/MacOS/Test', userData: '/profile' }[key] ?? ''),
  })
  return {
    app, powerMonitor: new EventEmitter(), autoUpdater: new EventEmitter(), shell: {},
    ipcMain: {
      handle: (name: string, handler: (event: object) => unknown) => state.handlers.set(name, handler),
      removeHandler: (name: string) => state.handlers.delete(name),
    },
  }
})
vi.mock('electron-updater', async () => {
  const { MacUpdater } = await import('electron-updater/out/MacUpdater.js')
  return { default: { autoUpdater: Object.create(MacUpdater.prototype) } }
})

it.runIf(process.platform === 'darwin')('a failed install restores the same verified ZIP, and a successful retry clears the failure', async () => {
  const home = mkdtempSync(join(tmpdir(), 'oa-install-retry-'))
  const zip = Buffer.from('synthetic local archive')
  const version = '0.1.1'
  const name = archiveName(version)
  const file = { url: archiveUrl(version), size: zip.length, sha512: createHash('sha512').update(zip).digest('base64') }
  const info = { version, files: [file], releaseDate: '2026-12-31', path: file.url, sha512: file.sha512 }
  const cache = join(home, 'updater')
  const archive = join(cache, 'pending', name)
  const marker = join(home, 'profile/install-handoff.json')
  state.home = home
  for (const dir of ['profile', 'server', 'updater/pending', 'Test.app/Contents/MacOS']) mkdirSync(join(home, dir), { recursive: true })
  writeFileSync(join(home, 'app-update.yml'), 'fixture')
  writeFileSync(archive, zip)
  await new DownloadedUpdateHelper(cache).setDownloadedFile(archive, null, info, { url: new URL(file.url), info: file }, name, true)
  const { app, autoUpdater: native } = await import('electron')
  const { default: { autoUpdater: updater } } = await import('electron-updater')
  const { startUpdates } = await import('../src/updates.ts')
  const sender = { mainFrame: { url: 'http://127.0.0.1:3210/' }, send: vi.fn(), executeJavaScript: async () => true }
  const win = { webContents: sender, isDestroyed: () => false } as object as BrowserWindow
  const invoke = (name: string, value?: string) => state.handlers.get(name)!({ sender, senderFrame: sender.mainFrame }, value)
  const launch = () => {
    writeFileSync(join(home, 'server/release.json'), JSON.stringify({ version: state.version, build: 'test' }))
    state.check.mockResolvedValue({ isUpdateAvailable: state.version !== version, updateInfo: info })
    Object.assign(updater, {
      app: { baseCachePath: home }, configOnDisk: { value: Promise.resolve({ updaterCacheDirName: 'updater' }) },
      nativeUpdater: Object.assign(new EventEmitter(), { setFeedURL: state.proxy, checkForUpdates: state.native }),
      checkForUpdates: state.check, downloadUpdate: state.download,
    })
    return startUpdates({ exitFailed: vi.fn(), window: () => win, origin: () => 'http://127.0.0.1:3210', loginProxy: async () => ({}), log: vi.fn() })
  }
  const close = () => {
    app.emit('will-quit')
    const { server } = updater as object as { server?: Server }
    server?.close()
    server?.closeAllConnections()
    expect(state.handlers.size).toBe(0)
  }
  vi.stubGlobal('OA_PACKAGED_FEED', feed)
  vi.stubGlobal('process', { ...process, resourcesPath: home })
  vi.stubEnv('OA_CLIENT_HIDDEN', '1')
  try {
    for (const interrupted of [false, true]) {
      const window = launch()
      const ready = await invoke(updateChannels.check)
      expect(ready).toMatchObject({ phase: 'ready', version })
      if (interrupted) expect(ready).toHaveProperty('installInterrupted', true)
      else expect(ready).not.toHaveProperty('installInterrupted')
      expect(invoke(updateChannels.status)).toEqual(ready)
      expect(sender.send).toHaveBeenLastCalledWith(updateChannels.changed, ready)
      await invoke(updateChannels.install, version)
      native.emit('before-quit-for-update')
      expect(window?.installing()).toBe(true)
      expect(existsSync(marker)).toBe(true)
      close()
    }
    state.version = version
    launch()
    expect(await invoke(updateChannels.check)).toEqual({ source: 'feed', phase: 'idle' })
    expect(existsSync(marker)).toBe(false)
    expect(state.download).not.toHaveBeenCalled()
    expect(state.proxy).toHaveBeenCalledTimes(2)
    expect(state.native).toHaveBeenCalledTimes(2)
  } finally {
    close()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    rmSync(home, { recursive: true, force: true })
  }
})
