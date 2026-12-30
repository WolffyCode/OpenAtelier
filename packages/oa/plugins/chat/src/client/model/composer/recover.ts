import { methods } from '@openatelier/contracts-backend'
import type { CreationItem, CreationQuery, CreationSnapshot, PluginStream } from '@openatelier/contracts-backend'
import type { ChatCalls } from '../types.ts'

/** Only the original request can start work. A null snapshot still has a subscription to later admissions. */
export function observeCreation(client: ChatCalls, query: CreationQuery,
  receive: (result: CreationSnapshot | 'missing-agent' | null | undefined) => void) {
  let current: PluginStream<CreationItem> | undefined
  let stopped = false

  function stop() {
    if (stopped) return
    stopped = true
    void current?.release().catch(error => globalThis.reportError(error))
  }

  async function read() {
    if (stopped) return
    try {
      current = client.subscribe(methods.watchCreation, [query])
      for await (const { value } of current) {
        if (stopped) return
        if (value === null) {
          receive(null)
          continue
        }
        if (value.kind !== query.kind || value.idempotencyKey !== query.idempotencyKey) break
        if (value.outcomeUnknown) {
          const { agentId } = value
          if (!agentId) break
          const found = await client.invoke(methods.get, [{ agentId }])
          if (stopped) return
          if (found === null) return receive('missing-agent')
          if (found?.agent.id !== agentId) break
          return receive({ ...value, phase: 'completed', agent: found.agent })
        }
        receive(value)
        if (value.phase === 'completed' || value.phase === 'failed') return
      }
    } catch {
      // The read itself failed. Never interpret that as an absent receipt.
    }
    if (!stopped) receive(undefined)
  }
  void Promise.resolve().then(read)
  return stop
}
