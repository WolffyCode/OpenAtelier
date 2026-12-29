import type { AgentSnapshotPayload, AgentTimelineItem, FetchAgentTimelinePayload as Page } from '@openatelier/contracts-backend'

export const id = '04691f65-9d21-4230-b67e-9923e43a6234'
export const target = { instanceId: 'local', workspaceId: 'workspace', agentId: id }
export const timestamp = '2026-01-01T00:00:00Z'
export const agent: AgentSnapshotPayload = {
  id, provider: 'codex', cwd: '/workspace', workspaceId: target.workspaceId, model: null, status: 'idle',
  createdAt: timestamp, updatedAt: timestamp, lastUserMessageAt: null, pendingPermissions: [],
  currentModeId: null, availableModes: [], persistence: null, title: null, labels: {},
  capabilities: {
    supportsStreaming: true, supportsSessionPersistence: true, supportsDynamicModes: false,
    supportsMcpServers: false, supportsReasoningStream: true, supportsToolInvocations: true,
  },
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
