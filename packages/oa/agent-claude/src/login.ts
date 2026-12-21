/** The account as `claude auth status` reports it through the daemon's diagnostic. */
import type { AccountLogin } from '@openatelier/agent-directory-paseo'

// The diagnostic is the provider's rows, ending with Auth (the raw `claude auth status` output, possibly several
// lines), then the two rows the daemon appends (paseo 0.22.2 claude/agent getDiagnostic,
// provider-snapshot-manager getProviderDiagnostic).
const header = 'Claude Code\n'
const authRow = '\n  Auth: '
const modelsRow = '\n  Models: '

/** Only one explicit `loggedIn` answer from the resolved command counts. Anything else is unknown, not signed out.
 * @param diagnostic The daemon's Claude diagnostic.
 * @returns Account state.
 */
export function loginOf(diagnostic: string): AccountLogin {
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
