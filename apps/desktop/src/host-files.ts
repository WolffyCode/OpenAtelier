/**
 * Files between the product window and other programs, for its file trees: dragging several out at once, and pasting on
 * behalf of a menu, as the page may not read the clipboard by itself.
 */
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { DESKTOP_IPC } from './ipc.ts'

/** What one drag carries at most: the selection of a tree, never a whole disk. */
const DRAGGED_AT_MOST = 10_000

/** The absolute paths of a request, all of them there. */
function draggedPaths(value: unknown): readonly [string, ...string[]] {
  const paths: readonly unknown[] = Array.isArray(value) ? value : []
  const [first, ...others] = paths.filter((path): path is string => typeof path === 'string' && isAbsolute(path) && existsSync(path))
  if (first === undefined || others.length + 1 !== paths.length || paths.length > DRAGGED_AT_MOST) throw /* plain-error: Only a broken page asks this. */ new Error('Invalid host file drag request')
  return [first, ...others]
}

/**
 * Register the drag and the paste.
 * @param owner - shared product sender authorization, returning its window.
 * @returns the removal of both handlers.
 */
export function installDesktopHostFiles(owner: (event: IpcMainInvokeEvent) => BrowserWindow): () => void {
  ipcMain.handle(DESKTOP_IPC.hostFilesDrag, async (event, value: unknown) => {
    owner(event)
    const paths = draggedPaths(value)
    const icon = await app.getFileIcon(paths[0], { size: 'normal' })
    // The window may be gone, or show something else, by the time the system has drawn the icon.
    owner(event).webContents.startDrag({ file: paths[0], files: [...paths], icon })
  })
  ipcMain.handle(DESKTOP_IPC.hostFilesPaste, (event) => { owner(event).webContents.paste() })
  return () => {
    ipcMain.removeHandler(DESKTOP_IPC.hostFilesDrag)
    ipcMain.removeHandler(DESKTOP_IPC.hostFilesPaste)
  }
}
