import type { AgentDirectory } from '@openatelier/contracts-backend'
import { isAgentBusy, type PaseoRuntime } from '@openatelier/paseo-service-runtime'
import { untilEnded } from './access.ts'

const answerMs = 2_000
const pageSize = 200

/**
 * The conversations that a quit would cut off, exactly as Paseo lists them.
 * @returns Null when Paseo does not answer in time. A service that hangs must not keep the user from quitting.
 */
export async function interrupted(runtime: PaseoRuntime): Promise<AgentDirectory['entries'] | null> {
  const asking = new AbortController()
  const deadline = AbortSignal.timeout(answerMs)
  try {
    const { client } = await runtime.connect(deadline, asking.signal)
    const busy: AgentDirectory['entries'] = []
    let cursor: string | null | undefined
    do {
      const page = { limit: pageSize, ...cursor && { cursor } }
      const { entries, pageInfo } = await untilEnded(deadline, () => client.fetchAgents({ page }))
      busy.push(...entries.filter(({ agent: { status, backgroundWork = null, waitingOn = null } }) =>
        isAgentBusy({ status, backgroundWork, waitingOn })))
      cursor = pageInfo.hasMore ? pageInfo.nextCursor : null
    } while (cursor)
    return busy
  } catch (error) {
    // The message can quote a conversation. Its kind is enough here.
    console.warn('OpenAtelier: 退出前没问到正在跑的对话', (error as Error).name)
    return null
  } finally {
    asking.abort()
  }
}
