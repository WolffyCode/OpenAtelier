/** Deterministic backend data and a manually driven observation for model tests. */
import { methods, parseClientFrame } from '@openatelier/contracts-backend'
import type {
  AgentSnapshotPayload, AgentStreamMessage, AgentTimelineItem, Backend, Bootstrap, CreateInput,
  FetchAgentTimelinePayload as Page, FetchOptions, TimelineItem, TimelineWatch, WatchOptions,
} from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'

export const id = '04691f65-9d21-4230-b67e-9923e43a6234'
export const target = { instanceId: 'local', workspaceId: 'workspace', agentId: id }
const timestamp = '2026-01-01T00:00:00Z'
export const agent: AgentSnapshotPayload = {
  id, provider: 'codex', cwd: '/workspace', workspaceId: target.workspaceId, model: null, status: 'idle',
  createdAt: timestamp, updatedAt: timestamp, lastUserMessageAt: null, pendingPermissions: [],
  currentModeId: null, availableModes: [], persistence: null, title: null, labels: {},
  capabilities: {
    supportsStreaming: true, supportsSessionPersistence: true, supportsDynamicModes: false,
    supportsMcpServers: false, supportsReasoningStream: true, supportsToolInvocations: true,
  },
}
export const bootstrap: Bootstrap = {
  instanceId: target.instanceId, workspace: { id: target.workspaceId, cwd: agent.cwd }, status: 'oa:ready',
  providers: [
    { id: 'codex', family: 'codex', available: true, model: null },
    { id: 'claude', family: 'claude', available: true, model: null },
  ],
}

export function answer(text: string): AgentTimelineItem {
  return { type: 'assistant_message', messageId: 'answer', text }
}

export function prompt(clientMessageId: string, text = 'same'): AgentTimelineItem {
  return { type: 'user_message', clientMessageId, text }
}

export function entry(seq: number, item: AgentTimelineItem, end = seq): Page['entries'][number] {
  return {
    item, provider: 'codex', timestamp, turnId: 't', seqStart: seq, seqEnd: end,
    sourceSeqRanges: [{ startSeq: seq, endSeq: end }], collapsed: [],
  }
}

export function page(entries: Page['entries'] = [], patch: Partial<Page> = {}): Page {
  const first = entries[0]
  const epoch = patch.epoch ?? 'one'
  const maxSeq = Math.max(0, ...entries.map(row => row.seqEnd))
  return {
    agentId: id, agent: null, requestId: 'read', epoch, entries, reset: false, gap: false, staleCursor: false,
    hasOlder: false, hasNewer: false, error: null, direction: 'tail', projection: 'projected',
    startCursor: first ? { epoch, seq: first.seqStart } : null, endCursor: first ? { epoch, seq: maxSeq } : null,
    window: { minSeq: first ? 1 : 0, maxSeq, nextSeq: maxSeq + 1 }, ...patch,
  }
}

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
    this.push({ kind: 'oa:snapshot', value: {
      agentIds: [this.agentId], subscriptionId: 'native', requestId: 'watch', agents: current && { [this.agentId]: current },
    } })
  }

  event(event: AgentStreamMessage['payload']['event'], seq?: number, epoch = 'one') {
    this.push({ kind: 'oa:update', value: { type: 'agent_stream', payload: {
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
    [methods.history]: async () => ({ agents: [] }),
    [methods.loadLayout]: async () => { throw new Error('Unexpected read') },
    [methods.saveLayout]: async () => { throw new Error('Unexpected write') },
    [methods.bootstrap]: async () => { calls.push('bootstrap'); return bootstrap },
    [methods.get]: async ({ agentId }) => { calls.push('get'); return { agent: { ...agent, id: agentId }, project: null } },
    [methods.create]: async (input) => {
      parseClientFrame({ type: 'oa:call', method: methods.create, requestId: 'create', args: [input] })
      creates.push(input)
      return { ...agent, id: input.agentId, provider: input.provider, status: 'running' }
    },
    [methods.send]: async (...args) => {
      parseClientFrame({ type: 'oa:call', method: methods.send, requestId: 'send', args })
      sends.push(args)
      return { messageId: args[2].messageId, deliveryStatus: 'queued', guidance: 'wait' }
    },
    [methods.cancel]: async (agentId) => { calls.push('cancel/' + agentId) },
    [methods.watch]: ([agentId], options) => {
      calls.push('watch')
      watches.push(options)
      const feed = new Feed(agentId)
      feeds.push(feed)
      return feed
    },
    [methods.fetch]: async (agentId, options) => {
      calls.push('fetch')
      reads.push(options)
      return page([], { agentId, direction: options.direction })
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
