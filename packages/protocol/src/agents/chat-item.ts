import { z } from 'zod';
import { jsonValueSchema } from '../json.ts';
import { agentMetricSchema, storedFileSchema } from './agent.ts';
import {
  editDetailSchema,
  fetchDetailSchema,
  plainTextDetailSchema,
  planDetailSchema,
  questionDetailSchema,
  readDetailSchema,
  searchDetailSchema,
  shellDetailSchema,
  subAgentDetailSchema,
  unknownDetailSchema,
  worktreeSetupDetailSchema,
  writeDetailSchema,
} from './tool-detail.ts';

/**
 * 条目在条目流里的位置。`seqStart` 是这一条第一次出现的序号，排序只看它：一个跑了很久的工具调用结束时
 * `seqEnd` 变大，按 `seqEnd` 排它就会跳到最底下。流式回复合进同一条时 `seqEnd` 跟着变大。
 */
export const chatItemPositionSchema = z.object({
  epoch: z.string().min(1),
  seqStart: z.number().int().nonnegative(),
  seqEnd: z.number().int().nonnegative(),
});

/** 条目的位置，见 {@link chatItemPositionSchema}。 */
export type ChatItemPosition = z.output<typeof chatItemPositionSchema>;

const itemBase = {
  /**
   * 稳定的 id：`seq:<seqStart>`。同一条原地更新时 `seqStart` 不变，所以 id 不变；不用工具调用的 callId，
   * 因为同一个 callId 在不同回合里可能各成一条。
   */
  id: z.string().min(1),
  /** 这一条出自哪个提供方。 */
  provider: z.string().min(1),
  turnId: z.string().nullable(),
  /** 这一条最后一次更新的时间（照内部引擎：几段合成一条时取后来那段的时间）。 */
  at: z.string(),
  position: chatItemPositionSchema,
};

/**
 * 回合统计只挂在回合的尾巴上：这一轮最后一条回复，没有回复时是最后一条工具调用（照内部引擎的规则）。
 * 一组排好的显示字（模型、用时、token、花费……各家提供方给的不一样），回合跑完时原地更新到那一条上。
 */
const turnFooter = { turnMetrics: z.array(agentMetricSchema).optional() };

/** 工具调用的状态，照内部引擎。 */
export const toolCallStatusSchema = z.enum(['running', 'completed', 'failed', 'canceled']);

function toolItem<Kind extends string, Detail extends z.ZodType>(kind: Kind, detail: Detail) {
  return z.object({
    ...itemBase,
    ...turnFooter,
    kind: z.literal(kind),
    data: z.object({
      callId: z.string().min(1),
      name: z.string(),
      status: toolCallStatusSchema,
      /** 失败时的错误，原样；没出错为 `null`。 */
      error: jsonValueSchema.nullable(),
      detail,
    }),
  });
}

/**
 * 自己发的消息。`messageId` 是发的时候给的那个，客户端按它把「发送中」的那条换成真的。`images` 是随它发的图片
 * （内部引擎存下的那份）；随它发的普通文件引擎不记，这里也没有。
 */
export const userMessageItemSchema = z.object({
  ...itemBase,
  kind: z.literal('message.user'),
  data: z.object({
    text: z.string(),
    messageId: z.string().nullable(),
    images: z.array(storedFileSchema).optional(),
  }),
});

/** 待办清单。 */
export const todoItemSchema = z.object({
  ...itemBase,
  kind: z.literal('todo'),
  data: z.object({
    items: z.array(
      z.object({
        text: z.string(),
        completed: z.boolean(),
        id: z.string().optional(),
        status: z.enum(['pending', 'in_progress', 'completed']).optional(),
        activeForm: z.string().optional(),
      }),
    ),
  }),
});

/** 一回合出错时留下的错误。 */
export const errorItemSchema = z.object({
  ...itemBase,
  kind: z.literal('error'),
  data: z.object({ message: z.string() }),
});

/** 提供方发来的通知。 */
export const notificationItemSchema = z.object({
  ...itemBase,
  kind: z.literal('notification'),
  data: z.object({ level: z.enum(['info', 'warning', 'error']), message: z.string() }),
});

/** 上下文压缩。 */
export const compactionItemSchema = z.object({
  ...itemBase,
  kind: z.literal('compaction'),
  data: z.object({
    status: z.enum(['loading', 'completed']),
    trigger: z.enum(['auto', 'manual']).optional(),
    preTokens: z.number().int().optional(),
  }),
});

/**
 * 换提供方的标记：从谁换到谁，带过去多少上下文。换过去的是一个新的原生会话，带着一段整理过的上下文，
 * 不是原样的会话。
 */
export const providerSwitchItemSchema = z.object({
  ...itemBase,
  kind: z.literal('providerSwitch'),
  data: z.object({
    fromProvider: z.string(),
    toProvider: z.string(),
    fromModel: z.string().nullable(),
    toModel: z.string().nullable(),
    context: z.object({
      includedItems: z.number().int().nonnegative(),
      truncated: z.boolean(),
      charCount: z.number().int().nonnegative(),
      budgetChars: z.number().int().nonnegative(),
    }),
  }),
});

const textData = z.object({ text: z.string() });

/** agent 的回复。 */
export const assistantMessageItemSchema = z.object({
  ...itemBase,
  ...turnFooter,
  kind: z.literal('message.assistant'),
  data: textData,
});

/** agent 的思考。 */
export const reasoningItemSchema = z.object({
  ...itemBase,
  kind: z.literal('reasoning'),
  data: textData,
});

/**
 * 条目流里的一条。`kind` 照本仓库的 `<大类>.<小类>` 规范，跟内部引擎的条目一一对应：
 * `message.user` ← `user_message`，`message.assistant` ← `assistant_message`，`reasoning` ← `reasoning`，
 * `tool.*` ← `tool_call`（按细节的 `type`；提问工具的调用另翻成 `tool.question`），`todo`、`error`、`notification`、`compaction` 同名，
 * `providerSwitch` ← `provider_switch`。客户端拿到的永远是合好的整条。
 */
export const chatItemSchema = z.discriminatedUnion('kind', [
  userMessageItemSchema,
  assistantMessageItemSchema,
  reasoningItemSchema,
  toolItem('tool.shell', shellDetailSchema),
  toolItem('tool.read', readDetailSchema),
  toolItem('tool.edit', editDetailSchema),
  toolItem('tool.write', writeDetailSchema),
  toolItem('tool.search', searchDetailSchema),
  toolItem('tool.fetch', fetchDetailSchema),
  toolItem('tool.worktreeSetup', worktreeSetupDetailSchema),
  toolItem('tool.subAgent', subAgentDetailSchema),
  toolItem('tool.text', plainTextDetailSchema),
  toolItem('tool.plan', planDetailSchema),
  toolItem('tool.question', questionDetailSchema),
  toolItem('tool.unknown', unknownDetailSchema),
  todoItemSchema,
  errorItemSchema,
  notificationItemSchema,
  compactionItemSchema,
  providerSwitchItemSchema,
]);

/** 条目流里的一条，见 {@link chatItemSchema}。 */
export type ChatItem = z.output<typeof chatItemSchema>;

/** 条目的种类。 */
export type ChatItemKind = ChatItem['kind'];
