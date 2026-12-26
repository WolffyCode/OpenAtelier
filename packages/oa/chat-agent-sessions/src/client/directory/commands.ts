/** What a directory agent offers after `/`: its own commands as text it reads, and those the interface carries out. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionSourceCommands } from '@deepseek-ai/dsh-api-session-controller/client'
import type { CommandDescriptor, CommandExecution, CommandId } from '@deepseek-ai/dsh-commands/types'
import { errorMessage } from '@deepseek-ai/dsh-error'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type { Command, CommandAction, CommandsQuery } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'
import type { AgentSessionsKey } from '../locales.ts'
import type { RunAction } from '../service.ts'

/** What the commands need to know of the conversation they are for, started or not. */
export interface Speaker {
  /** The agent and directory asked for its commands while the conversation itself reports none; undefined for DSH's own. */
  queryOf(session: SessionId): CommandsQuery | undefined
  /** The list an open conversation reports itself. */
  reportedOf(session: SessionId): readonly Command[] | undefined
  /** Have the agent read a line as the user's message. */
  say(session: SessionId, line: string): Promise<RemoteResult<unknown>>
}

/** What an agent without commands answers: the line is left to the message. */
const WITHOUT_COMMANDS = 'oa/unsupported'

/** What may follow a command the interface carries out. */
const INPUTS = {
  'add-directory': 'command.input.add-directory', effort: 'command.input.effort', export: 'command.input.export',
  model: 'command.input.model', plan: 'command.input.plan', rename: 'command.input.rename',
} as const satisfies Partial<Record<CommandAction, AgentSessionsKey>>

/** Without a value these open the list to choose from, or go on without a message. */
const OPTIONAL_INPUT: ReadonlySet<CommandAction> = new Set(['model', 'effort', 'plan', 'add-directory'])

/** How agents write input that may be left out: `[what]`, or `<optional what>`. */
const OPTIONAL_HINT = /^\[|\boptional\b/iu

/** What the interface says of a command it carries out. */
function wordsOf(action: CommandAction, translate: Translate): Pick<CommandDescriptor, 'description' | 'input'> {
  const description = translate(`command.about.${action}`)
  if (!isWithInput(action)) return { description }
  return { description, input: { hint: translate(INPUTS[action]), ...OPTIONAL_INPUT.has(action) ? { optional: true } : {} } }
}

function isWithInput(action: CommandAction): action is keyof typeof INPUTS {
  return Object.hasOwn(INPUTS, action)
}

function descriptorOf(command: Command, translate: Translate): CommandDescriptor {
  const { name, aliases } = command
  const named = { name, ...aliases.length === 0 ? {} : { aliases } }
  if (command.runner === 'app') return { ...named, ...wordsOf(command.action, translate) }
  const { description, input } = command
  if (input === undefined) return { ...named, description }
  return { ...named, description, input: { ...input, ...OPTIONAL_HINT.test(input.hint) ? { optional: true } : {} } }
}

/** Splits `/name input`; the name ends at the first white space. */
function partsOf(line: string): { readonly name: string; readonly input: string } {
  const [, name = '', input = ''] = /^\/(\S*)\s*([^]*)$/u.exec(line.trim()) ?? []
  return { name, input }
}

/** Lists the commands of a conversation and carries out one of them. */
export class AgentCommands implements SessionSourceCommands {
  private readonly actions = new Map<CommandAction, RunAction>()
  /** What an agent said when its conversation reports no list. */
  private readonly asked = new Map<SessionId, readonly Command[]>()
  private readonly listed = new Set<SessionId>()

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param speaker - the conversations.
   * @param translate - copy of this package.
   */
  constructor(private readonly ctx: Context, private readonly speaker: Speaker, private readonly translate: Translate) {}

  /**
   * Carry out an action of the interface; a command whose action nobody carries out is not offered.
   * @param action - the action.
   * @param run - does it; rejects with the reason in the user's words.
   * @returns the disposer.
   */
  register(action: CommandAction, run: RunAction): () => void {
    this.actions.set(action, run)
    this.changed(...this.listed)
    return () => {
      if (this.actions.get(action) === run) this.actions.delete(action)
      this.changed(...this.listed)
    }
  }

  /** Have the interface ask again, as after the conversation reported another list or its agent changed. */
  changed(...sessions: readonly SessionId[]): void {
    for (const session of sessions) {
      this.asked.delete(session)
      this.ctx.emit('session-sources/commands-changed', session)
    }
  }

  /** Have the interface ask again for what the commands are called in the language chosen now. */
  relabel(): void {
    for (const session of this.listed) this.ctx.emit('session-sources/commands-changed', session)
  }

  async list(session: SessionId): Promise<RemoteResult<readonly CommandDescriptor[]>> {
    const found = await this.offered(session)
    return found.ok ? { ok: true, value: found.value.map(command => descriptorOf(command, this.translate)) } : found
  }

  async execute(session: SessionId, line: string): Promise<RemoteResult<CommandExecution | undefined>> {
    const found = await this.offered(session)
    if (!found.ok) return found
    const { name, input } = partsOf(line)
    const command = found.value.find(candidate => candidate.name === name || candidate.aliases.includes(name))
    if (command === undefined) return { ok: true, value: undefined }
    if (command.runner === 'app' && (command.action === 'close' || command.action === 'new-session') && input !== '') {
      return { ok: true, value: undefined }
    }
    const done = command.runner === 'agent' ? await this.speaker.say(session, line) : await this.act(command.action, session, input)
    if (!done.ok) return done
    return { ok: true, value: { commandId: brandString<CommandId>(randomUUID()), result: { kind: 'success' } } }
  }

  private async act(action: CommandAction, session: SessionId, input: string): Promise<RemoteResult<unknown>> {
    try {
      await this.actions.get(action)?.(session, input)
      return { ok: true, value: undefined }
    } catch (error) {
      return { ok: false, error: new RemoteError('session/source-refused', errorMessage(error), {}, { cause: error }) }
    }
  }

  private async offered(session: SessionId): Promise<RemoteResult<readonly Command[]>> {
    this.listed.add(session)
    const all = this.speaker.reportedOf(session) ?? this.asked.get(session)
    if (all !== undefined) return { ok: true, value: this.possible(all) }
    const query = this.speaker.queryOf(session)
    if (query === undefined) return { ok: true, value: [] }
    const result = await this.ctx.remote.oaAgentCatalog.commands(query)
    // Another connection was chosen meanwhile, which has commands of its own.
    if (!deepEqualJson(this.speaker.queryOf(session), query)) return this.offered(session)
    if (!result.ok) {
      const failure: string = result.error.code
      if (failure === WITHOUT_COMMANDS) return { ok: true, value: [] }
      return { ok: false, error: explained(result.error, this.translate) }
    }
    this.asked.set(session, result.value)
    return { ok: true, value: this.possible(result.value) }
  }

  private possible(commands: readonly Command[]): readonly Command[] {
    return commands.filter(command => command.runner === 'agent' || this.actions.has(command.action))
  }
}
