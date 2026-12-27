/** Valid Paseo values for tests, with the fields nobody asked about filled in. */
import type {
  AgentSnapshotPayload, AgentStreamMessage, AgentTimelineItem, FetchAgentTimelinePayload,
} from '@openatelier/backend-contract'

const provider = 'claude'
const cwd = '/work'
const timestamp = '2026-01-01T00:00:00.000Z'
const epoch = 'epoch-1'

/**
 * Makes the snapshot of a conversation.
 * @param fields - what matters to the test.
 * @returns an idle conversation.
 */
export function agentSnapshot(fields: Partial<AgentSnapshotPayload> = {}): AgentSnapshotPayload {
  return {
    id: 'agent-1', provider, cwd, model: null, createdAt: timestamp, updatedAt: timestamp, lastUserMessageAt: null,
    status: 'idle',
    capabilities: {
      supportsStreaming: true, supportsSessionPersistence: true, supportsDynamicModes: true, supportsMcpServers: true,
      supportsReasoningStream: true, supportsToolInvocations: true,
    },
    currentModeId: null, availableModes: [], pendingPermissions: [], persistence: null, title: null, labels: {},
    ...fields,
  }
}

/**
 * Makes one page of a conversation's rows.
 * @param items - the rows of the page, oldest first.
 * @param fields - what else matters to the test. `window.minSeq` is the number of the first row, 1 by default.
 * @returns the page that `timeline.fetch` answers, each row with a number of its own.
 */
export function timelinePage(
  items: readonly AgentTimelineItem[], fields: Partial<FetchAgentTimelinePayload> = {},
): FetchAgentTimelinePayload {
  const first = fields.window?.minSeq ?? 1
  const pageEpoch = fields.epoch ?? epoch
  const entries = items.map((item, index) => {
    const seq = first + index
    return {
      provider, item, timestamp, seqStart: seq, seqEnd: seq, sourceSeqRanges: [{ startSeq: seq, endSeq: seq }], collapsed: [],
    }
  })
  const last = first + items.length - 1
  const isEmpty = items.length === 0
  return {
    requestId: 'request-1', agentId: 'agent-1', agent: null, direction: 'tail', projection: 'projected', epoch: pageEpoch,
    reset: false, staleCursor: false, gap: false,
    window: isEmpty ? { minSeq: 0, maxSeq: 0, nextSeq: 1 } : { minSeq: first, maxSeq: last, nextSeq: last + 1 },
    startCursor: isEmpty ? null : { epoch: pageEpoch, seq: first },
    endCursor: isEmpty ? null : { epoch: pageEpoch, seq: last },
    hasOlder: false, hasNewer: false, entries, error: null,
    ...fields,
  }
}

/**
 * Makes one live row of a conversation.
 * @param item - the row.
 * @param seq - its number.
 * @param fields - what else matters to the test.
 * @returns the update by which `timeline.watch` brings a new row.
 */
export function timelineRow(
  item: AgentTimelineItem, seq: number, fields: Partial<AgentStreamMessage['payload']> = {},
): AgentStreamMessage {
  return {
    type: 'agent_stream',
    payload: { agentId: 'agent-1', event: { type: 'timeline', provider, item }, timestamp, seq, epoch, ...fields },
  }
}
