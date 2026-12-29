/** OpenAtelier backend protocol. Native payloads are type-only imports. */
export { BackendError, publicError } from './errors.ts'
export type { ErrorCode, PublicError } from './errors.ts'
export {
  openTabs, validLayoutTabs, validCanvasTabs, validTab, tabKind, layoutId, type OpenTabs, type TabRecord, type LinkRule,
} from './layout.ts'
export * from './capabilities/index.ts'
export * from './capabilities/terminal.ts'
export * from './capabilities/lifecycle.ts'
export { fitsLayout } from './document.ts'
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
export { PluginFeed, pluginRequest, type PluginClient, type PluginDuplex, type PluginStream, type PluginRequest, type PluginReply } from './plugins.ts'
export type { PluginEndpoint, PluginLaunch, PluginLauncher, PluginProcess } from './host.ts'
export { managementWire, type ManagementCatalog, type ManagementFrame, type ManagementRequest, type PluginManagement } from './management.ts'
