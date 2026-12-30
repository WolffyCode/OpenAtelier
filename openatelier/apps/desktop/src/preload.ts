// Adapted from OpenAtelier 7875abbc, apps/desktop/src/preload-app.ts.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { DesktopUpdateControls } from '../../../../packages/oa/contracts/plugin/src/desktop-update.ts'
import { updateChannels as channels, type DesktopUpdateDetails } from './ipc.ts'

const updates: DesktopUpdateControls = {
  status: () => ipcRenderer.invoke(channels.status),
  check: () => ipcRenderer.invoke(channels.check),
  download: version => ipcRenderer.invoke(channels.download, version),
  cancelDownload: () => ipcRenderer.invoke(channels.cancel),
  install: version => ipcRenderer.invoke(channels.install, version),
  revealApplication: () => ipcRenderer.invoke(channels.reveal),
  subscribe(listener) {
    const receive = (_event: IpcRendererEvent, state: DesktopUpdateDetails) => listener(state)
    ipcRenderer.on(channels.changed, receive)
    return () => { ipcRenderer.off(channels.changed, receive) }
  },
}
if (process.isMainFrame && location.protocol === 'http:' && location.hostname === '127.0.0.1') {
  contextBridge.exposeInMainWorld('oaDesktop', { updates })
}
