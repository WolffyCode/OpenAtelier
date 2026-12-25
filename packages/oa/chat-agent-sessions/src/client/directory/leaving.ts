/** Looks again for agents whose background process waits for an earlier one to end, which nothing tells of. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AgentEntry } from '@openatelier/agent-contracts/public'

const LOOK_AGAIN_MS = 10_000

/**
 * Have the Host try again for as long as that is why an agent is away.
 * @param agents - the agents.
 * @param refresh - has the Host try; settles once it did, whatever came of it.
 * @returns the disposer.
 */
export function followLeaving(agents: HostObservable<readonly AgentEntry[]>, refresh: () => Promise<unknown>): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let isOver = false
  const look = (): void => {
    const isWaiting = !isOver && agents.getSnapshot().some(({ unreachable }) => unreachable === 'leaving')
    if (!isWaiting || timer !== undefined) return
    timer = setTimeout(() => {
      void refresh().finally(() => {
        timer = undefined
        look()
      })
    }, LOOK_AGAIN_MS)
  }
  const stop = agents.subscribe(look)
  look()
  return () => {
    isOver = true
    stop()
    clearTimeout(timer)
  }
}
