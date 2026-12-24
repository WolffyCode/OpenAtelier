/**
 * Browser half of the canvas plugin: mount the `canvasStore` Remote, then install the canvas on it. The canvas goes
 * before the Remote on unload.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import remote from '@openatelier/canvas/remote'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'
import { CANVAS_PLUGIN } from '../contract.ts'
import { windowCameraMotion } from './camera-controller.ts'
import { webLocksPresence } from './write-outbox.ts'
import { installCanvas } from './plugin.ts'

/** Browser services the canvas uses. */
export const inject = [
  'remote', 'slots', 'contextMenus', 'hosts', 'hostStatus', 'uiSession', 'sidebarRight', 'locale', 'shortcuts', 'toasts', 'confirm',
  'pluginIcons', 'barInsets', 'barVisibility', 'barsAside', 'barButtons', 'barControls', 'barArrangement', 'canvasTone',
]

/**
 * Mount the Remote and the canvas.
 * @param ctx - the browser plugin context.
 * @returns the disposer of both.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  declarePluginIcon(ctx, CANVAS_PLUGIN, { glyph: 'stack-cards', color: 'graphite' })
  const unmount = await ctx.remote.$mount(remote)
  const owner = ctx.inject(['remote.canvasStore'], scope => installCanvas(scope, scope.remote.canvasStore, {
    window,
    storage: window.localStorage,
    newId: () => randomUUID(),
    now: () => Date.now(),
    motion: windowCameraMotion(window),
    outbox: { storage: window.localStorage, presence: webLocksPresence(navigator.locks) },
  }))
  try {
    await owner
  } catch (error) {
    await owner.dispose()
    await unmount()
    throw error
  }
  return async () => {
    await owner.dispose()
    await unmount()
  }
}
