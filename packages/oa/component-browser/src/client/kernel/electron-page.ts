/** Assemble Electron navigation and presentation behind the shared BrowserPage interface. */
import type { DesktopBrowserBridge } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { ElectronWebViewImpl } from './ElectronWebViewImpl.ts'
import { ElectronWebviewPresentation } from './ElectronWebviewPresentation.ts'
import type { BrowserPage, BrowserPageOptions } from './BrowserPage.ts'

/**
 * Assemble an idle Electron provider; guest creation waits for mounting and navigation.
 * @param options - checkpoint and callbacks.
 * @param bridge - desktop-only transport.
 * @param storageAccount - resolves the account whose storage partition the guest uses.
 * @returns separate navigation and presentation faces.
 */
export function createElectronPage(options: BrowserPageOptions, bridge: DesktopBrowserBridge,
  storageAccount: (signal: AbortSignal) => Promise<string>): BrowserPage {
  const presentation = new ElectronWebviewPresentation({
    mounted: () => { frame.attach() },
    unmounted: () => { frame.detach() },
  })
  const frame = new ElectronWebViewImpl(options, bridge, storageAccount, presentation)
  return { frame, presentation }
}
