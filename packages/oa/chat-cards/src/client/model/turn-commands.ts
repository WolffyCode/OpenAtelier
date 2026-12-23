/** Collects the finished commands of each turn from the recorded events; it publishes no row of its own. */
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/types'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { CommandRun } from '../../contract.ts'
import { plainOutput, readCommandLine } from './command-line.ts'

/** A longer output is not read: a card would keep the window busy for something nobody reads to the end. */
const MAX_OUTPUT = 1_000_000
const EXIT_CODE = /\n?\[exit code: (-?\d+)\]\s*$/u

/** The finished commands of one turn, in the order they ended. */
export interface TurnCommands { readonly runs: readonly CommandRun[] }

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationTurnDataMap {
    /** Finished commands, read into cards by `@openatelier/chat-cards`. */
    oaChatCards: TurnCommands
  }
}

interface TurnCommandsState extends TurnCommands {
  readonly turn: number
  readonly commands: ReadonlyMap<string, string>
}

function commandOf(name: string, argsRaw: string): string | undefined {
  if (name !== 'bash') return undefined
  let args: unknown
  try {
    args = JSON.parse(argsRaw)
  } catch (_invalidArguments) {
    // Such a call never ran.
    return undefined
  }
  const command = typeof args === 'object' && args !== null && 'command' in args ? args.command : undefined
  return typeof command === 'string' ? command : undefined
}

/**
 * Read a finished command.
 * @param callId - its call.
 * @param command - the recorded command.
 * @param text - the recorded result, whose last line tells a failing exit code.
 * @param isCut - the first line is the adapter's truncation notice.
 * @returns the run; undefined when it printed too much to read.
 */
export function commandRun(callId: string, command: string, text: string, isCut = false): CommandRun | undefined {
  if (text.length > MAX_OUTPUT) return undefined
  const [, code] = EXIT_CODE.exec(text) ?? []
  return {
    callId, command, isCut, lines: readCommandLine(command), output: plainOutput(text.slice(isCut ? text.indexOf('\n') + 1 : 0).replace(EXIT_CODE, '')),
    ...code === undefined ? {} : { exitCode: Number(code) },
  }
}

/** Gathers the commands of a turn as they end. */
export const turnCommands: ConversationNodeDefinition<TurnCommandsState> = {
  kind: 'oaChatCards',
  match: (event) => {
    if (event.type === 'turn/start') return { id: String(event.data.turn), role: 'start' }
    if (event.type === 'tool/call') return { id: String(event.data.turn), role: 'update' }
    if (event.type === 'tool/result' && isAppendSurfaceEvent(event)) return { id: String(event.data.turn), role: 'update' }
    return null
  },
  start: (_context, match) => {
    if (match.event.type !== 'turn/start') throw /* plain-error: The conversation engine matched the wrong event. */ new Error('oaChatCards start requires turn/start')
    return { turn: match.event.data.turn, commands: new Map(), runs: [] }
  },
  update: ({ state }, { event }) => {
    if (event.type === 'tool/call') {
      const command = commandOf(event.data.name, event.data.arguments)
      if (command === undefined) return state
      return { ...state, commands: new Map(state.commands).set(String(event.data.callId), command) }
    }
    if (event.type !== 'tool/result') return state
    const callId = String(event.data.message.source.callId)
    const command = state.commands.get(callId)
    if (command === undefined) return state
    const text = event.data.message.content.map(part => part.type === 'text' ? part.text : '').join('')
    const meta = event.data.meta
    const run = commandRun(callId, command, text, typeof meta === 'object' && meta !== null && 'truncated' in meta && meta.truncated === true)
    return run === undefined ? state : { ...state, runs: [...state.runs, run] }
  },
  buildLocationData: ({ state }, scope, previous) => {
    if (scope !== 'turn' || state === undefined) return null
    const isSame = previous?.kind === 'turn' && previous.turn === state.turn && previous.key === 'oaChatCards'
      && previous.value.runs === state.runs
    return isSame ? previous : { kind: 'turn', turn: state.turn, key: 'oaChatCards', value: { runs: state.runs } }
  },
}
