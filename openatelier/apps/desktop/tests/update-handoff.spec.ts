import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { DesktopUpdateState } from '../src/ipc.ts'

const host = vi.hoisted(() => ({
  handlers: new Map<string, (event: object) => unknown>(),
  state: { phase: 'ready', version: '0.1.1' } as DesktopUpdateState,
  changed: (_state: DesktopUpdateState) => {},
  retry: () => {},
  progress: vi.fn(), panel: vi.fn(),
  quit: vi.fn(),
  recovery: vi.fn(),
  record: vi.fn(),
  check: vi.fn(),
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: Object.assign(new EventEmitter(), { getPath: () => process.resourcesPath, getVersion: () => '0.1.0', quit: host.quit }),
    autoUpdater: new EventEmitter(), powerMonitor: new EventEmitter(), shell: {},
    ipcMain: {
      handle: (name: string, handler: (event: object) => unknown) => host.handlers.set(name, handler),
      removeHandler: (name: string) => host.handlers.delete(name),
    },
  }
})
vi.mock('../src/install-progress.ts', () => ({ startPanel: host.panel }))
vi.mock('../src/install-handoff.ts', () => ({
  installationState: host.recovery, recordHandoff: host.record, showInstallProgress: host.progress,
}))
vi.mock('../src/update-source.ts', () => ({ applicationBundlePath: () => '/unused', desktopUpdateSource: () => 'feed' }))
vi.mock('../src/update-proxy.ts', () => ({ refreshProxy: vi.fn() }))
vi.mock('../src/update-coordinator.ts', () => ({
  DesktopUpdateCoordinator: class {
    constructor(changed: typeof host.changed, ...rest: unknown[]) {
      host.changed = changed
      const retry = rest.at(-1)
      if (typeof retry === 'function') host.retry = () => retry()
    }
    get state() { return host.state }
    check() { host.check(); return Promise.resolve(host.state) }
    acceptingExit() {}
    exitTimedOut() { host.changed({ phase: 'error', failedOperation: 'install', version: '0.1.1' }) }
    dispose() {}
  },
}))

const { startUpdates } = await import('../src/updates.ts')
const { app, autoUpdater } = await import('electron')
const { updateChannels } = await import('../src/ipc.ts')
let resources = ''
const frame = { url: 'http://127.0.0.1:23456/' }
const sender = { mainFrame: frame, send: vi.fn() }
const win = { webContents: sender, isDestroyed: () => false } as object as BrowserWindow
const desktop = { exitFailed: vi.fn(), window: () => win, log: vi.fn(), loginProxy: async () => ({}), origin: () => 'http://127.0.0.1:23456' }
const read = (name: string) => host.handlers.get(name)!({ sender, senderFrame: frame })

beforeEach(() => {
  resources = mkdtempSync(join(tmpdir(), 'oa-handoff-'))
  mkdirSync(join(resources, 'server'))
  writeFileSync(join(resources, 'server/release.json'), JSON.stringify({ version: '0.1.0', build: 'sample' }))
  vi.stubGlobal('process', { ...process, resourcesPath: resources, platform: 'darwin', getuid: () => 501 })
  vi.stubEnv('OA_CLIENT_HIDDEN', '0')
  host.record.mockReturnValue({ attempt: 'test', expires: 123 })
  host.state = { phase: 'ready', version: '0.1.1' }
  host.recovery.mockReturnValue({ action: 'start', interrupted: '0.1.1' })
})
afterEach(() => {
  app.emit('will-quit')
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  rmSync(resources, { recursive: true, force: true })
})

it('a live handoff displays one independent message and returns before polling or creating IPC handlers', () => {
  host.recovery.mockReturnValue({ action: 'leave' })
  expect(startUpdates(desktop)).toBeNull()
  expect(host.progress).toHaveBeenCalledOnce()
  expect(host.handlers.size).toBe(0)
  expect(host.check).not.toHaveBeenCalled()
  vi.stubEnv('OA_CLIENT_HIDDEN', '1')
  expect(startUpdates(desktop)).toBeNull()
  expect(host.progress).toHaveBeenCalledOnce()
})

it('a failed handoff decorates only the matching prepared version on every delivery path', async () => {
  startUpdates(desktop)
  const ready = { source: 'feed', phase: 'ready', version: '0.1.1', installInterrupted: true }
  expect(read(updateChannels.status)).toEqual(ready)
  expect(await read(updateChannels.check)).toEqual(ready)
  host.changed(host.state)
  expect(sender.send).toHaveBeenLastCalledWith(updateChannels.changed, ready)
  for (const other of [{ phase: 'available', version: '0.1.1' }, { phase: 'ready', version: '0.1.2' }] as const) {
    host.state = other
    expect(read(updateChannels.status)).toEqual({ ...other, source: 'feed' })
    expect(await read(updateChannels.check)).toEqual({ ...other, source: 'feed' })
    host.changed(other)
    expect(sender.send).toHaveBeenLastCalledWith(updateChannels.changed, { ...other, source: 'feed' })
  }
})

it('records the accepted version only at native handoff and retries a stalled quit on the whole application', () => {
  const client = startUpdates(desktop)
  expect(host.record).not.toHaveBeenCalled()
  host.state = { phase: 'installing', version: '0.1.1' }
  autoUpdater.emit('before-quit-for-update')
  expect(host.record).toHaveBeenCalledWith(expect.objectContaining({ uid: 501, version: '0.1.0' }), '0.1.1', undefined)
  expect(client?.installing()).toBe(true)
  host.changed({ phase: 'error', failedOperation: 'install', version: '0.1.1' })
  expect(client?.installing()).toBe(false)
  host.retry()
  expect(host.quit).toHaveBeenCalledOnce()
  expect(client?.installing()).toBe(true)
})

it('rejects a second panel while the accepted update owns the desktop', () => {
  host.recovery.mockReturnValue({ action: 'leave', attempt: 'test' })
  expect(startUpdates(desktop)).toBeNull()
  expect(host.panel).not.toHaveBeenCalled()
  expect(host.progress).not.toHaveBeenCalled()
})

it('only a committed quit starts a single independent panel', () => {
  startUpdates(desktop)
  autoUpdater.emit('before-quit-for-update')
  autoUpdater.emit('before-quit-for-update')
  expect(host.record).toHaveBeenCalledOnce()
  expect(host.panel).not.toHaveBeenCalled()
  app.emit('will-quit')
  expect(host.panel).toHaveBeenCalledExactlyOnceWith(expect.any(Object), 'test', undefined, 123)
})

it('timeout releases the closing window and a later ordinary quit displays no progress', () => {
  vi.useFakeTimers()
  const client = startUpdates(desktop)
  autoUpdater.emit('before-quit-for-update')
  vi.advanceTimersByTime(12000)
  expect(desktop.exitFailed).toHaveBeenCalledOnce()
  expect(client?.installing()).toBe(false)
  app.emit('will-quit')
  expect(host.panel).not.toHaveBeenCalled()
})
