/** Notices as notifications of the system, with a stand-in for Electron: nothing is shown on this computer. */
import { EventEmitter } from 'node:events'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DESKTOP_IPC } from '../src/ipc.ts'

class FakeNotification extends EventEmitter {
  static readonly isSupported = vi.fn(() => true)
  static readonly all: FakeNotification[] = []
  readonly show = vi.fn()
  readonly close = vi.fn()
  constructor(readonly options: { title: string; body: string }) {
    super()
    FakeNotification.all.push(this)
  }
}
const electron = vi.hoisted(() => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  app: { once: vi.fn(), off: vi.fn() },
  shell: { openExternal: vi.fn(async () => {}) },
  BrowserWindow: { getFocusedWindow: vi.fn((): object | null => null) },
}))
vi.mock('electron', () => ({ ...electron, Notification: FakeNotification }))
const { installDesktopNotices } = await import('../src/notices.ts')

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  FakeNotification.all.length = 0
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  electron.BrowserWindow.getFocusedWindow.mockReturnValue(null)
})

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

function fixture() {
  const send = vi.fn()
  const window = { isDestroyed: () => false, webContents: { send } }
  const owner = vi.fn((_event: IpcMainInvokeEvent) => Object.assign({} as BrowserWindow, window))
  const focus = vi.fn()
  const remove = installDesktopNotices({ owner, focus })
  const handlers = new Map(electron.ipcMain.handle.mock.calls as [string, Handler][])
  const call = async (channel: string, ...args: unknown[]): Promise<unknown> => handlers.get(channel)?.({} as IpcMainInvokeEvent, ...args)
  const show = (id: string, body = 'waiting for approval') => call(DESKTOP_IPC.noticesShow, { id, title: 'Login fix', body })
  return { send, owner, focus, remove, call, show }
}
const titles = () => FakeNotification.all.map(({ options }) => options.body)

it('shows each notice once while no window is in front, and again when it says something else', async () => {
  const { show } = fixture()
  await show('a')
  await show('a')
  await show('a', 'cannot reach the backend')
  expect(titles()).toEqual(['waiting for approval', 'cannot reach the backend'])
  expect(FakeNotification.all[0]?.close).toHaveBeenCalledOnce()
  electron.BrowserWindow.getFocusedWindow.mockReturnValue({})
  await show('b')
  expect(FakeNotification.all).toHaveLength(2)
})

it('brings the application to the front when one is pressed, and then says which', async () => {
  const { show, focus, send } = fixture()
  await show('a')
  FakeNotification.all[0]?.emit('click')
  expect(focus).toHaveBeenCalledOnce()
  expect(send.mock.calls).toEqual([[DESKTOP_IPC.noticesOpened, 'a']])
})

it('takes one back when the page does, and all of them with the application', async () => {
  const { show, call, remove } = fixture()
  await show('a')
  await show('b')
  await call(DESKTOP_IPC.noticesClose, 'a')
  expect(FakeNotification.all.map(one => one.close.mock.calls.length)).toEqual([1, 0])
  remove()
  expect(FakeNotification.all.map(one => one.close.mock.calls.length)).toEqual([1, 1])
  expect(electron.ipcMain.removeHandler).toHaveBeenCalledTimes(5)
})

it('shows the first that fails once more, as the system may just be asking, and tells the page when they keep failing', async () => {
  const { show, call, send } = fixture()
  await show('a')
  FakeNotification.all[0]?.emit('failed', {}, 'not allowed')
  expect(await call(DESKTOP_IPC.noticesIsRefused)).toBe(false)
  vi.advanceTimersByTime(15_000)
  expect(FakeNotification.all).toHaveLength(2)
  FakeNotification.all[1]?.emit('failed', {}, 'not allowed')
  expect(send.mock.calls).toEqual([[DESKTOP_IPC.noticesRefused, true]])
  expect(await call(DESKTOP_IPC.noticesIsRefused)).toBe(true)
  await show('b')
  FakeNotification.all[2]?.emit('show')
  expect(send.mock.lastCall).toEqual([DESKTOP_IPC.noticesRefused, false])
})

it('does not show again one the page took back meanwhile', async () => {
  const { show, call } = fixture()
  await show('a')
  FakeNotification.all[0]?.emit('failed', {}, 'not allowed')
  await call(DESKTOP_IPC.noticesClose, 'a')
  vi.advanceTimersByTime(15_000)
  expect(FakeNotification.all).toHaveLength(1)
})

it('opens the system\'s settings, after which only the next notification tells', async () => {
  const { show, call, send } = fixture()
  await show('a')
  FakeNotification.all[0]?.emit('failed', {}, 'not allowed')
  await show('b')
  FakeNotification.all[1]?.emit('failed', {}, 'not allowed')
  await call(DESKTOP_IPC.noticesOpenSettings)
  if (process.platform === 'darwin') {
    expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith('x-apple.systempreferences:com.apple.Notifications-Settings.extension')
  }
  expect(send.mock.lastCall).toEqual([DESKTOP_IPC.noticesRefused, false])
})

it('refuses what is no notice, and a page that is not the product\'s', async () => {
  const { owner, call } = fixture()
  for (const wrong of [undefined, null, 'a', { id: 'a', title: 'x' }, { id: 1, title: 'x', body: 'y' }]) {
    await expect(call(DESKTOP_IPC.noticesShow, wrong)).rejects.toThrow('Invalid notice request')
  }
  owner.mockImplementation(() => { throw new Error('unowned') })
  const channels = [
    DESKTOP_IPC.noticesShow, DESKTOP_IPC.noticesClose, DESKTOP_IPC.noticesAsk, DESKTOP_IPC.noticesIsRefused,
    DESKTOP_IPC.noticesOpenSettings,
  ]
  for (const channel of channels) await expect(call(channel, 'a')).rejects.toThrow('unowned')
  expect(FakeNotification.isSupported).not.toHaveBeenCalled()
})
