/**
 * What another command that starts Codex says of itself: its version and whether it is signed in.
 * @module @openatelier/agent-codex/command-check
 */
import { text } from 'node:stream/consumers'
import { askCommand, type CommandCheck } from '@openatelier/agent-directory-paseo'

/** `codex login status` (codex-rs/cli/src/login.rs, c320b5c69e) tells it in words on its error output, for each way to sign in. */
const signedIn = /^(?:Logged in using |API key configured)/mu
const signedOut = /^Not logged in\s*$/mu

/** Ask a command that starts Codex about itself.
 * @param line - the command and its first arguments.
 * @param environment - variables it is started with, its Codex home among them.
 * @returns its version, and what is wrong with it. What it printed, which may have the ends of a key, is not kept.
 */
export async function checkCommand(line: readonly string[], environment: Readonly<Record<string, string>>): Promise<CommandCheck> {
  const [versionText, statusText] = await Promise.all([
    askCommand([...line, '--version'], { environment }, text).catch(() => ''),
    // It answers with a failure when nobody is signed in, so only what is printed counts.
    askCommand([...line, 'login', 'status'], { environment, answersOn: 'stderr' }, text).catch(() => ''),
  ])
  const version = /^codex\S* (\d+\.\d+\.\d+\S*)/mu.exec(versionText)?.[1]
  const isSignedOut = signedOut.test(statusText)
  if (version === undefined || !isSignedOut && !signedIn.test(statusText)) {
    return { ...(version === undefined ? {} : { version }), problem: 'command-failed' }
  }
  return { version, ...(isSignedOut ? { problem: 'signed-out' } : {}) }
}
