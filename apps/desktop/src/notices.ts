/**
 * The product window's notices as notifications of the system, shown while no window of the application is in front.
 * The system does not tell whether it lets the application notify: only a notification that fails does, so the page is
 * told what the last one said.
 */
import { app, BrowserWindow, ipcMain, Notification, shell, type IpcMainInvokeEvent } from 'electron'
import { DESKTOP_IPC } from './ipc.ts'

/**
 * The first notification of a run may have the system ask the user, and fails while the question is open: it is shown
 * once more after this long.
 */
const ASKED_AGAIN_MS = 15_000
const SYSTEM_SETTINGS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
  win32: 'ms-settings:notifications',
}

const REQUESTS = [
  DESKTOP_IPC.noticesShow, DESKTOP_IPC.noticesClose, DESKTOP_IPC.noticesAsk, DESKTOP_IPC.noticesIsRefused,
  DESKTOP_IPC.noticesOpenSettings,
]

interface DesktopNotice {
  readonly id: string
  readonly title: string
  readonly body: string
}

/** What the notices need of the application. */
export interface DesktopNoticesOptions {
  /** Shared product sender authorization, returning the window. */
  readonly owner: (event: IpcMainInvokeEvent) => BrowserWindow
  /** Bring the application to the front. */
  readonly focus: () => void
}

function requestedNotice(value: unknown): DesktopNotice {
  const { id, title, body } = (value ?? {}) as Partial<Record<keyof DesktopNotice, unknown>>
  if (typeof id !== 'string' || typeof title !== 'string' || typeof body !== 'string') {
    throw /* plain-error: Only a broken page asks this. */ new Error('Invalid notice request')
  }
  return { id, title, body }
}

/**
 * Register the notifications.
 * @param options - who may ask, and bringing the application to the front.
 * @returns the removal of the handlers and of what is shown.
 */
export function installDesktopNotices({ owner, focus }: DesktopNoticesOptions): () => void {
  // Held for as long as they are shown: one that is collected leaves the system's notification center.
  const shown = new Map<string, { readonly notice: DesktopNotice; readonly notification: Notification }>()
  let isRefused = false
  let hasAskedAgain = false
  let askingAgain: ReturnType<typeof setTimeout> | undefined
  const tellRefused = (window: BrowserWindow, next: boolean): void => {
    if (isRefused === next) return
    isRefused = next
    if (!window.isDestroyed()) window.webContents.send(DESKTOP_IPC.noticesRefused, next)
  }
  const close = (id: string): void => {
    const { notification } = shown.get(id) ?? {}
    shown.delete(id)
    notification?.removeAllListeners()
    notification?.close()
  }
  const show = (window: BrowserWindow, notice: DesktopNotice): void => {
    if (BrowserWindow.getFocusedWindow() !== null || !Notification.isSupported()) return
    const before = shown.get(notice.id)?.notice
    // Another window, or the page loaded again, has the same notice.
    if (before?.title === notice.title && before.body === notice.body) return
    close(notice.id)
    const notification = new Notification({ title: notice.title, body: notice.body })
    shown.set(notice.id, { notice, notification })
    const forget = (): void => { if (shown.get(notice.id)?.notification === notification) shown.delete(notice.id) }
    notification.on('show', () => { tellRefused(window, false) })
    notification.on('close', forget)
    notification.on('click', () => {
      close(notice.id)
      focus()
      if (!window.isDestroyed()) window.webContents.send(DESKTOP_IPC.noticesOpened, notice.id)
    })
    notification.on('failed', (_event, error) => {
      console.warn('desktop notices: a notification was not shown', error)
      if (hasAskedAgain) {
        forget()
        tellRefused(window, true)
        return
      }
      hasAskedAgain = true
      askingAgain = setTimeout(() => {
        const isWithdrawn = shown.get(notice.id)?.notification !== notification
        if (isWithdrawn || window.isDestroyed()) return
        forget()
        show(window, notice)
      }, ASKED_AGAIN_MS)
    })
    notification.show()
  }
  ipcMain.handle(DESKTOP_IPC.noticesShow, (event, value: unknown) => { show(owner(event), requestedNotice(value)) })
  ipcMain.handle(DESKTOP_IPC.noticesClose, (event, id: unknown) => {
    owner(event)
    if (typeof id === 'string') close(id)
  })
  ipcMain.handle(DESKTOP_IPC.noticesAsk, (event) => {
    owner(event)
    // The first look at the notifications of macOS has it ask the user, once ever.
    Notification.isSupported()
  })
  ipcMain.handle(DESKTOP_IPC.noticesIsRefused, (event) => {
    owner(event)
    return isRefused
  })
  ipcMain.handle(DESKTOP_IPC.noticesOpenSettings, async (event) => {
    const window = owner(event)
    const settings = SYSTEM_SETTINGS[process.platform]
    if (settings !== undefined) await shell.openExternal(settings)
    // The user may allow it there; the next notification says whether they did.
    tellRefused(window, false)
  })
  const remove = (): void => {
    clearTimeout(askingAgain)
    for (const id of [...shown.keys()]) close(id)
    for (const channel of REQUESTS) ipcMain.removeHandler(channel)
  }
  app.once('will-quit', remove)
  return () => {
    app.off('will-quit', remove)
    remove()
  }
}
