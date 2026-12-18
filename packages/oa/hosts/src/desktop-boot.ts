/**
 * Restarting the backend, which only the desktop application can do (S16): its preload exposes the boot bridge, and
 * the startup screen, the lost-connection notice and the menu's 「重启应用与 Host」 all go through this one entry.
 * @module @openatelier/hosts/client/desktop-boot
 */

/** The part of the desktop application's boot bridge (`window.dshDesktopBoot`) the hosts read. */
interface DesktopBootBridge {
  restart(): Promise<void>
}

/**
 * Read how this window can restart the backend.
 * @returns restart the application with its backend; undefined in a browser, where nothing can.
 */
export function desktopBackendRestart(): (() => void) | undefined {
  const bridge = (globalThis as { dshDesktopBoot?: DesktopBootBridge }).dshDesktopBoot
  if (bridge === undefined) return undefined
  return () => {
    bridge.restart().catch((error: unknown) => { console.error('hosts: restarting the backend failed', error) })
  }
}
