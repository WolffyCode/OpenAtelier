import type { AgentSnapshotPayload } from '@openatelier/contracts-backend'

export function snapshot(id: string): AgentSnapshotPayload {
  return {
    id, provider: 'codex', cwd: '/example', workspaceId: 'work', model: null, status: 'idle',
    createdAt: '2026-01-01', updatedAt: '2026-01-01', lastUserMessageAt: null,
    capabilities: {
      supportsStreaming: true, supportsSessionPersistence: true, supportsDynamicModes: false,
      supportsMcpServers: false, supportsReasoningStream: false, supportsToolInvocations: false,
    },
    currentModeId: null, availableModes: [], pendingPermissions: [], persistence: null, title: null, labels: {},
  }
}
