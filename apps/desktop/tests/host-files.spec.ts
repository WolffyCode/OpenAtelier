/** Dragging files out of the window and pasting for a menu, with a stand-in for Electron: nothing leaves this process. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from 'electron'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { DESKTOP_IPC } from '../src/ipc.ts'

const electron = vi.hoisted(() => ({ handle: vi.fn(), removeHandler: vi.fn(), getFileIcon: vi.fn() }))
vi.mock('electron', () => ({ app: electron, ipcMain: electron }))
const { installDesktopHostFiles } = await import('../src/host-files.ts')
afterEach(() => { vi.resetAllMocks() })

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

function fixture() {
  const folder = mkdtempSync(join(tmpdir(), 'oa-host-files-'))
  onTestFinished(() => { rmSync(folder, { recursive: true }) })
  const paths = ['a', '工作 b'].map(name => join(folder, name))
  for (const path of paths) writeFileSync(path, '')
  const webContents = { startDrag: vi.fn(), paste: vi.fn() }
  const window = Object.assign({} as BrowserWindow, { webContents: Object.assign({} as WebContents, webContents) })
  const owner = vi.fn((_event: IpcMainInvokeEvent) => window)
  electron.getFileIcon.mockResolvedValue('icon')
  const remove = installDesktopHostFiles(owner)
  const handlers = new Map(electron.handle.mock.calls as [string, Handler][])
  const call = async (channel: string, ...args: unknown[]): Promise<unknown> => handlers.get(channel)?.({} as IpcMainInvokeEvent, ...args)
  return { paths, webContents, owner, remove, call }
}

it('drags every file asked for, with the icon of the first', async () => {
  const { paths, webContents, call } = fixture()
  await call(DESKTOP_IPC.hostFilesDrag, paths)
  expect(electron.getFileIcon).toHaveBeenCalledExactlyOnceWith(paths[0], { size: 'normal' })
  expect(webContents.startDrag).toHaveBeenCalledExactlyOnceWith({ file: paths[0], files: paths, icon: 'icon' })
})

it('refuses what is no list of files that are there, and a page that is not the product\'s', async () => {
  const { paths, webContents, owner, call } = fixture()
  for (const wrong of [undefined, [], 'a', ['relative'], [...paths, '/nowhere/at/all'], [1]]) {
    await expect(call(DESKTOP_IPC.hostFilesDrag, wrong)).rejects.toThrow('Invalid host file drag request')
  }
  owner.mockImplementation(() => { throw new Error('unowned') })
  await expect(call(DESKTOP_IPC.hostFilesDrag, paths)).rejects.toThrow('unowned')
  await expect(call(DESKTOP_IPC.hostFilesPaste)).rejects.toThrow('unowned')
  expect([webContents.startDrag.mock.calls, webContents.paste.mock.calls]).toEqual([[], []])
})

it('pastes in the window that asked, and stops with the application', async () => {
  const { webContents, remove, call } = fixture()
  await call(DESKTOP_IPC.hostFilesPaste)
  expect(webContents.paste).toHaveBeenCalledOnce()
  remove()
  expect(electron.removeHandler.mock.calls).toEqual([[DESKTOP_IPC.hostFilesDrag], [DESKTOP_IPC.hostFilesPaste]])
})
