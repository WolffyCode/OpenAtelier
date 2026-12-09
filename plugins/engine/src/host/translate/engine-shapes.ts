import { jsonValueSchema, z } from '@openatelier/sdk';

// 引擎回复里我们读的那部分字段（白名单）。按它们解析，多出来的字段丢掉；引擎改了这些字段，解析报错会写明是哪一个。
// 每个形状都对照 0.19.1 的 packages/protocol/src/messages.ts、agent-types.ts。
// 原样往外送的结构（工具细节、待办的每一项、请求自带的按钮）这里写 unknown：形状只在协议里定义一次，翻的时候按协议的 schema 校验

const toolCallStatusSchema = z.enum(['running', 'completed', 'failed', 'canceled']);

// `detail` 另外按我们的细节 schema 解析，认不出的落到 unknown。`metadata` 只在 host 里读（codex 提问的问题和答案），
// 不往外送
const engineToolCallSchema = z.object({
  type: z.literal('tool_call'),
  callId: z.string(),
  name: z.string(),
  status: toolCallStatusSchema,
  error: z.unknown(),
  detail: z.unknown(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

/** 引擎存下的一个文件（UploadedImage）：用户消息上的图片就是一份这个。 */
const engineStoredFileSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  size: z.number().int().nonnegative(),
  path: z.string(),
});

/**
 * 引擎上传好的文件（UploadedFileAttachment，file.upload.response 里的 `file`）：交给它的文件存到它自己的上传目录里，
 * 这里是存下的那份。`role` 为 `image` 时它当图片交给模型。
 */
export const engineUploadedFileSchema = engineStoredFileSchema.extend({
  type: z.literal('uploaded_file'),
  role: z.literal('image').optional(),
});

/** 引擎上传好的文件，见 {@link engineUploadedFileSchema}。 */
export type EngineUploadedFile = z.output<typeof engineUploadedFileSchema>;

/** 上传的回复（file.upload.response 的 payload）：成了给文件，没成给一段错误文字。 */
export const engineUploadResultSchema = z.object({
  file: engineUploadedFileSchema.nullable(),
  error: z.string().nullable(),
});

/** 引擎时间线里的一条（AgentTimelineItem）。`plugin` 条目只认出来、不往外送。 */
export const engineItemSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('user_message'),
    text: z.string(),
    messageId: z.string().optional(),
    clientMessageId: z.string().optional(),
    images: z.array(engineStoredFileSchema).optional(),
  }),
  z.object({
    type: z.literal('assistant_message'),
    text: z.string(),
    messageId: z.string().optional(),
  }),
  z.object({ type: z.literal('reasoning'), text: z.string() }),
  engineToolCallSchema,
  z.object({ type: z.literal('todo'), items: z.array(z.unknown()) }),
  z.object({ type: z.literal('error'), message: z.string() }),
  z.object({
    type: z.literal('notification'),
    level: z.enum(['info', 'warning', 'error']),
    message: z.string(),
  }),
  z.object({
    type: z.literal('compaction'),
    status: z.enum(['loading', 'completed']),
    trigger: z.enum(['auto', 'manual']).optional(),
    preTokens: z.number().optional(),
  }),
  z.object({ type: z.literal('plugin'), id: z.string(), pluginId: z.string() }),
  z.object({
    type: z.literal('provider_switch'),
    fromProvider: z.string(),
    toProvider: z.string(),
    fromModel: z.string().nullable().optional(),
    toModel: z.string().nullable().optional(),
    context: z.object({
      includedItems: z.number(),
      truncated: z.boolean(),
      charCount: z.number(),
      budgetChars: z.number(),
    }),
  }),
]);

/** 引擎时间线里的一条，见 {@link engineItemSchema}。 */
export type EngineItem = z.output<typeof engineItemSchema>;

/** 一条排好的显示字（AgentMetric）：回合统计、会话累计都是一组这个。 */
const engineMetricSchema = z.object({
  label: z.string(),
  value: z.string(),
  tone: z.enum(['default', 'ok', 'warning', 'danger']).optional(),
});

/** 一条排好的显示字，见 {@link engineMetricSchema}。 */
export type EngineMetric = z.output<typeof engineMetricSchema>;

// 拉回来的历史里的一条（AgentTimelineEntryPayload）：已经按引擎的规则合好，带 seq 区间。
// `turnMetrics` 只在挂回合尾巴的那一条上有
const engineEntrySchema = z.object({
  provider: z.string(),
  item: z.unknown(),
  turnId: z.string().optional(),
  timestamp: z.string(),
  seqStart: z.number().int().nonnegative(),
  seqEnd: z.number().int().nonnegative(),
  turnMetrics: z.array(engineMetricSchema).optional(),
});

const engineCursorSchema = z.object({ epoch: z.string(), seq: z.number().int().nonnegative() });

/**
 * 一次「退役」（AgentTimelineRetirement）：撤回对话时引擎不删条目、不换 epoch，记下这一条——位置落在
 * `[retireFromSeq, seq)` 的条目离开对话，`seq` 是这条退役自己在条目流里的位置。
 */
export const engineRetirementSchema = z.object({
  seq: z.number().int().nonnegative(),
  retireFromSeq: z.number().int().nonnegative(),
});

/** 一次退役，见 {@link engineRetirementSchema}。 */
export type EngineRetirement = z.output<typeof engineRetirementSchema>;

/**
 * 拉历史的回复（fetch_agent_timeline_response 的 payload）。`retirements` 是位置落在这一页范围里的退役；
 * 页里的条目都是还在对话里的。
 */
export const engineTimelinePageSchema = z.object({
  epoch: z.string(),
  reset: z.boolean(),
  startCursor: engineCursorSchema.nullable(),
  endCursor: engineCursorSchema.nullable(),
  hasOlder: z.boolean(),
  hasNewer: z.boolean(),
  entries: z.array(engineEntrySchema),
  retirements: z.array(engineRetirementSchema).optional(),
});

/** 拉历史的回复，见 {@link engineTimelinePageSchema}。 */
export type EngineTimelinePage = z.output<typeof engineTimelinePageSchema>;

/** 引擎的文字附件（TextAttachment）：分叉取来的历史就是一段这个，`contextKind` 是 `chat_history`。 */
const engineTextAttachmentSchema = z.object({
  type: z.literal('text'),
  mimeType: z.literal('text/plain'),
  contextKind: z.string().optional(),
  title: z.string().nullable().optional(),
  text: z.string(),
});

/** 分叉要带的那段历史（agent.fork_context.response 的 payload）。引擎出错时没有附件。 */
export const engineForkContextSchema = z.object({
  attachment: engineTextAttachmentSchema.nullable(),
  itemCount: z.number().int().nonnegative(),
  boundaryMessageId: z.string().nullable(),
  boundaryCursor: engineCursorSchema.nullable().optional(),
});

/** 分叉要带的那段历史，见 {@link engineForkContextSchema}。 */
export type EngineForkContext = z.output<typeof engineForkContextSchema>;

/** CLI 自己起的子 agent（ProviderSubagentDescriptorPayload）里我们读的字段。 */
export const engineSubagentSchema = z.object({
  id: z.string(),
  parentAgentId: z.string(),
  parentSubagentId: z.string().nullable().optional(),
  provider: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  status: z.enum(['running', 'completed', 'failed', 'canceled']),
  createdAt: z.string(),
  updatedAt: z.string(),
  toolCallId: z.string().nullable(),
  subtitle: z.string().nullable().optional(),
});

/** 引擎的一个子 agent，见 {@link engineSubagentSchema}。 */
export type EngineSubagent = z.output<typeof engineSubagentSchema>;

/**
 * 拉子 agent 过程的回复（agent.provider_subagents.timeline.get.response 的 payload）：只有合好的页，
 * 每一行带自己的 seq 区间；过程有自己的 epoch 和 seq，跟所属对话的条目流不是一套。
 */
export const engineSubagentTimelineSchema = z.object({
  provider: z.string(),
  epoch: z.string(),
  reset: z.boolean(),
  startCursor: engineCursorSchema.nullable().optional(),
  endCursor: engineCursorSchema.nullable().optional(),
  hasOlder: z.boolean(),
  hasNewer: z.boolean(),
  rows: z.array(
    z.object({
      item: z.unknown(),
      timestamp: z.string(),
      seq: z.number().int().nonnegative(),
      seqStart: z.number().int().nonnegative().optional(),
      seqEnd: z.number().int().nonnegative().optional(),
    }),
  ),
});

/** 条目流的一条推送（agent_stream 的 payload，事件是 timeline 时带 seq 和 epoch）。 */
export const engineStreamPayloadSchema = z.object({
  agentId: z.string(),
  event: z.object({ type: z.string(), provider: z.string().optional() }).loose(),
  timestamp: z.string(),
  seq: z.number().int().nonnegative().optional(),
  epoch: z.string().optional(),
});

/** 条目流推送里 `timeline` 事件的形状。 */
export const engineTimelineEventSchema = z.object({
  type: z.literal('timeline'),
  provider: z.string(),
  item: z.unknown(),
  turnId: z.string().optional(),
  turnMetrics: z.array(engineMetricSchema).optional(),
});

/** 条目流推送里回合跑完的事件（`turn_completed`）：这一轮的统计，没有 seq。 */
export const engineTurnCompletedSchema = z.object({
  type: z.literal('turn_completed'),
  turnId: z.string().optional(),
  metrics: z.array(engineMetricSchema).optional(),
});

const engineModeSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
});

const enginePermissionSchema = z.object({
  id: z.string(),
  provider: z.string(),
  name: z.string(),
  kind: z.enum(['tool', 'plan', 'question', 'mode', 'other']),
  title: z.string().optional(),
  description: z.string().optional(),
  input: z.record(z.string(), jsonValueSchema).optional(),
  detail: z.unknown().optional(),
  actions: z.array(z.unknown()).optional(),
});

/** 引擎的待处理请求（AgentPermissionRequest）。 */
export type EnginePermission = z.output<typeof enginePermissionSchema>;

/** 引擎的对话快照（AgentSnapshotPayload）里我们读的字段。 */
export const engineAgentSchema = z.object({
  id: z.string(),
  provider: z.string(),
  cwd: z.string(),
  workspaceId: z.string().optional(),
  model: z.string().nullable(),
  thinkingOptionId: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastUserMessageAt: z.string().nullable(),
  status: z.enum(['initializing', 'idle', 'running', 'error', 'closed']),
  currentModeId: z.string().nullable(),
  availableModes: z.array(engineModeSchema),
  pendingPermissions: z.array(enginePermissionSchema),
  lastError: z.string().optional(),
  title: z.string().nullable(),
  labels: z.record(z.string(), z.string()).optional(),
  requiresAttention: z.boolean().optional(),
  attentionReason: z.enum(['finished', 'error', 'permission']).nullable().optional(),
  attentionTimestamp: z.string().nullable().optional(),
  archivedAt: z.string().nullable().optional(),
  activeTurn: z
    .object({ turnId: z.string(), startedAt: z.string().nullable() })
    .nullable()
    .optional(),
  lastUsage: z
    .object({
      inputTokens: z.number().optional(),
      cachedInputTokens: z.number().optional(),
      outputTokens: z.number().optional(),
      totalCostUsd: z.number().optional(),
      contextWindowMaxTokens: z.number().optional(),
      contextWindowUsedTokens: z.number().optional(),
    })
    .optional(),
  sessionMetrics: z.array(engineMetricSchema).optional(),
  // 提供方的能力开关里我们只读撤回的三个；引擎没给的算不支持
  capabilities: z
    .object({
      supportsRewindConversation: z.boolean().optional(),
      supportsRewindFiles: z.boolean().optional(),
      supportsRewindBoth: z.boolean().optional(),
    })
    .optional(),
  backgroundWork: z
    .object({
      count: z.number().int().nonnegative(),
      // 引擎的约定：没给就是全部都在跑
      runningCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
  // CLI 自己的会话编号（需求 0161）：引擎客户端先看正在跑的这一份，没有再看存下来的那份
  runtimeInfo: z.object({ sessionId: z.string().nullable() }).optional(),
  persistence: z.object({ sessionId: z.string() }).nullable().optional(),
});

/** 引擎的对话快照，见 {@link engineAgentSchema}。 */
export type EngineAgent = z.output<typeof engineAgentSchema>;

const engineThinkingOptionSchema = z.object({ id: z.string(), label: z.string() });

/** 引擎的提供方快照（ProviderSnapshotEntry）里我们读的字段。 */
export const engineProviderSchema = z.object({
  provider: z.string(),
  status: z.enum(['ready', 'loading', 'error', 'unavailable']),
  enabled: z.boolean().optional(),
  /** 内置的还是配置里加的；没给就是内置的。 */
  source: z.enum(['builtin', 'custom']).optional(),
  error: z.string().optional(),
  label: z.string().optional(),
  description: z.string().optional(),
  defaultModeId: z.string().nullable().optional(),
  modes: z.array(engineModeSchema).optional(),
  models: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        isDefault: z.boolean().optional(),
        isSelectable: z.boolean().optional(),
        legacy: z.boolean().optional(),
        thinkingOptions: z.array(engineThinkingOptionSchema).optional(),
        defaultThinkingOptionId: z.string().optional(),
      }),
    )
    .optional(),
});

/** 引擎的提供方快照，见 {@link engineProviderSchema}。 */
export type EngineProvider = z.output<typeof engineProviderSchema>;

/** 引擎排队里的一条（QueuedAgentMessagePayload）。 */
export const engineQueuedMessageSchema = z.object({
  id: z.string(),
  enqueuedAt: z.string(),
  text: z.string(),
  held: z.boolean(),
  state: z.enum(['queued', 'dispatching']),
  providerSwitch: z
    .object({
      provider: z.string(),
      model: z.string().nullable().optional(),
      modeId: z.string().nullable().optional(),
      thinkingOptionId: z.string().nullable().optional(),
    })
    .optional(),
  // 引擎的附件有好几种（文件、PR、issue、review、文字），翻译时只认文件
  attachments: z.array(z.unknown()).optional(),
});

const engineQueueMissSchema = z.enum(['not_found', 'already_dispatching']);

/** 撤回、提前没成的原因（AgentQueueMissReason）。 */
export type EngineQueueMiss = z.output<typeof engineQueueMissSchema>;

/** 撤回排队项的结果（引擎客户端的 AgentQueueWithdrawResult）：成了带回被撤回的那一项。 */
export const engineWithdrawalSchema = z.discriminatedUnion('withdrawn', [
  z.object({ withdrawn: z.literal(true), item: z.unknown() }),
  z.object({ withdrawn: z.literal(false), reason: engineQueueMissSchema }),
]);

/** 撤回排队项的结果，见 {@link engineWithdrawalSchema}。 */
export type EngineWithdrawal = z.output<typeof engineWithdrawalSchema>;

/** 提前排队项的结果（引擎客户端的 AgentQueuePromoteResult）。 */
export const enginePromotionSchema = z.discriminatedUnion('promoted', [
  z.object({ promoted: z.literal(true) }),
  z.object({ promoted: z.literal(false), reason: engineQueueMissSchema }),
]);

/**
 * 引擎的一件后台任务（AgentBackgroundWorkItem）。`stopToken` 是停它要带回去的凭据，只留在 host 里。
 */
export const engineBackgroundWorkItemSchema = z.object({
  id: z.string(),
  kind: z.string(),
  description: z.string().nullable(),
  command: z.string().optional(),
  startedAt: z.string(),
  canStop: z.boolean().optional(),
  stopToken: z.string().optional(),
});

/** 引擎的一件后台任务，见 {@link engineBackgroundWorkItemSchema}。 */
export type EngineBackgroundWorkItem = z.output<typeof engineBackgroundWorkItemSchema>;

/** 引擎列出来的一条命令（list_commands_response 的一项）。它自己补的那条撤回命令不带 `kind`。 */
export const engineCommandSchema = z.object({
  name: z.string(),
  description: z.string(),
  argumentHint: z.string(),
  kind: z.enum(['command', 'skill']).optional(),
});

/** 引擎列出来的一条命令，见 {@link engineCommandSchema}。 */
export type EngineCommand = z.output<typeof engineCommandSchema>;

/** 引擎在目录里找到的一项（directory_suggestions_response 的一项）：相对那个目录的路径。 */
export const engineFileMatchSchema = z.object({
  path: z.string(),
  kind: z.enum(['file', 'directory']),
});

/** 引擎在目录里找到的一项，见 {@link engineFileMatchSchema}。 */
export type EngineFileMatch = z.output<typeof engineFileMatchSchema>;

/**
 * 引擎的工作区描述（WorkspaceDescriptorPayload）里我们读的字段。名字不读：引擎的 `name` 没起过名时是它按当前
 * 分支推的；`title` 也不全是用户起的，引擎几种建法（不带工作区建对话、带上下文建工作区、引擎对外的建法）会拿第一条
 * 消息推一个、再让模型起一个写进去。我们的目录显示目录名。
 */
export const engineWorkspaceSchema = z.object({
  id: z.string(),
  workspaceDirectory: z.string(),
});

/** 引擎的工作区，见 {@link engineWorkspaceSchema}。 */
export type EngineWorkspace = z.output<typeof engineWorkspaceSchema>;
