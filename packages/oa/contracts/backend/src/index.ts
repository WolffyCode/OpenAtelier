/** OpenAtelier backend protocol. Native payloads are type-only imports. */
export { directArguments, wireArguments } from './parameters.ts'
export { getParentAddressFromLabels } from '@getpaseo/protocol/agent-labels'
export { continuesTimelineTurn, findTimelineTurnFooter, isTimelineTurnTrigger } from '@getpaseo/protocol/timeline-turn'
export { BackendError, publicError, remoteError, restoreError, type ErrorCode, type RemoteError } from './errors.ts'
export {
  tabKind, layoutId, type OpenTabs, type TabRecord, type LinkRule,
  type LayoutData, type LayoutRecord, type LayoutView, type ReadingPosition,
} from './layout.ts'
export { readingPosition } from './layout-data.ts'
export {
  applyEdits, orderBetween, parseLayoutFeed, type Edit, type EditBatch, type EditReceipt, type LayoutFeed,
} from './records.ts'
export {
  applyPreferences, parsePreferencesFeed, type PreferenceBatch, type PreferenceEdit, type Preferences, type PreferencesFeed,
} from './preferences.ts'
export * from './capabilities/index.ts'
export * from './capabilities/terminal.ts'
export * from './capabilities/lifecycle.ts'
export * from './capabilities/update.ts'
export {
  attachmentField, draftAttachments, draftFields, draftImage, draftInput, draftMessages, keepOtherDraftFiles, messageField, type DraftInput,
} from './draft.ts'
export { fitsLayout } from './document.ts'
export { transfer } from './transfer.ts'
export { decode, encode, pack, unpack } from './wire.ts'
export { methods, protocol } from './methods.ts'
export { parseLayoutView, parseBootstrap, parseClientFrame } from './validation.ts'
export type * from './types.ts'
export type {
  AgentMessageReceipt, CreateWorkspaceRequestOptions, FetchAgentResult, FileReadResult, FileUploadInput, FileUploadResult,
  ListProviderControlsPayload, FetchAgentTimelineCursor, FetchAgentTimelinePayload,
} from '@getpaseo/client/internal/daemon-client'
export type { AgentSnapshotPayload, AgentStreamMessage, SessionOutboundMessage } from '@getpaseo/protocol/messages'
export type {
  AgentPermissionRequest, AgentPermissionResponse, AgentStreamEvent, AgentTimelineItem, ToolCallTimelineItem,
} from '@getpaseo/protocol/agent-types'
export { PluginFeed, pluginRequest, type PluginClient, type PluginDuplex, type PluginStream, type PluginRequest, type PluginReply } from './plugins.ts'
export type { PluginEndpoint, PluginLaunch, PluginLauncher, PluginProcess } from './host.ts'
export { managementWire, type ManagementCatalog, type ManagementFrame, type ManagementRequest, type PluginManagement } from './management.ts'
