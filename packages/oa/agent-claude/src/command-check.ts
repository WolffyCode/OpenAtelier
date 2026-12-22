/** What the command of a connection says of itself: its version and whether it is signed in. */
import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { CommandCheck } from '@openatelier/agent-directory-paseo'
import { fieldsIn, textOf } from '@openatelier/agent-directory/parsing'

const run = promisify(execFile)
/** A launcher may bring its account up to date over the network before it answers. */
const answerMs = 30_000
/** What a command needs besides its own variables: to be found, to find its files and to reach the network. */
const inherited = [
  'HOME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
]

/** @param environment Variables of the connection.
 * @returns The whole environment its command is started in from here.
 */
export function environmentOf(environment: Readonly<Record<string, string>>): Record<string, string> {
  const own = Object.fromEntries(inherited.flatMap((name) => {
    const value = process.env[name]
    return value === undefined ? [] : [[name, value]]
  }))
  return { ...own, ...environment }
}

/** @param line The command and its first arguments.
 * @param more Arguments of the question.
 * @param environment Variables of the connection.
 * @returns What it printed, also when it exits with a failure, as `auth status` does when signed out; empty when it did
 * not start or answer in time.
 */
async function outputOf(line: readonly string[], more: readonly string[], environment: Readonly<Record<string, string>>): Promise<string> {
  const [command = '', ...fixed] = line
  try {
    const { stdout } = await run(command, [...fixed, ...more], { env: environmentOf(environment), timeout: answerMs })
    return stdout
  } catch (error) {
    return error instanceof Error && 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : ''
  }
}

/** What `auth status` says. */
interface AccountStatus {
  readonly isSignedIn: boolean
  /** The configuration directory it goes by, which 2.1.354 names. */
  readonly directory: string | undefined
}

/** @param output What `auth status` printed, among lines a launcher may put before and after it.
 * @returns What it says, or undefined when it says nothing, as when the command never got to Claude Code.
 */
function statusIn(output: string): AccountStatus | undefined {
  const lines = output.split('\n')
  const ends = lines.flatMap((line, index) => (line.trimEnd().endsWith('}') ? [index + 1] : []))
  for (const [start, line] of lines.entries()) {
    if (!line.startsWith('{')) continue
    for (const end of ends.filter(after => after > start)) {
      const { loggedIn, configDirectory } = fieldsIn(lines.slice(start, end).join('\n'))
      if (typeof loggedIn === 'boolean') return { isSignedIn: loggedIn, directory: textOf(configDirectory) }
    }
  }
  return undefined
}

/** @param directory A directory.
 * @returns Its real path, or the path as given when it is not there.
 */
function realPathOf(directory: string): Promise<string> {
  return realpath(directory).catch(() => directory)
}

/** @param id The connection.
 * @param line The command and its first arguments.
 * @param environment Variables of the connection.
 * @param configDirectory The configuration directory the deployment names for it.
 * @returns Its version, and what is wrong with it. The output itself, which names the account, is not kept.
 */
export async function checkCommand(
  id: string, line: readonly string[], environment: Readonly<Record<string, string>>, configDirectory: string,
): Promise<CommandCheck> {
  const [versionText, statusText] = await Promise.all([
    outputOf(line, ['--version'], environment), outputOf(line, ['auth', 'status'], environment),
  ])
  const version = /(\d+\.\d+\.\d+)\s+\(Claude Code\)/u.exec(versionText)?.[1]
  const status = statusIn(statusText)
  if (version === undefined || status === undefined) {
    return { ...(version === undefined ? {} : { version }), problem: 'command-failed' }
  }
  const { directory, isSignedIn } = status
  if (directory !== undefined && await realPathOf(directory) !== await realPathOf(configDirectory)) {
    // The paths are for whoever writes the deployment's settings; the interface only says that they differ.
    process.emitWarning(`Connection ${id} is configured with ${configDirectory}, but its command uses ${directory}`)
    return { version, problem: 'directory-mismatch' }
  }
  return { version, ...(isSignedIn ? {} : { problem: 'signed-out' }) }
}
