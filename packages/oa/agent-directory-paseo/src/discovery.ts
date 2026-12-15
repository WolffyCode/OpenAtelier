/** Claude discovery uses the daemon's executable resolution, including command overrides. */
import type { Login } from '@openatelier/agent-contracts/public'
import type { PaseoClient } from './client.ts'

type Inspector = Pick<PaseoClient, 'inspectProviderInstallation'>
type Diagnostics = Pick<PaseoClient, 'getProviderDiagnostic'>
type Installation =
  | { availability: 'not-installed' | 'error' }
  | { availability: 'installed'; version?: string }

/** Paseo's identifier for Claude Code. */
export const claude = 'claude' as const
const missing = 'not_installed'
const installed = 'installed'
const unavailable = 'not-installed'
const failed = 'error'
// Paseo appends `claude auth status` output as the last diagnostic row (claude/agent.ts getDiagnostic).
const authRow = '\n  Auth: '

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

/** Only an explicit `loggedIn` answer from the resolved command counts. Unparsed output is unknown, not signed out.
 * @param client Current daemon lease client.
 * @returns Account state without keeping the command output.
 */
export async function readLogin(client: Diagnostics): Promise<Extract<Login, 'authenticated' | 'required' | 'unknown'>> {
  const { diagnostic } = await client.getProviderDiagnostic(claude)
  const start = diagnostic.lastIndexOf(authRow)
  if (start < 0) {
    return 'unknown'
  }
  let status: unknown
  try {
    status = JSON.parse(diagnostic.slice(start + authRow.length))
  } catch {
    // A wrapper or an older Claude Code may print text. Neither establishes the account state.
    return 'unknown'
  }
  const loggedIn = typeof status === 'object' && status !== null && 'loggedIn' in status ? status.loggedIn : undefined
  if (typeof loggedIn !== 'boolean') {
    return 'unknown'
  }
  return loggedIn ? 'authenticated' : 'required'
}
