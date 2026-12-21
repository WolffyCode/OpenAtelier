/** The desktop app's browser bridge, when the page runs in it; a plain web page has none. */

import type { DesktopBrowserBridge } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'

/** The version of the desktop carrier this plugin reads its bridge from. */
const DESKTOP_PROTOCOL_VERSION = 1

/**
 * Read the bridge the desktop app puts on its product page.
 * @returns the bridge, or undefined in a plain web page.
 */
export function desktopBrowserBridge(): DesktopBrowserBridge | undefined {
  const carrier = (globalThis as typeof globalThis & {
    dshDesktop?: { readonly protocolVersion: number; readonly browser?: DesktopBrowserBridge }
  }).dshDesktop
  if (carrier === undefined || carrier.protocolVersion !== DESKTOP_PROTOCOL_VERSION) return undefined
  return carrier.browser
}
