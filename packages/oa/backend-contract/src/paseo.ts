/**
 * Paseo's own types under Paseo's own names, for packages that may not depend on it. Nothing here is a copy, so a new
 * Paseo release shows as a compile error where a field is used.
 */

// Conversations and their lists.
export type {
  AgentSnapshotPayload,
  AgentConfigApply,
  MutableDaemonConfig,
  MutableDaemonConfigPatch,
  SessionEventSubscription,
  SessionOutboundMessage,
} from '@getpaseo/protocol/messages'
export type {
  AgentMode,
  AgentModelDefinition,
  AgentOptionControl,
  AgentProvider,
  AgentProviderNotice,
  AgentUsage,
  JsonValue,
  ProviderSnapshotEntry,
} from '@getpaseo/protocol/agent-types'
export type { ProviderOverride } from '@getpaseo/protocol/provider-config'
export type {
  FetchAgentHistoryOptions,
  FetchAgentResult,
  FetchAgentsEntry,
  FetchAgentsOptions,
  FetchAgentsPageInfo,
} from '@getpaseo/client/internal/daemon-client'

// The rows of a conversation. A live row arrives in an `AgentStreamMessage`, an earlier one in a `FetchAgentTimelinePayload`.
export type { AgentStreamMessage } from '@getpaseo/protocol/messages'
export type {
  AgentStreamEvent,
  AgentTaskItem,
  AgentTimelineItem,
  CompactionTimelineItem,
  PluginTimelineItem,
  ProviderSwitchTimelineItem,
  ToolCallDetail,
  ToolCallTimelineItem,
  UploadedImage,
} from '@getpaseo/protocol/agent-types'
export type {
  AgentTimelinePromptIndexPayload,
  AgentTimelineSearchOptions,
  AgentTimelineSearchPayload,
  FetchAgentTimelineCursor,
  FetchAgentTimelineDirection,
  FetchAgentTimelineOptions,
  FetchAgentTimelinePayload,
  FetchAgentTimelineProjection,
  FetchProviderSubagentTimelineOptions,
  ProviderSubagentListPayload,
  ProviderSubagentTimelinePayload,
} from '@getpaseo/client/internal/daemon-client'

// Sending, creating and switching, with what comes back.
export type { ActiveTurnBehavior, AgentAttachment } from '@getpaseo/protocol/messages'
export type {
  AgentMessageReceipt,
  CreateAgentRequestOptions,
  CreateWorkspaceRequestOptions,
  FileUploadResult,
  SendMessageOptions,
  SwitchAgentProviderOptions,
  SwitchAgentProviderResult,
} from '@getpaseo/client/internal/daemon-client'

// Approvals and questions.
export type { AgentPermissionResolvedMessage } from '@getpaseo/protocol/messages'
export type {
  AgentPermissionAction,
  AgentPermissionRequest,
  AgentPermissionRequestKind,
  AgentPermissionResponse,
  AgentPermissionUpdate,
} from '@getpaseo/protocol/agent-types'

// The queue and background work.
export type {
  AgentBackgroundWorkItem,
  AgentBackgroundWorkListPayload,
  AgentQueueItem,
  AgentQueueListResult,
  AgentQueuePromoteResult,
  AgentQueueWithdrawResult,
} from '@getpaseo/client/internal/daemon-client'
