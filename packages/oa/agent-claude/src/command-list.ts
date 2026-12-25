/**
 * The commands Claude Code has when it is started by a connection's own command. The daemon asks a Session that does not
 * exist yet without its plugin (paseo 0.22.2 listDraftCommands), so it would always start the command it found itself, on
 * the user's own account. This asks as the Agent SDK does for `supportedCommands` and `supportedModels`: the first control
 * request of the stream-JSON protocol, which sends nothing to a model and leaves no transcript (measured on 2.1.354).
 */
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import type { ModelEntry } from '@openatelier/agent-contracts/public'
import { askCommand, type Question, type ReportedCommand } from '@openatelier/agent-directory-paseo'
import { type Fields, fieldsIn, fieldsOf, listOf, textOf } from '@openatelier/agent-directory/parsing'

const initialize = { type: 'control_request', request_id: 'commands', request: { subtype: 'initialize' } }
const streams = ['--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json']
/** As the daemon starts a Session, as far as the list depends on it. */
const asSession = [...streams, '--setting-sources=user,project,local', '--permission-mode=default', '--permission-prompt-tool=stdio']
/** With nothing of the user's that would run or be kept. */
const bare = [
  ...streams, '--tools=', '--setting-sources=user', '--strict-mcp-config', '--no-session-persistence', '--settings', '{"disableAllHooks":true}',
]
/** What the daemon calls a command in the list of a running Session; it calls everything else there a skill. */
const plainCommands = new Set(['clear', 'compact', 'context', 'debug', 'extra-usage', 'heapdump', 'init', 'loop', 'schedule', 'usage'])

/** @param response What it says of itself.
 * @returns The commands a user can give, without those Claude Code keeps for itself.
 */
function commandsIn(response: Fields): ReportedCommand[] {
  return listOf(response.commands).map(fieldsOf).flatMap((command) => {
    const name = textOf(command.name)
    if (name === undefined || name.startsWith('__')) return []
    return [{
      name, description: textOf(command.description) ?? '', argumentHint: textOf(command.argumentHint) ?? '',
      kind: plainCommands.has(name) ? 'command' as const : 'skill' as const,
    }]
  })
}

/** @param line The command with all its arguments.
 * @param started Where and with what it is started.
 * @returns What it says of itself before a conversation.
 * @throws When it does not start, or gives no answer in time.
 */
async function asked(line: readonly string[], started: Omit<Question, 'input' | 'answersOn'>): Promise<Fields> {
  return askCommand(line, { ...started, input: `${JSON.stringify(initialize)}\n` }, async (output) => {
    for await (const text of createInterface({ input: output })) {
      // A line of a launcher's own is none of the protocol.
      const message = fieldsIn(text)
      if (message.type !== 'control_response') continue
      const response = fieldsOf(message.response)
      if (response.subtype === 'success') return fieldsOf(response.response)
      break
    }
    throw /* plain-error: The adapter reports it as the reason. */ new Error('The command of this model provider did not say what it has')
  })
}

/** @param line The connection's command and its first arguments.
 * @param environment Variables of the connection.
 * @param directory Where a Session would start. Hooks there may run.
 * @param signal Ends the question for a caller who left.
 * @returns Its commands there.
 * @throws When it does not start, or gives no answer in time.
 */
export async function listCommands(
  line: readonly [string, ...string[]], environment: Readonly<Record<string, string>>, directory: string, signal?: AbortSignal,
): Promise<ReportedCommand[]> {
  return commandsIn(await asked([...line, ...asSession], { environment, directory, ...(signal ? { signal } : {}) }))
}

/** @param line The connection's command and its first arguments.
 * @param environment Variables of the connection.
 * @returns The models it offers, by the ids that go on meaning the same model: `opus` is another one after an update.
 * @throws When it does not start, or gives no answer in time.
 */
export async function listModels(
  line: readonly [string, ...string[]], environment: Readonly<Record<string, string>>,
): Promise<ModelEntry[]> {
  const { models } = await asked([...line, ...bare], { environment, directory: tmpdir() })
  const listed = listOf(models).map(fieldsOf).flatMap((model): ModelEntry[] => {
    const id = textOf(model.resolvedModel) ?? textOf(model.value)
    if (id === undefined || !id.startsWith('claude-')) return []
    const strengths = listOf(model.supportedEffortLevels).flatMap(level => textOf(level) ?? [])
    return [{
      id, label: textOf(model.displayName) ?? id, description: textOf(model.description) ?? '',
      strengths: strengths.map(level => ({ id: level, label: level, description: '' })),
    }]
  })
  return listed.filter(({ id }, index) => listed.findIndex(model => model.id === id) === index)
}
