import { z } from 'zod';
import { agentIdSchema, workspaceIdSchema } from '../ids.ts';
import { jsonValueSchema } from '../json.ts';
import { toolDetailSchema } from './tool-detail.ts';

/**
 * 撤回的三种：`conversation` 只撤对话（这条消息和它后面的条目离开对话），`files` 只把文件改回这条消息之前，
 * `both` 两样一起。各家 CLI 支持的不一样，见 `Agent.rewind`。
 */
export const rewindModeSchema = z.enum(['conversation', 'files', 'both']);

/** 撤回的三种，见 {@link rewindModeSchema}。 */
export type RewindMode = z.output<typeof rewindModeSchema>;

/** 对话的状态，照内部引擎的五档。归档是另外的 `archivedAt`，不是状态。 */
export const agentStatusSchema = z.enum(['initializing', 'idle', 'running', 'error', 'closed']);

/** 对话的状态，见 {@link agentStatusSchema}。 */
export type AgentStatus = z.output<typeof agentStatusSchema>;

/** 提供方的一个模式（比如「每次都问」「自动批准编辑」）。照内部引擎，去掉图标和颜色档。 */
export const agentModeSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  description: z.string().optional(),
});

/** 提供方的一个模式，见 {@link agentModeSchema}。 */
export type AgentMode = z.output<typeof agentModeSchema>;

/** 待处理请求的种类：工具权限、计划、提问、切模式、其他。它们走同一个通道。 */
export const permissionKindSchema = z.enum(['tool', 'plan', 'question', 'mode', 'other']);

/**
 * agent 等你回答的请求（权限、计划、提问、切模式）。它不是条目：处理掉就没了，历史里留下的是那次工具调用本身。
 * 照内部引擎的 AgentPermissionRequest，去掉 `suggestions`、`metadata`。
 */
export const permissionRequestSchema = z.object({
  id: z.string().min(1),
  provider: z.string().min(1),
  /** 要用的工具名。 */
  name: z.string(),
  kind: permissionKindSchema,
  title: z.string().optional(),
  description: z.string().optional(),
  input: z.record(z.string(), jsonValueSchema).optional(),
  detail: toolDetailSchema.optional(),
  /** 请求自带的按钮；没有时界面给默认的允许、拒绝。 */
  actions: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string(),
        behavior: z.enum(['allow', 'deny']),
        variant: z.enum(['primary', 'secondary', 'danger']).optional(),
        intent: z.enum(['implement', 'implement_resume', 'dismiss']).optional(),
      }),
    )
    .optional(),
});

/** 待处理请求，见 {@link permissionRequestSchema}。 */
export type PermissionRequest = z.output<typeof permissionRequestSchema>;

/**
 * 对待处理请求的回答：允许（可带选中的按钮、改过的参数），或拒绝（可带理由、可同时停掉这一回合）。
 * 照内部引擎的 AgentPermissionResponse，去掉 `updatedPermissions`。
 */
export const permissionResponseSchema = z.discriminatedUnion('behavior', [
  z.object({
    behavior: z.literal('allow'),
    selectedActionId: z.string().optional(),
    updatedInput: z.record(z.string(), jsonValueSchema).optional(),
  }),
  z.object({
    behavior: z.literal('deny'),
    selectedActionId: z.string().optional(),
    message: z.string().optional(),
    interrupt: z.boolean().optional(),
  }),
]);

/** 对待处理请求的回答，见 {@link permissionResponseSchema}。 */
export type PermissionResponse = z.output<typeof permissionResponseSchema>;

/**
 * 一条排好的显示字：名字、值、色调（回合统计、会话累计都是一组这个）。照内部引擎的 AgentMetric：
 * 内容由提供方定、已经排成给人看的样子，客户端不解析里面的数字。
 */
export const agentMetricSchema = z.object({
  label: z.string(),
  value: z.string(),
  tone: z.enum(['default', 'ok', 'warning', 'danger']).optional(),
});

/** 一条排好的显示字，见 {@link agentMetricSchema}。 */
export type AgentMetric = z.output<typeof agentMetricSchema>;

/** 最近一次报的用量：token、花费、上下文窗口。照内部引擎的 AgentUsage，提供方没报的项就没有。 */
export const agentUsageSchema = z.object({
  inputTokens: z.number().optional(),
  cachedInputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  totalCostUsd: z.number().optional(),
  contextWindowMaxTokens: z.number().optional(),
  contextWindowUsedTokens: z.number().optional(),
});

/** 最近一次报的用量，见 {@link agentUsageSchema}。 */
export type AgentUsage = z.output<typeof agentUsageSchema>;

/**
 * 一个对话。照内部引擎的 AgentSnapshotPayload：留下界面要的字段，可选的一律给出（没有就是 `null` 或空数组），
 * 内部标签、元数据、控件、能力这些不往外露。
 */
export const agentSchema = z.object({
  id: agentIdSchema,
  workspaceId: workspaceIdSchema,
  /** 对话跑在哪个目录里，就是它所属目录的路径。 */
  cwd: z.string(),
  provider: z.string().min(1),
  model: z.string().nullable(),
  thinkingOptionId: z.string().nullable(),
  currentModeId: z.string().nullable(),
  availableModes: z.array(agentModeSchema),
  status: agentStatusSchema,
  /** 没起名时由内部引擎自动生成，生成之前为 `null`。 */
  title: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastUserMessageAt: z.string().nullable(),
  archivedAt: z.string().nullable(),
  /** 照内部引擎：回合完成、出错时标上，不管有没有人在看。 */
  requiresAttention: z.boolean(),
  attentionReason: z.enum(['finished', 'error', 'permission']).nullable(),
  attentionTimestamp: z.string().nullable(),
  /** 待处理请求的全量：重连后不用重放就知道。 */
  pendingPermissions: z.array(permissionRequestSchema),
  lastError: z.string().nullable(),
  /** 正在跑的这一轮和它开始的时间（界面拿来算已经跑了多久）；没在跑为 `null`。 */
  activeTurn: z.object({ turnId: z.string(), startedAt: z.string().nullable() }).nullable(),
  /** 最近一次报的用量；没报过为 `null`。 */
  usage: agentUsageSchema.nullable(),
  /** 整个会话的累计（token、花费），一组排好的显示字；没有是空数组。 */
  sessionMetrics: z.array(agentMetricSchema),
  /** 后台任务一共几个、在跑几个；没有为 `null`。明细订 `agents.backgroundWork`。 */
  backgroundWork: z
    .object({
      count: z.number().int().nonnegative(),
      runningCount: z.number().int().nonnegative(),
    })
    .nullable(),
  /** 这个对话现在的 CLI 支持哪几种撤回，见 {@link rewindModeSchema}；内部引擎没说的算不支持。 */
  rewind: z.object({ conversation: z.boolean(), files: z.boolean(), both: z.boolean() }),
  /**
   * CLI 自己的会话（需求 0161）：`id` 是 CLI 给这段会话的编号；`resumeCommand` 是在终端里接着聊的命令，
   * 在对话的目录里跑，按内部引擎给每个提供方的写法拼，这个提供方没有时为 `null`。CLI 还没给编号（没跑过一轮）时整项为 `null`。
   */
  cliSession: z.object({ id: z.string().min(1), resumeCommand: z.string().nullable() }).nullable(),
});

/** 一个对话，见 {@link agentSchema}。 */
export type Agent = z.output<typeof agentSchema>;

/**
 * 随消息带的一段别的对话的历史（分叉时取的）：内部引擎整理成的一段文字、带了几条、从哪个对话来。
 * `text` 是给模型看的，`title` 是引擎给的，都要原样交回引擎；界面上的说明用 `itemCount` 和 `sourceAgentId` 自己写。
 */
export const chatHistoryAttachmentSchema = z.object({
  kind: z.literal('chatHistory'),
  title: z.string().nullable(),
  text: z.string(),
  itemCount: z.number().int().nonnegative(),
  sourceAgentId: agentIdSchema,
});

/** 一段别的对话的历史，见 {@link chatHistoryAttachmentSchema}。 */
export type ChatHistoryAttachment = z.output<typeof chatHistoryAttachmentSchema>;

/** 内部引擎存下的一个文件：它给的 id、名字、类型、字节数、在 host 上的路径（它的上传目录里）。 */
export const storedFileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  mimeType: z.string().min(1),
  size: z.number().int().nonnegative(),
  path: z.string().min(1),
});

/** 内部引擎存下的一个文件，见 {@link storedFileSchema}。 */
export type StoredFile = z.output<typeof storedFileSchema>;

/**
 * 随消息带的一个文件（需求 0064）：先经 `agents.uploadAttachment` 交给内部引擎存一份，这里是存下的那份。
 * `image` 当图片交给模型，也记进对话历史（`message.user` 的 `images`）；`file` 只把路径、类型、大小写给模型，
 * 引擎不记进历史。照内部引擎。
 */
export const uploadedFileAttachmentSchema = storedFileSchema.extend({
  kind: z.literal('uploadedFile'),
  role: z.enum(['image', 'file']),
});

/** 随消息带的一个文件，见 {@link uploadedFileAttachmentSchema}。 */
export type UploadedFileAttachment = z.output<typeof uploadedFileAttachmentSchema>;

// 内部引擎能当图片交给模型的四种位图
const IMAGE_ATTACHMENT_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

/** 一个文件随消息带时当图片还是当文件：png、jpeg、gif、webp 当图片，别的当文件。 */
export function attachmentRoleOf(mimeType: string): UploadedFileAttachment['role'] {
  return IMAGE_ATTACHMENT_TYPES.has(mimeType.toLowerCase()) ? 'image' : 'file';
}

/** 要交给内部引擎存的文件从哪来：这台 host 上的一个文件（`path`），或者客户端给的 base64（`data`，比如粘贴的图片）。 */
export const attachmentSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('path'), path: z.string().min(1) }),
  z.object({
    kind: z.literal('data'),
    name: z.string().min(1),
    mimeType: z.string().min(1),
    data: z.string().min(1),
  }),
]);

/** 要交给内部引擎存的文件从哪来，见 {@link attachmentSourceSchema}。 */
export type AttachmentSource = z.output<typeof attachmentSourceSchema>;

/**
 * 经连接传 base64 的附件内容（客户端粘贴、拖进来的，看图读回来的）最多多少字节（32MB）。host 攒着没发出去的数据超过
 * 64MB 就断开连接，base64 比原文多三分之一，留出余量。客户端在读之前按它挡住，内部引擎收到时也按它查。
 */
export const MAX_INLINE_ATTACHMENT_BYTES = 33_554_432;

/** 随消息带的附件，按 `kind` 分种类：一段别的对话的历史、一个文件（图片也是）。 */
export const messageAttachmentSchema = z.discriminatedUnion('kind', [
  chatHistoryAttachmentSchema,
  uploadedFileAttachmentSchema,
]);

/** 随消息带的附件，见 {@link messageAttachmentSchema}。 */
export type MessageAttachment = z.output<typeof messageAttachmentSchema>;

/**
 * 要发给 agent 的一条消息。`messageId` 由客户端生成：网络重试用同一个，内部引擎按它去重，
 * 回声的 `message.user` 条目上带着它。`attachments` 只在发送的请求里；回声的条目上只有引擎记下的图片。
 */
export const userMessageInputSchema = z.object({
  messageId: z.string().min(1),
  text: z.string(),
  attachments: z.array(messageAttachmentSchema).optional(),
});

/** 要发给 agent 的一条消息，见 {@link userMessageInputSchema}。 */
export type UserMessageInput = z.input<typeof userMessageInputSchema>;

/**
 * 一条能在输入框里用的命令。照内部引擎：`command` 只能写在消息开头，`skill` 写在句子中间也行；
 * CLI 自带的也会算成 `skill`，它不表示「用户装的」。
 */
export const agentCommandSchema = z.object({
  /** 不带斜杠。 */
  name: z.string().min(1),
  description: z.string(),
  /** 参数怎么写，给人看的；没有为 `null`。 */
  argumentHint: z.string().nullable(),
  kind: z.enum(['command', 'skill']),
});

/** 一条能在输入框里用的命令，见 {@link agentCommandSchema}。 */
export type AgentCommand = z.output<typeof agentCommandSchema>;

/** 运行中再发消息时怎么办：打断这一轮再发、插进这一轮、排到这一轮之后。照内部引擎。 */
export const activeTurnBehaviorSchema = z.enum(['interrupt', 'steer', 'queue']);

/** 运行中再发消息时怎么办，见 {@link activeTurnBehaviorSchema}。 */
export type ActiveTurnBehavior = z.output<typeof activeTurnBehaviorSchema>;

/** 一个模型：名字、是不是默认、有哪些思考强度。照内部引擎的 AgentModelDefinition。 */
export const providerModelSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  isDefault: z.boolean(),
  thinkingOptions: z.array(z.object({ id: z.string().min(1), label: z.string() })),
  defaultThinkingOptionId: z.string().nullable(),
});

/**
 * 一个提供方现在的情况：能不能用、有哪些模式和模型。照内部引擎的 ProviderSnapshotEntry。
 * 一个 CLI 下面可以有几个提供方：用 CLI 自己登录的那一个（`official`，id 就是 CLI 的名字），和自己配的
 * 模型提供方（`custom`，换了 CLI 的地址和密钥）。建对话、发消息、换提供方时 `provider` 填的是这里的 `id`。
 */
export const providerInfoSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  /** 属于哪个 CLI；`official` 的就是自己的 `id`。 */
  cli: z.string().min(1),
  source: z.enum(['official', 'custom']),
  /** 给人看的一句说明；没有为 `null`。 */
  description: z.string().nullable(),
  status: z.enum(['ready', 'loading', 'error', 'unavailable']),
  /** 不能用时给人看的原因（没装、没登录），原样。 */
  error: z.string().nullable(),
  defaultModeId: z.string().nullable(),
  modes: z.array(agentModeSchema),
  models: z.array(providerModelSchema),
});

/** 一个提供方，见 {@link providerInfoSchema}。 */
export type ProviderInfo = z.output<typeof providerInfoSchema>;
