/** A bounded, single-reader observation of one native agent timeline. */
import {
  BackendError, timelineFrame, type TimelineWatch, type TimelineItem, type WatchOptions, type ProviderSelection,
} from '@openatelier/contracts-backend'
import type { PaseoConnection } from '@openatelier/paseo-service-runtime'
import type { Configuration } from '@openatelier/backend-core-configuration'
import { authorize, requestError } from './access.ts'

type Source = Pick<PaseoConnection, 'workspaceId' | 'ended'> & {
  client: Pick<PaseoConnection['client'], 'observeTimeline'>
}
const maxItems = 128
const maxBytes = 8 * 1024 * 1024

/** @param config Local settings for checking native snapshots.
 * @param agentId Single authorized target.
 * @param options Cursor for this target only.
 * @param acquire Verifies access on the connection that will own the observation.
 * @param disposed Removes the released handle from its bridge.
 * @returns A stream whose release also works before native subscription confirmation.
 */
export function watch(config: Configuration, agentId: string, options: WatchOptions | undefined,
  acquire: (signal: AbortSignal) => Promise<{ connection: Source; provider: ProviderSelection }>, disposed: () => void): TimelineWatch {
  const controller = new AbortController()
  const { signal } = controller
  const queue: { item: TimelineItem; size: number }[] = []
  let bytes = 0
  let wake = Promise.withResolvers<void>()
  let failure: BackendError | undefined
  let closing: Promise<void> | undefined
  let claimed = false
  let observation: ReturnType<PaseoConnection['client']['observeTimeline']> | undefined
  let unsubscribe: (() => void) | undefined

  function fail(error: BackendError) {
    if (signal.aborted) return
    failure = error
    void release().catch(() => { failure = new BackendError('oa:error.internal') })
  }

  function push(item: TimelineItem, connection: Source, provider: ProviderSelection) {
    if (signal.aborted) return
    try {
      const id = observation?.subscriptionId
      const source = item.kind === 'oa:snapshot' ? item.value.subscriptionId : item.value.payload.subscriptionId
      if (!id || (source !== undefined && source !== id)) throw new BackendError('oa:error.forbidden')
      timelineFrame(id, agentId, item)
      if (item.kind === 'oa:snapshot') {
        const agent = item.value.agents?.[agentId]
        if (agent && authorize(config, connection, agentId, agent).id !== provider.id) {
          throw new BackendError('oa:error.forbidden')
        }
      } else if (item.value.type === 'agent_stream' && item.value.payload.event.provider !== provider.id) {
        throw new BackendError('oa:error.forbidden')
      }
      const size = Buffer.byteLength(JSON.stringify(item))
      if (queue.length >= maxItems || bytes + size > maxBytes) throw new BackendError('oa:error.overflow')
      bytes += size
      queue.push({ item, size })
      wake.resolve()
    } catch (error) {
      fail(error instanceof BackendError ? error : new BackendError('oa:error.internal'))
    }
  }

  async function start() {
    const { connection, provider } = await acquire(signal)
    if (signal.aborted) return
    if (connection.ended.aborted) throw new BackendError('oa:error.offline')
    connection.ended.addEventListener('abort', () => fail(new BackendError('oa:error.offline')), { signal })
    observation = connection.client.observeTimeline([agentId], options)
    unsubscribe = observation.subscribe({
      snapshot: value => push({ kind: 'oa:snapshot', value }, connection, provider),
      update(value) {
        if (value.type === 'agent_stream' || value.type === 'agent.timeline.replacement' ||
            value.type === 'agent.timeline.rewind') push({ kind: 'oa:update', value }, connection, provider)
      },
      error: error => fail(requestError(error, false)),
    })
  }

  const started = start().catch(error => fail(error instanceof BackendError ? error : requestError(error, false)))

  function release() {
    return closing ??= (async () => {
      controller.abort()
      queue.length = 0
      wake.resolve()
      await started
      try {
        try {
          unsubscribe?.()
        } finally {
          await observation?.release()
        }
      } catch (error) {
        throw requestError(error, false)
      } finally {
        disposed()
      }
    })()
  }

  return {
    release,
    async *[Symbol.asyncIterator]() {
      if (claimed) throw new BackendError('oa:error.conflict')
      claimed = true
      try {
        while (!signal.aborted) {
          const entry = queue.shift()
          if (entry) {
            bytes -= entry.size
            yield entry.item
          } else {
            wake = Promise.withResolvers<void>()
            await wake.promise
          }
        }
        if (failure) throw failure
      } finally {
        await release()
      }
    },
  }
}
