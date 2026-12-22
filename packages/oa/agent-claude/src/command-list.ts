/**
 * The commands Claude Code has when it is started by a connection's own command. The daemon asks a Session that does not
 * exist yet without its plugin (paseo 0.22.2 listDraftCommands), so it would always start the command it found itself, on
 * the user's own account. This asks as the Agent SDK does for `supportedCommands`: the first control request of the
 * stream-JSON protocol, which sends nothing to a model and leaves no transcript (measured on 2.1.354).
 */
import { createInterface } from 'node:readline'
import type { ReportedCommand } from '@openatelier/agent-directory-paseo'
import { type Fields, fieldsIn, fieldsOf, listOf, textOf } from '@openatelier/agent-directory/parsing'
import { askCommand } from './bounded-command.ts'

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
 * @param signal Ends the question for a caller who left.
 * @returns Its commands there.
 * @throws When it does not start, or gives no answer in time.
 */
export async function listCommands(
  line: readonly [string, ...string[]], environment: Readonly<Record<string, string>>, directory: string, signal?: AbortSignal,
): Promise<ReportedCommand[]> {
  const input = `${JSON.stringify(question)}\n`
  return askCommand([...line, ...protocol], { environment, directory, input, ...(signal ? { signal } : {}) }, async (output) => {
    for await (const text of createInterface({ input: output })) {
      // A line of a launcher's own is none of the protocol.
      const message = fieldsIn(text)
      if (message.type !== 'control_response') continue
      const response = fieldsOf(message.response)
      if (response.subtype === 'success') return commandsIn(response)
      break
    }
    throw /* plain-error: The adapter reports it as the reason. */ new Error('The command of this model provider did not list its commands')
  })
}
