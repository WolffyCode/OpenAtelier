/** What the command of a connection says of itself: its version and whether it is signed in. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { CommandCheck } from '@openatelier/agent-directory-paseo'

const run = promisify(execFile)
/** A launcher may bring its account up to date over the network before it answers. */
const answerMs = 30_000
/** What a command needs besides its own variables: to be found, to find its files and to reach the network. */
const inherited = [
  'HOME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
]

/** @param line The command and its first arguments.
 * @param more Arguments of the question.
 * @param environment Variables of the connection.
 * @returns What it printed, also when it exits with a failure, as `auth status` does when signed out; empty when it did
 * not start or answer in time.
 */
async function outputOf(line: readonly string[], more: readonly string[], environment: Readonly<Record<string, string>>): Promise<string> {
  const [command = '', ...fixed] = line
  const own = Object.fromEntries(inherited.flatMap((name) => {
    const value = process.env[name]
    return value === undefined ? [] : [[name, value]]
  }))
  try {
    const { stdout } = await run(command, [...fixed, ...more], { env: { ...own, ...environment }, timeout: answerMs })
    return stdout
  } catch (error) {
    return error instanceof Error && 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : ''
  }
}

/** @param output What `auth status` printed.
 * @returns Whether it is signed in, or undefined when it does not say, as when the command never got to Claude Code.
 */
function signedIn(output: string): boolean | undefined {
  // A launcher may print a line of its own first.
  const start = output.indexOf('{')
  let status: unknown
  try {
    status = JSON.parse(output.slice(Math.max(start, 0)))
  } catch {
    // Text without an answer establishes nothing.
    return undefined
  }
  const loggedIn = typeof status === 'object' && status !== null && 'loggedIn' in status ? status.loggedIn : undefined
  return typeof loggedIn === 'boolean' ? loggedIn : undefined
}

/** @param line The command and its first arguments.
 * @param environment Variables of the connection.
 * @returns Its version, and what keeps it from running. The output itself, which names the account, is not kept.
 */
export async function checkCommand(line: readonly string[], environment: Readonly<Record<string, string>>): Promise<CommandCheck> {
  const [versionText, statusText] = await Promise.all([
    outputOf(line, ['--version'], environment), outputOf(line, ['auth', 'status'], environment),
  ])
  const version = /(\d+\.\d+\.\d+)\s+\(Claude Code\)/u.exec(versionText)?.[1]
  const isSignedIn = signedIn(statusText)
  if (version === undefined || isSignedIn === undefined) {
    return { ...(version === undefined ? {} : { version }), problem: 'command-failed' }
  }
  return { version, ...(isSignedIn ? {} : { problem: 'signed-out' }) }
}
