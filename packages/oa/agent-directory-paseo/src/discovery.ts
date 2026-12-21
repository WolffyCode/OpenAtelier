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
// The diagnostic is the provider's rows, ending with Auth (the raw `claude auth status` output, possibly several
// lines), then the two rows the daemon appends (paseo@f2d79300 claude/agent.ts getDiagnostic,
// provider-snapshot-manager.ts getProviderDiagnostic).
const header = 'Claude Code\n'
const authRow = '\n  Auth: '
const modelsRow = '\n  Models: '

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

/** Only one explicit `loggedIn` answer from the resolved command counts. Anything else is unknown, not signed out.
 * @param diagnostic The daemon's Claude diagnostic.
 * @returns Account state.
 */
export function loginFromDiagnostic(diagnostic: string): Extract<Login, 'authenticated' | 'required' | 'unknown'> {
  const start = diagnostic.indexOf(authRow)
  const end = diagnostic.indexOf(modelsRow, start)
  const isOneAuthRow = start >= 0 && diagnostic.indexOf(authRow, start + authRow.length) < 0
  if (!diagnostic.startsWith(header) || !isOneAuthRow || end < 0) {
    return 'unknown'
  }
  let status: unknown
  try {
    status = JSON.parse(diagnostic.slice(start + authRow.length, end))
  } catch {
    // Text, or JSON mixed with other output, does not establish the account state.
    return 'unknown'
  }
  const loggedIn = typeof status === 'object' && status !== null && 'loggedIn' in status ? status.loggedIn : undefined
  if (typeof loggedIn !== 'boolean') {
    return 'unknown'
  }
  return loggedIn ? 'authenticated' : 'required'
}

/** The daemon refreshes its global snapshot while it builds the diagnostic, so the caller protects this call as a probe.
 * @param client Current daemon lease client.
 * @returns Account state without keeping the command output.
 */
export async function readLogin(client: Diagnostics): Promise<Extract<Login, 'authenticated' | 'required' | 'unknown'>> {
  const { diagnostic } = await client.getProviderDiagnostic(claude)
  return loginFromDiagnostic(diagnostic)
}
