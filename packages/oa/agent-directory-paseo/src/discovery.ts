/** Discovery uses the daemon's executable resolution, including command overrides. */
import type { PaseoClient } from './client.ts'

type Inspector = Pick<PaseoClient, 'inspectProviderInstallation'>
/** What the check of an agent's command found. */
export type Installation =
  | { availability: 'not-installed' | 'error' }
  | { availability: 'installed'; version?: string }

const missing = 'not_installed'
const installed = 'installed'
const unavailable = 'not-installed'
const failed = 'error'

/** Inspect before anything else is found out. A missing command is terminal for this refresh.
 * @param client Current daemon lease client.
 * @param provider The daemon's identifier of the agent.
 * @returns External installation status without daemon diagnostics or command paths.
 */
export async function inspectInstallation(client: Inspector, provider: string): Promise<Installation> {
  const result = await client.inspectProviderInstallation(provider, { refresh: true })
  const inspection = result.installation?.inspection
  if (result.error !== null || result.provider !== provider || !inspection) {
    return { availability: failed }
  }
  if (inspection.status === missing) {
    return { availability: unavailable }
  }
  if (inspection.status !== installed) {
    return { availability: failed }
  }
  if (inspection.version === undefined) {
    return { availability: installed }
  }
  return { availability: installed, version: inspection.version }
}
