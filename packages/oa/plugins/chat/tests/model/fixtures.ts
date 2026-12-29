/** Deterministic backend data and a manually driven observation for model tests. */
import { methods, parseClientFrame } from '@openatelier/contracts-backend'
import type {
  AgentSnapshotPayload, AgentStreamMessage, AgentTimelineItem, Backend, Bootstrap, Args, ProviderSnapshot,
  FetchAgentTimelinePayload as Page, TimelineItem, TimelineWatch,
} from '@openatelier/contracts-backend'
import { createChatModel, type CreateInput, type ChatState } from '../../src/client/model/index.ts'

import { displayRows } from '../../src/client/views/thread/rows.ts'
import { agent, page, target, timestamp } from './entries.ts'
export { agent, answer, entry, id, page, prompt, target } from './entries.ts'

export const disconnected = { name: 'Error', code: 'oa:error.disconnected', message: 'Connection lost', outcome: 'unknown' }

export const bootstrap: Bootstrap = {
  instanceId: target.instanceId, workspace: { id: target.workspaceId, cwd: agent.cwd }, status: 'oa:ready',
}
export const providers: ProviderSnapshot = { requestId: 'catalog', generatedAt: timestamp,
  entries: [ { provider: 'codex', enabled: true, status: 'ready' }, { provider: 'claude', enabled: true, status: 'ready' } ],
}
export type FetchOptions = NonNullable<Args<typeof methods.fetch>[1]>
type WatchOptions = Args<typeof methods.watch>[1]
export function rows({ timeline }: ChatState) { return displayRows(timeline.pages, timeline.live) }

export const flush = () => new Promise<void>(resolve => setImmediate(resolve))

export class Feed implements TimelineWatch {
  releases = 0
  agentId: string
  queue: TimelineItem[] = []
  next = Promise.withResolvers<void>()

  constructor(agentId: string) { this.agentId = agentId }

  async *[Symbol.asyncIterator]() {
    while (!this.releases) {
      const item = this.queue.shift()
      if (item) yield item
      else {
        await this.next.promise
        this.next = Promise.withResolvers<void>()
      }
    }
  }

  async release() {
    this.releases++
    this.next.resolve()
  }

  push(item: TimelineItem) {
    this.queue.push(item)
    this.next.resolve()
  }

  snapshot(current?: AgentSnapshotPayload) {
    this.push({ kind: 'snapshot', value: {
      agentIds: [this.agentId], subscriptionId: 'native', requestId: 'watch', agents: current && { [this.agentId]: current },
    } })
  }

  event(event: AgentStreamMessage['payload']['event'], seq?: number, epoch = 'one') {
    this.push({ kind: 'update', value: { type: 'agent_stream', payload: {
      agentId: this.agentId, event, seq, epoch, timestamp,
    } } })
  }

  live(seq: number, item: AgentTimelineItem, epoch = 'one') {
    this.event({ type: 'timeline', item, provider: 'codex', turnId: 't' }, seq, epoch)
  }
}

export function fixture(overrides: Partial<Backend> = {}) {
  const calls: string[] = []
  const creates: CreateInput[] = []
  const sends: Parameters<Backend['oa:chat.send']>[] = []
  const decisions: Parameters<Backend['oa:permission.respond']>[] = []
  const reads: FetchOptions[] = []
  const watches: (WatchOptions | undefined)[] = []
  const feeds: Feed[] = []
  const backend: Backend = {
    [methods.history]: async () => { throw new Error('Unexpected history') },
    [methods.list]: async () => { throw new Error('Unexpected list') },
    [methods.providers]: async () => providers,
    [methods.loadLayout]: async () => { throw new Error('Unexpected read') },
    [methods.saveLayout]: async () => { throw new Error('Unexpected write') },
    [methods.bootstrap]: async () => { calls.push('bootstrap'); return bootstrap },
    [methods.get]: async (input) => { calls.push('get'); return { agent: { ...agent, id: typeof input === 'string' ? input : input.agentId }, project: null } },
    [methods.create]: async (input) => {
      parseClientFrame({ type: 'oa:call', method: methods.create, requestId: 'create', args: [input] })
      creates.push(input)
      return { ...agent, id: crypto.randomUUID(), provider: input.provider!, status: 'running' }
    },
    [methods.send]: async (...args) => {
      parseClientFrame({ type: 'oa:call', method: methods.send, requestId: 'send', args })
      sends.push(args)
      return { messageId: args[2]!.messageId, deliveryStatus: 'queued', guidance: 'wait' }
    },
    [methods.cancel]: async (agentId) => { calls.push('cancel/' + agentId) },
    [methods.watch]: ([agentId], options) => {
      calls.push('watch')
      watches.push(options)
      const feed = new Feed(agentId!)
      feeds.push(feed)
      return feed
    },
    [methods.fetch]: async (agentId, options) => {
      calls.push('fetch')
      reads.push(options!)
      return page([], { agentId, direction: options!.direction! })
    },
    [methods.respond]: async (...args) => {
      decisions.push(args)
      return { agentId: args[0], requestId: args[1], resolution: args[2] }
    },
    ...overrides,
  }
  return { backend, calls, creates, sends, decisions, reads, watches, feeds }
}

export async function opened(overrides: Partial<Backend> = {}) {
  const f = fixture(overrides)
  const model = createChatModel({ target })
  await model.connect(f.backend)
  const feed = f.feeds[0]!
  feed.snapshot()
  await flush()
  return { ...f, model, feed, state: model.getSnapshot }
}
