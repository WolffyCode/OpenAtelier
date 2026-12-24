/** Provides local delegation tools to a CLI Session. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { DelegationLaunch } from '@openatelier/agent-contracts/host'
import type {} from '@openatelier/agent-directory'
import { Notifications } from './notifications.ts'
import { listen } from './server.ts'
import { Delegation } from './tools.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    oaAgentDelegation: DelegationLaunch
  }
}

/** Local launch settings. */
export const name = 'oaAgentDelegation'
/** The directory owns all Session data. */
export const inject = ['oaAgentDirectory', 'oaHostSource']

/** Per-root limits, excluding the root itself. */
export interface Config {
  /** How many levels of children a root Session may have under it. */
  maxDepth: number
  /** How many children of one root may work at the same time. */
  maxRunning: number
  /** How many children one root may have that are not archived. */
  maxOpen: number
}

/** Enforce limits at execution even when a caller keeps an earlier tool list. */
export const Config: z<Config> = z.object({
  maxDepth: z.natural().default(2),
  maxRunning: z.natural().default(5),
  maxOpen: z.natural().default(20),
})

/** @param ctx Local Host services.
 * @param config Limits for each family of Sessions.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const root = process.env.OA_DATA_ROOT
  if (!root) throw /* plain-error: Missing deployment root. */ new Error('OA_DATA_ROOT is required')
  const hostId = ctx.oaHostSource.local().id
  const tasks = new Notifications(root, ctx.oaAgentDirectory, hostId)
  const tools = new Delegation(ctx.oaAgentDirectory, hostId, config, tasks)
  const service = await listen(root, tools)
  ctx.effect(() => () => {
    tasks.close()
    tools.close()
    service.close()
  })
  await tasks.start()
  ctx.provide(name, { launch: service.launch })
}
