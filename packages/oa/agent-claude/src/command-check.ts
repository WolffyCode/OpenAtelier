/** What the command of a connection says of itself: its version and whether it is signed in. */
import { realpath } from 'node:fs/promises'
import { text } from 'node:stream/consumers'
import { askCommand, type CommandCheck } from '@openatelier/agent-directory-paseo'
import { fieldsIn, textOf } from '@openatelier/agent-directory/parsing'

/** Mismatches the log has, since a connection with one is asked again and again. */
const told = new Set<string>()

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

/** Ask a command that starts Claude Code about itself.
 * @param id The connection.
 * @param line The command and its first arguments.
 * @param environment Variables of the connection.
 * @param configDirectory The configuration directory the deployment names for it.
 * @returns Its version, and what is wrong with it. The output itself, which names the account, is not kept.
 */
export async function checkCommand(
  id: string, line: readonly string[], environment: Readonly<Record<string, string>>, configDirectory: string,
): Promise<CommandCheck> {
  const [versionText = '', statusText = ''] = await Promise.all([
    // `auth status` answers with a failure when signed out, so only what is printed counts.
    ['--version'], ['auth', 'status'],
  ].map(more => askCommand([...line, ...more], { environment }, text).catch(() => '')))
  const version = /(\d+\.\d+\.\d+)\s+\(Claude Code\)/u.exec(versionText)?.[1]
  const status = statusIn(statusText)
  if (version === undefined || status === undefined) {
    return { ...(version === undefined ? {} : { version }), problem: 'command-failed' }
  }
  const { directory, isSignedIn } = status
  if (directory !== undefined && await realPathOf(directory) !== await realPathOf(configDirectory)) {
    // The paths are for whoever writes the deployment's settings; the interface only says that they differ.
    const warning = `Connection ${id} is configured with ${configDirectory}, but its command uses ${directory}`
    if (!told.has(warning)) process.emitWarning(warning)
    told.add(warning)
    return { version, problem: 'directory-mismatch' }
  }
  return { version, ...(isSignedIn ? {} : { problem: 'signed-out' }) }
}
