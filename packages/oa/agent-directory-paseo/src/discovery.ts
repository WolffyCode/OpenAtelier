/** Claude discovery uses the daemon's executable resolution, including command overrides. */
import type { createHostClient } from '@getpaseo/client/node'

type Inspector = Pick<ReturnType<typeof createHostClient>, 'inspectProviderInstallation'>
type Installation =
  | { availability: 'not-installed' | 'error' }
  | { availability: 'installed'; version?: string }

const claude = 'claude'
const missing = 'not_installed'
const installed = 'installed'
const unavailable = 'not-installed'
const failed = 'error'

/** Inspect before requesting authentication or models. A missing command is terminal for this refresh.
 * @param client Current daemon lease client.
 * @returns External installation status without daemon diagnostics or command paths.
 */
export async function inspectClaude(client: Inspector): Promise<Installation> {
  const result = await client.inspectProviderInstallation(claude, { refresh: true })
  const inspection = result.installation?.inspection
  if (result.error !== null || result.provider !== claude || !inspection) {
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
