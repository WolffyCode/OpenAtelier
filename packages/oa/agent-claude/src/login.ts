/** The account as `claude auth status` reports it through the daemon's diagnostic. */
import { join } from 'node:path'
import type { AccountLogin } from '@openatelier/agent-directory-paseo'
import { type Fields, fieldsOf, readFields } from '@openatelier/agent-directory/parsing'
import { type ClaudeFiles, projectSettings } from './settings-files.ts'

// The diagnostic is the provider's rows, ending with Auth (the raw `claude auth status` output, possibly several
// lines), then the two rows the daemon appends (paseo 0.22.4 claude/agent getDiagnostic,
// provider-snapshot-manager getProviderDiagnostic).
const header = 'Claude Code\n'
const authRow = '\n  Auth: '
const modelsRow = '\n  Models: '
// `claude auth status` exits 1 when signed out (2.1.354), and the daemon then puts the failure's own one-line message after
// what the command printed (paseo 0.22.4 claude/agent resolveClaudeAuth: stdout, then stderr or the error's message).
const failedRun = /\nCommand failed: [^\n]*$/u

/** Only one explicit `loggedIn` answer from the resolved command counts. Anything else is unknown, not signed out.
 * A sign-out is never certain: `claude auth status` (2.1.354) leaves out a token or key in the `env` of a project's settings,
 * also in that project, and the daemon asks it in no project at all, where an `apiKeyHelper` of a project is left out too.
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
    status = JSON.parse(diagnostic.slice(start + authRow.length, end).replace(failedRun, ''))
  } catch {
    // Text, or JSON mixed with other output, does not establish the account state.
    return 'unknown'
  }
  const loggedIn = typeof status === 'object' && status !== null && 'loggedIn' in status ? status.loggedIn : undefined
  if (typeof loggedIn !== 'boolean') {
    return 'unknown'
  }
  return loggedIn ? 'authenticated' : 'signed-out'
}

/** The variables Claude Code takes a key from, or another service that has one. */
const keyVariables = [
  /^ANTHROPIC_(?:API_KEY|AUTH_TOKEN|BASE_URL|CUSTOM_HEADERS|BEDROCK|VERTEX|FOUNDRY)/u, /^CLAUDE_CODE_(?:USE_|OAUTH_|API_KEY)/u,
]
/** The settings that name a command which gets one. */
const keySettings = ['apiKeyHelper', 'proxyAuthHelper', 'awsCredentialExport', 'awsAuthRefresh', 'gcpAuthRefresh']

function isKeyVariable(name: string): boolean {
  return keyVariables.some(known => known.test(name))
}

function holdsKey(settings: Fields): boolean {
  return keySettings.some(name => settings[name] !== undefined) || Object.keys(fieldsOf(settings.env)).some(isKeyVariable)
}

/** What a Session is started with and reads. */
export interface KeySources {
  /** Names of the variables the user has it started with. */
  readonly variables: readonly string[]
  /** The settings it is started with. */
  readonly settings: string | undefined
  /** Claude Code's own files. */
  readonly files: Pick<ClaudeFiles, 'settings'>
  /** Where it works. */
  readonly directory: string | undefined
}

/** `claude auth status` leaves some places out where a key can be (`loginOf`), and is not started with all a Session is.
 * @param sources Those places.
 * @returns Whether a key may be in one of them. One that cannot be read may have it.
 */
export async function mayHaveKey({ variables, settings, files, directory }: KeySources): Promise<boolean> {
  if (variables.some(isKeyVariable)) return true
  const project = directory === undefined ? [] : projectSettings.map(name => join(directory, name))
  try {
    const read = await Promise.all([files.settings, ...project].map(path => readFields(path)))
    const given = settings === undefined ? {} : fieldsOf(JSON.parse(settings))
    return [given, ...read].some(fields => fields !== undefined && holdsKey(fields))
  } catch {
    // Not to be read, or no JSON: Claude Code may see more in it than is seen here.
    return true
  }
}
