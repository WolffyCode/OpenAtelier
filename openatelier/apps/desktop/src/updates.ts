// Adapted from OpenAtelier 7875abbc, apps/desktop/src/main.ts.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import { app, autoUpdater, ipcMain, powerMonitor, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { installerCursor, startPanel } from './install-progress.ts'
import { recordEvent } from './update-journal.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { valid } from 'semver'
import { installationState, recordHandoff, showInstallProgress } from './install-handoff.ts'
import { DesktopUpdateCoordinator } from './update-coordinator.ts'
import { DesktopUpdateSchedule, resolveDesktopUpdateScheduleConfig } from './update-schedule.ts'
import { desktopUpdateSource, applicationBundlePath } from './update-source.ts'
import { presentDesktopUpdate } from './update-presentation.ts'
import { updateChannels, type DesktopUpdateState } from './ipc.ts'
import { refreshProxy, type LoginProxy } from './update-proxy.ts'

interface Desktop {
  window(): BrowserWindow | undefined
  origin(): string | undefined
  loginProxy(): Promise<LoginProxy>
  log(message: string): void
  exitFailed(): void
}

function source() {
  const kind = desktopUpdateSource()
  if (kind !== 'feed') return kind
  try {
    const file = join(process.resourcesPath, 'server', 'release.json')
    const { version, build } = JSON.parse(readFileSync(file, 'utf8'))
    if (valid(version) && version === app.getVersion() && typeof build === 'string' && build.trim()) return kind
  } catch {
    // The running host reports unreadable releases in its log.
  }
  return 'none'
}

/** Use the page's normal save barrier. A disconnected or frozen window never authorizes an install. */
async function saved(win: BrowserWindow) {
  const end = performance.now() + 5000
  while (!win.isDestroyed() && performance.now() < end) {
    const clean = await win.webContents.executeJavaScript(
      "document.querySelector('.oa-disconnect')?.hidden === true && window.dispatchEvent(new Event('beforeunload', {cancelable:true}))")
    if (clean === true) return true
    await delay(200)
  }
  return false
}

export function startUpdates(desktop: Desktop) {
  const kind = source()
  const install = kind === 'feed' && process.platform === 'darwin' && process.getuid ? {
    home: app.getPath('home'), profile: app.getPath('userData'), uid: process.getuid(),
    bundle: applicationBundlePath(), version: app.getVersion(),
  } : undefined
  const startup = install && installationState(install)
  if (startup?.action === 'leave') {
    if (!startup.attempt && process.env.OA_CLIENT_HIDDEN !== '1') showInstallProgress()
    return null
  }
  const launch = startup?.launch
  let attempt: string | undefined = launch?.attempt
  let tracking = !!launch
  function trace(event: string, state?: Parameters<typeof recordEvent>[3]) {
    if (tracking && install) recordEvent(install, attempt, event, state)
  }
  if (launch) trace('launch-after-update')
  const interrupted = startup?.interrupted
  function presentation(state: DesktopUpdateState) {
    const details = presentDesktopUpdate(state, kind)
    if (interrupted && state.version === interrupted && state.phase === 'ready') return { ...details, installInterrupted: true }
    return details
  }
  let quittingForUpdate = false
  let cursor: ReturnType<typeof installerCursor>
  let panel: { attempt: string; expires: number } | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  function publish(state: DesktopUpdateState) {
    if (state.phase === 'error' && state.failedOperation === 'install') {
      clearTimeout(deadline)
      trace('install-error')
      if (quittingForUpdate) desktop.exitFailed()
      quittingForUpdate = false
      panel = undefined
      desktop.log('本次安装未能完成，保留客户端窗口。')
    }
    const window = desktop.window()
    if (window && !window.isDestroyed() && desktop.origin()) {
      window.webContents.send(updateChannels.changed, presentation(state))
    }
    return state
  }
  const updates = new DesktopUpdateCoordinator(publish, async () => {
    const win = desktop.window()
    const timeout = AbortSignal.timeout(5000)
    const expired = new Promise<boolean>(resolve => timeout.addEventListener('abort', () => resolve(false), { once: true }))
    if (!win || !await Promise.race([saved(win), expired])) {
      desktop.log('窗口没有存好改动，已取消安装。')
      throw new Error('Window not saved')
    }
    trace('saved')
    if (install) cursor = installerCursor(install)
    return true
  }, undefined, () => kind === 'feed', undefined, url => refreshProxy(url, desktop.loginProxy), () => {
    onInstall()
    app.quit()
  })
  const schedule = new DesktopUpdateSchedule(updates, resolveDesktopUpdateScheduleConfig(process.env))
  function handle(channel: string, run: (value?: unknown) => unknown, readOnly = false) {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, value?: unknown) => {
      const window = desktop.window()
      const frame = event.senderFrame
      if (!window || !frame || event.sender !== window.webContents || frame !== event.sender.mainFrame ||
          new URL(frame.url).origin !== desktop.origin() || (!readOnly && kind !== 'feed')) {
        throw new Error('Update action unavailable')
      }
      return run(value)
    })
  }
  function target(value: unknown) {
    if (typeof value !== 'string' || value !== updates.state.version) throw new Error('Stale update')
    return value
  }
  handle(updateChannels.status, () => presentation(updates.state), true)
  handle(updateChannels.check, async () => presentation(await schedule.check(true)))
  handle(updateChannels.download, async value => { await updates.download(target(value)) })
  handle(updateChannels.cancel, async () => { await updates.cancelDownload() })
  handle(updateChannels.install, async value => {
    const version = target(value)
    if (updates.state.phase !== 'installing') {
      attempt = randomUUID()
      tracking = true
      trace('install-confirmed')
    }
    await updates.install(version)
  })
  handle(updateChannels.reveal, () => {
    if (kind === 'misplaced') shell.showItemInFolder(applicationBundlePath())
  }, true)

  function automaticCheck() {
    if (kind === 'feed') void schedule.check().catch(() => desktop.log('自动检查更新未完成。'))
  }
  function onInstall() {
    if (quittingForUpdate) return
    updates.acceptingExit()
    trace('accepted')
    quittingForUpdate = true
    if (install) {
      try {
        panel = recordHandoff(install, updates.state.version, attempt)
      } catch {
        // The native installer already accepted this request. Never prevent its required quit.
        console.warn('未能记录更新交接。')
      }
    }
    clearTimeout(deadline)
    deadline = setTimeout(() => {
      desktop.log('等待窗口退出超过 12 秒，请先保存改动再试。')
      updates.exitTimedOut()
    }, 12_000)
  }
  powerMonitor.on('resume', automaticCheck)
  app.on('browser-window-focus', automaticCheck)
  autoUpdater.on('before-quit-for-update', onInstall)
  app.once('will-quit', () => {
    trace('will-quit')
    if (install && panel && quittingForUpdate && process.env.OA_CLIENT_HIDDEN !== '1') {
      startPanel(install, panel.attempt, cursor, panel.expires)
    }
    clearTimeout(deadline)
    powerMonitor.off('resume', automaticCheck)
    app.off('browser-window-focus', automaticCheck)
    autoUpdater.off('before-quit-for-update', onInstall)
    for (const channel of Object.values(updateChannels)) ipcMain.removeHandler(channel)
    schedule.dispose()
    updates.dispose()
  })
  automaticCheck()
  return { installing: () => quittingForUpdate, afterUpdate: !!launch, tracking: () => tracking, trace }
}
