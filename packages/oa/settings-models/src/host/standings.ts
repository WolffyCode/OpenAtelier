/** Turning a CLI off, removing it and taking it back. What is kept of that is the agent directory's to say. */
import type { Context } from '@deepseek-ai/cordis'
import type { ScheduleCatalogEntry } from '@deepseek-ai/dsh-schedule'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentStanding } from '@openatelier/agent-directory'
import type { AgentId, SessionEntry } from '@openatelier/agent-contracts/public'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ProviderSettings, RemovalEffects } from '../types.ts'
import type { Row, RowConfig } from './rows.ts'

const STOP_MS = 15_000

function standingsIn({ standings }: RowConfig): Readonly<Record<string, AgentStanding>> {
  return (standings ?? {}) as Readonly<Record<string, AgentStanding>>
}

/** The CLIs the user turned off or removed, and what depends on one. */
export class Standings {
  /**
   * @param ctx - reaches the conversations and the scheduled tasks.
   * @param row - the agent directory's configuration.
   */
  constructor(private readonly ctx: Context, private readonly row: Row) {}

  /**
   * @param cliId - a CLI.
   * @returns what the user did with it; undefined for one that is offered.
   */
  of(cliId: string): AgentStanding | undefined {
    return standingsIn(this.row.read())[cliId]
  }

  /**
   * @param cliId - a CLI.
   * @param standing - what it is from now on; undefined to offer it.
   */
  async set(cliId: string, standing: AgentStanding | undefined): Promise<void> {
    await this.row.write((config) => {
      const { [cliId]: _before, ...others } = standingsIn(config)
      return { ...config, standings: { ...others, ...standing === undefined ? {} : { [cliId]: standing } } }
    })
  }

  /**
   * Keep what providers were called that are about to go, for the conversations on them.
   * @param cliId - their CLI.
   * @param providers - the providers.
   */
  async remember(cliId: string, providers: readonly Pick<ProviderSettings, 'id' | 'name'>[]): Promise<void> {
    if (providers.length === 0) return
    await this.row.write((config) => {
      const former = (config.formerSuppliers ?? {}) as Readonly<Record<string, Readonly<Record<string, string>>>>
      const names = Object.fromEntries(providers.map(({ id, name }) => [id, name]))
      return { ...config, formerSuppliers: { ...former, [cliId]: { ...former[cliId], ...names } } }
    })
  }

  /**
   * @param cliId - a CLI.
   * @param isScheduled - scheduled tasks run in its conversations.
   * @returns what removing it would do.
   */
  async effects(cliId: string, isScheduled: boolean): Promise<RemovalEffects> {
    const [conversations, tasks] = await Promise.all([this.conversations(cliId), isScheduled ? this.activeTasks() : []])
    return { running: conversations.filter(isRunning).length, conversations: conversations.length, tasks: tasks.length }
  }

  /**
   * Stop what runs, before the CLI is gone.
   * @param cliId - the CLI.
   * @param isEmbedded - its conversations are this Host's own.
   */
  async stop(cliId: string, isEmbedded: boolean): Promise<void> {
    const signal = AbortSignal.timeout(STOP_MS)
    const running = (await this.conversations(cliId)).filter(isRunning)
    const stopped = running.map(async ({ ref }) => {
      if (isEmbedded) this.ctx.sessionController.cancel({ sessionId: brandString<SessionId>(ref.id) })
      else await this.ctx.oaAgentDirectory.conversation.cancel(ref, signal)
    })
    for (const result of await Promise.allSettled(stopped)) {
      // One that ended by itself meanwhile has nothing to stop, and one that does not answer must not keep the CLI.
      if (result.status === 'rejected') this.ctx.logger.warn('settings-models: a conversation of a removed CLI was not stopped', result.reason)
    }
    if (!isEmbedded) return
    const { schedule } = this.ctx
    for (const { id } of await this.activeTasks()) await schedule.edit({ action: 'update', id, patch: { active: false } })
  }

  private async activeTasks(): Promise<readonly ScheduleCatalogEntry[]> {
    return (await this.ctx.schedule.catalog()).filter(({ status }) => status === 'active')
  }

  private conversations(cliId: string): Promise<readonly SessionEntry[]> {
    const { oaAgentDirectory, oaHostSource } = this.ctx
    const query = { hostId: oaHostSource.local().id, agentId: brandString<AgentId>(cliId), archived: false }
    return oaAgentDirectory.index.list(query, AbortSignal.timeout(STOP_MS))
  }
}

function isRunning({ status }: SessionEntry): boolean {
  return status === 'running' || status === 'needs-input'
}
