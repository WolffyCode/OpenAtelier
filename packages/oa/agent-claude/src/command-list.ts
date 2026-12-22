/**
 * The commands Claude Code has when it is started by a connection's own command. The daemon asks a Session that does not
 * exist yet without its plugin (paseo 0.22.2 listDraftCommands), so it would always start the command it found itself, on
 * the user's own account. This asks as the Agent SDK does for `supportedCommands`: the first control request of the
 * stream-JSON protocol, which sends nothing to a model and leaves no transcript (measured on 2.1.354).
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { ReportedCommand } from '@openatelier/agent-directory-paseo'
import { type Fields, fieldsIn, fieldsOf, listOf, textOf } from '@openatelier/agent-directory/parsing'
import { environmentOf } from './command-check.ts'

/** Hooks of the user that run at the start come before the answer. */
const answerMs = 30_000
/** An idle command ends when its input does. */
const leaveMs = 5_000
const question = { type: 'control_request', request_id: 'commands', request: { subtype: 'initialize' } }
/** As the daemon starts a Session, as far as the list depends on it. */
const protocol = [
  '--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json', '--setting-sources=user,project,local',
  '--permission-mode=default', '--permission-prompt-tool=stdio',
]
/** What the daemon calls a command in the list of a running Session; it calls everything else there a skill. */
const plainCommands = new Set(['clear', 'compact', 'context', 'debug', 'extra-usage', 'heapdump', 'init', 'loop', 'schedule', 'usage'])

/** @param response The answer to the control request.
 * @returns The commands a user can give, without those Claude Code keeps for itself.
 */
function commandsIn(response: Fields): ReportedCommand[] {
  return listOf(fieldsOf(response.response).commands).map(fieldsOf).flatMap((command) => {
    const name = textOf(command.name)
    if (name === undefined || name.startsWith('__')) return []
    return [{
      name, description: textOf(command.description) ?? '', argumentHint: textOf(command.argumentHint) ?? '',
      kind: plainCommands.has(name) ? 'command' as const : 'skill' as const,
    }]
  })
}

/** @param line The connection's command and its first arguments.
 * @param environment Variables of the connection.
 * @param directory Where a Session would start. The user trusts it, since hooks there may run.
 * @returns Its commands there.
 * @throws When it does not start, or gives no answer in time.
 */
export async function listCommands(
  line: readonly [string, ...string[]], environment: Readonly<Record<string, string>>, directory: string,
): Promise<ReportedCommand[]> {
  const [command, ...fixed] = line
  const child = spawn(command, [...fixed, ...protocol], {
    cwd: directory, env: environmentOf(environment), stdio: ['pipe', 'pipe', 'ignore'], timeout: answerMs,
  })
  const failed = new Promise<never>((_resolve, reject) => { child.once('error', reject) })
  // It may be gone before it has read the question, which the missing answer tells.
  child.stdin.on('error', () => {})
  child.stdin.write(`${JSON.stringify(question)}\n`)
  const answered = async (): Promise<ReportedCommand[]> => {
    for await (const text of createInterface({ input: child.stdout })) {
      // A line of a launcher's own is none of the protocol.
      const message = fieldsIn(text)
      if (message.type !== 'control_response') continue
      const response = fieldsOf(message.response)
      if (response.subtype === 'success') return commandsIn(response)
      break
    }
    throw /* plain-error: The adapter reports it as the reason. */ new Error('The command of this connection did not list its commands')
  }
  try {
    return await Promise.race([answered(), failed])
  } finally {
    child.stdin.end()
    // What it still prints must not hold up its end.
    child.stdout.resume()
    const leaving = setTimeout(() => { child.kill('SIGKILL') }, leaveMs)
    child.once('close', () => { clearTimeout(leaving) })
  }
}
