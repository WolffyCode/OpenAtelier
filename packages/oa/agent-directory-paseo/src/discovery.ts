/** Discovery uses the daemon's executable resolution, including command overrides. */
import type { AccountLogin, PaseoAgent } from './agent.ts'
import type { PaseoClient } from './client.ts'

type Inspector = Pick<PaseoClient, 'inspectProviderInstallation'>
type Diagnostics = Pick<PaseoClient, 'getProviderDiagnostic'>
/** What the check of an agent's command found. */
export type Installation =
  | { availability: 'not-installed' | 'error' }
  | { availability: 'installed'; version?: string }

const missing = 'not_installed'
const installed = 'installed'
const unavailable = 'not-installed'
const failed = 'error'

/** Inspect before requesting authentication or models. A missing command is terminal for this refresh.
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

/** The daemon refreshes its global snapshot while it builds the diagnostic, so the caller protects this call as a probe.
 * @param client Current daemon lease client.
 * @param agent The agent whose account is read.
 * @returns Account state without keeping the command output; unknown for an agent without an account of its own.
 */
export async function readLogin(client: Diagnostics, agent: PaseoAgent): Promise<AccountLogin> {
  if (agent.hasOwnAccount === false) return 'unknown'
  const { diagnostic } = await client.getProviderDiagnostic(agent.provider)
  // The daemon looks where the agent usually keeps its sign-in.
  return agent.place?.places === undefined ? agent.loginOf(diagnostic) : 'unknown'
}
