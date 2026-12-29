/** OpenAtelier backend protocol. Native payloads are type-only imports. */
export { BackendError, publicError } from './errors.ts'
export type { ErrorCode, PublicError } from './errors.ts'
export { methods, protocol } from './methods.ts'
export { isWrite, parseAgentHistory, parseLayoutSnapshot, parseBootstrap, parseClientFrame, targetAgent } from './validation.ts'
export { matchesProvider, supportsPermission, parseProviderSelections } from './providers.ts'
export { timelineFrame } from './timeline.ts'
export type * from './types.ts'
export type {
  AgentMessageReceipt, FetchAgentResult, FetchAgentTimelineCursor, FetchAgentTimelinePayload,
} from '@getpaseo/client/internal/daemon-client'
export type { AgentSnapshotPayload, AgentStreamMessage, SessionOutboundMessage } from '@getpaseo/protocol/messages'
export type {
  AgentPermissionRequest, AgentPermissionResponse, AgentStreamEvent, AgentTimelineItem, ToolCallTimelineItem,
} from '@getpaseo/protocol/agent-types'
