/** How this window is connected, for whoever looks into a fault. */
import type { HostLinkStatus, HostWay } from '../contract.ts'

/**
 * Tell which build the window runs and how its link does, without any address.
 * @param way - how the window reaches its host.
 * @param status - how the link does now.
 * @returns lines of plain text.
 */
export function describeWindow(way: HostWay, status: HostLinkStatus): string {
  const build = [process.env.DSH_CLIENT_COMMIT_HASH, process.env.DSH_CLIENT_GIT_DIRTY === 'true' ? 'changed' : undefined]
    .filter(part => part !== undefined).join(', ')
  const [browser = 'unknown browser'] = /Electron\/[\d.]+/u.exec(navigator.userAgent) ?? /Chrome\/[\d.]+/u.exec(navigator.userAgent) ?? []
  return [
    `Window: ${way.kind === 'local' ? 'desktop application' : 'web page'}, build ${build === '' ? 'unknown' : build}, ${browser}`,
    `Connection: ${status.state} since ${new Date(status.since).toISOString()}`,
  ].join('\n')
}
