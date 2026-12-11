import { z } from 'zod';
import {
  activeTurnBehaviorSchema,
  agentCommandSchema,
  agentSchema,
  attachmentSourceSchema,
  chatHistoryAttachmentSchema,
  uploadedFileAttachmentSchema,
  permissionResponseSchema,
  providerInfoSchema,
  rewindModeSchema,
  userMessageInputSchema,
} from './agents/agent.ts';
import { backgroundWorkStateSchema } from './agents/background-work.ts';
import { subagentEventSchema, subagentListSchema } from './agents/subagent.ts';
import { providerChoiceSchema, queuedMessageSchema, queueStateSchema } from './agents/queue.ts';
import {
  fetchSubagentTimelineInputSchema,
  fetchTimelineInputSchema,
  timelineEventSchema,
  timelinePageSchema,
} from './agents/timeline.ts';
import { defineRpc, defineService, defineTopic, emptySchema } from './contract.ts';
import { cursorSchema } from './frames.ts';
import { agentIdSchema, workspaceIdSchema } from './ids.ts';

const agentRef = { agentId: agentIdSchema };
const commandsOutput = z.object({ commands: z.array(agentCommandSchema) });

/**
 * `agents.list` 的过滤条件：照内部引擎，默认列全部没归档的对话，`includeArchived` 为真时连已归档的一起列。
 * 按目录分组、按最后发消息的时间排、按标题搜，照引擎的客户端在客户端里做。
 */
export const agentListFilterSchema = z.object({
  includeArchived: z.boolean().optional(),
});

/** `agents.list` 的增量：一个对话新增或变了，或者不在这个过滤条件里了。 */
export const agentListEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upsert'), agent: agentSchema }),
  z.object({ kind: z.literal('remove'), agentId: agentIdSchema }),
]);

/** `agents.list` 的增量，见 {@link agentListEventSchema}。 */
export type AgentListEvent = z.output<typeof agentListEventSchema>;

/** `agents.send` 的结果：直接发出去了（开始新回合、插进这一轮或打断后重发），或者排进了队列。 */
export const sendOutputSchema = z.discriminatedUnion('deliveryStatus', [
  z.object({ deliveryStatus: z.literal('sent') }),
  z.object({ deliveryStatus: z.literal('queued'), queuedMessageId: z.string().min(1) }),
]);

/** `agents.switchProvider` 的结果：已经换好并发出了消息，或者排在这一轮之后。 */
export const switchProviderOutputSchema = z.discriminatedUnion('deliveryStatus', [
  z.object({ deliveryStatus: z.literal('switched'), agent: agentSchema }),
  z.object({ deliveryStatus: z.literal('queued'), queuedMessageId: z.string().min(1) }),
]);

/**
 * `agents.applyConfig` 的入参：改模型、思考强度、模式，至少给一项，没给的不动。照内部引擎的整组改设置：
 * `model`、`thinkingOptionId` 给 `null` 表示恢复提供方的默认；引擎不收空的模式，所以 `modeId` 不能是 `null`。
 * 对话的提供方跟 `expectedProvider` 对不上时什么都不改。字段名跟 {@link providerChoiceSchema} 一致。
 */
const applyConfigInputSchema = providerChoiceSchema
  .pick({ model: true, thinkingOptionId: true })
  .extend({
    ...agentRef,
    expectedProvider: providerChoiceSchema.shape.provider,
    modeId: z.string().optional(),
  })
  .refine(
    (input) =>
      input.model !== undefined ||
      input.thinkingOptionId !== undefined ||
      input.modeId !== undefined,
    { message: '模型、思考强度、模式至少给一项' },
  );

const subagentRef = { ...agentRef, subagentId: z.string().min(1) };
const queuedMessageRef = { ...agentRef, messageId: z.string().min(1) };

const methods = {
  get: defineRpc({
    input: z.object(agentRef),
    output: agentSchema,
    risk: 'read',
    describe: '取一个对话；没有时回 NOT_FOUND',
  }),
  create: defineRpc({
    input: providerChoiceSchema.extend({
      agentId: agentIdSchema,
      /** 不给时 host 给这个对话建一个私有目录（`kind: 'private'`），在里面建对话。 */
      workspaceId: workspaceIdSchema.optional(),
      message: userMessageInputSchema,
    }),
    output: agentSchema,
    risk: 'privileged',
    describe:
      '新建对话并发出第一条消息；不给目录时建在私有目录里；同一个 agentId 重放不会建出第二个对话、第二个私有目录',
  }),
  send: defineRpc({
    input: z.object({
      ...agentRef,
      message: userMessageInputSchema,
      activeTurnBehavior: activeTurnBehaviorSchema,
    }),
    output: sendOutputSchema,
    risk: 'privileged',
    describe: '给对话发消息；运行中按 activeTurnBehavior 打断、插话或排队',
  }),
  switchProvider: defineRpc({
    input: providerChoiceSchema.extend({
      ...agentRef,
      message: userMessageInputSchema,
      activeTurnBehavior: z.literal('queue').optional(),
    }),
    output: switchProviderOutputSchema,
    risk: 'privileged',
    describe: '换提供方并把这条消息交给新的提供方；运行中只能排到这一轮之后',
  }),
  cancel: defineRpc({
    input: z.object(agentRef),
    output: emptySchema,
    risk: 'safe',
    describe: '停掉正在跑的这一回合；排队的消息挂起，等下一条消息时一起发',
  }),
  respond: defineRpc({
    input: z.object({
      ...agentRef,
      requestId: z.string().min(1),
      response: permissionResponseSchema,
    }),
    output: emptySchema,
    risk: 'privileged',
    // 能替你放行或拦下 agent 的操作，只给系统和官方插件（主人定，需求 0238）；host 还不核 allow，行为不变
    allow: ['system', 'official'],
    describe: '回答待处理请求；照内部引擎直接转发，没有回执，处理掉以后对话的待处理请求跟着更新',
  }),
  archive: defineRpc({
    input: z.object(agentRef),
    output: z.object({ archivedAt: z.string() }),
    risk: 'safe',
    describe: '归档对话；正在跑时会打断它',
  }),
  unarchive: defineRpc({
    input: z.object(agentRef),
    output: agentSchema,
    risk: 'safe',
    describe: '恢复归档的对话，回恢复后的对话；没归档时原样返回当前的对话，不打断它',
  }),
  rename: defineRpc({
    input: z.object({ ...agentRef, title: z.string().trim().min(1) }),
    output: emptySchema,
    risk: 'safe',
    describe: '改对话的标题，去掉首尾空白后不能为空；归档的也能改',
  }),
  applyConfig: defineRpc({
    input: applyConfigInputSchema,
    output: agentSchema,
    risk: 'privileged',
    describe:
      '按模型、模式、思考强度的顺序改设置，回改完的对话；提供方不是 expectedProvider 或对话已归档回 CONFLICT，' +
      '提供方不接受这个值回 INVALID_INPUT；哪一步被拒就停在那一步，前面改了的保留',
  }),
  clearAttention: defineRpc({
    input: z.object(agentRef),
    output: emptySchema,
    risk: 'safe',
    describe: '清掉对话的未读标记，所有客户端一起消失；已归档的对话照内部引擎不动',
  }),
  markUnread: defineRpc({
    input: z.object(agentRef),
    output: emptySchema,
    risk: 'safe',
    describe:
      '把看过的对话标回未读，所有客户端一起出蓝点；清掉未读、再跑起来、归档时去掉。在跑、要输入、已归档、本来就未读的回 CONFLICT',
  }),
  reload: defineRpc({
    input: z.object(agentRef),
    output: agentSchema,
    risk: 'destructive',
    describe: '从内部引擎存的记录重开对话，回重开后的对话；正在跑的回合被打断，归档的一起恢复归档',
  }),
  withdrawQueued: defineRpc({
    input: z.object(queuedMessageRef),
    output: z.object({ item: queuedMessageSchema }),
    risk: 'safe',
    describe:
      '撤回一条排队的消息，回撤回的那一条（客户端拿它放回输入框）；没有这一条回 NOT_FOUND，已经在发了回 CONFLICT',
  }),
  promoteQueued: defineRpc({
    input: z.object({
      ...queuedMessageRef,
      /** 照内部引擎，提前发出时运行中只能打断或插话，不能再排队。 */
      activeTurnBehavior: activeTurnBehaviorSchema.exclude(['queue']),
    }),
    output: emptySchema,
    risk: 'privileged',
    describe:
      '现在就发出这一条和排在它前面的，运行中按 activeTurnBehavior 处理；没有这一条回 NOT_FOUND，已经在发了回 CONFLICT',
  }),
  stopBackgroundWork: defineRpc({
    input: z.object({ ...agentRef, itemId: z.string().min(1) }),
    output: emptySchema,
    risk: 'destructive',
    describe:
      '停掉一件后台任务（`agents.backgroundWork` 里的一项）；没有这一项回 NOT_FOUND，这一项不能停、没停成回 CONFLICT',
  }),
  uploadAttachment: defineRpc({
    input: z.object({ source: attachmentSourceSchema }),
    output: z.object({ attachment: uploadedFileAttachmentSchema }),
    risk: 'privileged',
    describe:
      '把一个文件交给内部引擎存一份，回随消息带的附件：path 是这台 host 上的文件（最大 50MB），data 是 base64（粘贴来的，最大 32MB：经连接传的要压在连接的缓冲以下）。png、jpeg、gif、webp 当图片，别的当文件。太大回 INVALID_INPUT（details.reason 为 tooLarge），不是文件回 INVALID_INPUT（details.reason 为 notFile），不存在回 NOT_FOUND；引擎没存下回 CONFLICT（details.reason 为 rejected）',
  }),
  readUpload: defineRpc({
    input: z.object({ path: z.string().min(1) }),
    output: z.object({ data: z.string(), mimeType: z.string().min(1) }),
    risk: 'read',
    describe:
      '读回内部引擎存下的一个文件（看图用：附件、消息上 images 里的 path），回 base64 和类型。只认引擎的上传目录，别处的回 INVALID_INPUT（details.reason 为 notUpload）；超过 32MB 回 INVALID_INPUT（details.reason 为 tooLarge）；不在了回 NOT_FOUND',
  }),
  forkContext: defineRpc({
    input: z.object({ ...agentRef, boundary: cursorSchema.optional() }),
    output: z.object({ attachment: chatHistoryAttachmentSchema }),
    risk: 'read',
    describe:
      '分叉要带的那段历史：到 boundary（一条条目的位置，seq 是它的 seqEnd）为止，不给就是到现在为止（包括正在流出来的回复）；取不到回 CONFLICT（details.reason 为 rejected）',
  }),
  rewind: defineRpc({
    input: z.object({ ...agentRef, messageId: z.string().min(1), mode: rewindModeSchema }),
    output: emptySchema,
    risk: 'destructive',
    describe:
      '撤回到一条用户消息之前（`messageId` 是那条消息条目上的）：只撤对话、只把文件改回去，或者两样一起；正在跑的回合先停掉。这个 CLI 不支持这一种回 CONFLICT（details.reason 为 unsupported），内部引擎没撤成回 CONFLICT（details.reason 为 rejected）',
  }),
  fetchTimeline: defineRpc({
    input: fetchTimelineInputSchema,
    output: timelinePageSchema,
    risk: 'read',
    describe: '拉一页历史：最后一页、往上翻或追赶',
  }),
  fetchSubagentTimeline: defineRpc({
    input: fetchSubagentTimelineInputSchema,
    output: timelinePageSchema,
    risk: 'read',
    describe: '拉一页子 agent 自己的过程：最后一页、往上翻或追赶；没有这个子 agent 回 NOT_FOUND',
  }),
  listProviders: defineRpc({
    input: z.object({}),
    output: z.object({ providers: z.array(providerInfoSchema) }),
    risk: 'read',
    describe: '列出能用的提供方，以及它们的模式和模型',
  }),
  listCommands: defineRpc({
    input: z.object(agentRef),
    output: commandsOutput,
    risk: 'read',
    describe: '列这个对话能用的命令和 skill；已归档回 CONFLICT，没列成回 UNAVAILABLE',
  }),
  listDraftCommands: defineRpc({
    input: providerChoiceSchema.extend({
      /** 不给时只有全局的和 CLI 自己的。 */
      workspaceId: workspaceIdSchema.optional(),
    }),
    output: commandsOutput,
    risk: 'read',
    describe:
      '还没有对话时按选择列命令和 skill，要临时起一次 CLI；没选模型用提供方的默认模型；没有这个提供方或目录回 NOT_FOUND，提供方不能用、没列成回 UNAVAILABLE',
  }),
};

const topics = {
  list: defineTopic({
    args: z.object({ filter: agentListFilterSchema.optional() }),
    snapshot: z.object({ items: z.array(agentSchema) }),
    event: agentListEventSchema,
    sequence: 'host',
    describe: '列对话并推送变化',
  }),
  timeline: defineTopic({
    args: z.object(agentRef),
    snapshot: timelinePageSchema,
    event: timelineEventSchema,
    sequence: 'source',
    describe: '对话的条目流：开场是最后一页或游标之后缺的那段，之后推新增和原地更新',
  }),
  queue: defineTopic({
    args: z.object(agentRef),
    snapshot: queueStateSchema,
    event: queueStateSchema,
    sequence: 'host',
    describe: '对话的排队；每次变化推一份新的整份',
  }),
  backgroundWork: defineTopic({
    args: z.object(agentRef),
    snapshot: backgroundWorkStateSchema,
    event: backgroundWorkStateSchema,
    sequence: 'host',
    describe: '对话留在后台跑的事；每次变化推一份新的整份',
  }),
  subagents: defineTopic({
    args: z.object(agentRef),
    snapshot: subagentListSchema,
    event: subagentEventSchema,
    sequence: 'host',
    describe: '对话里 CLI 自己起的子 agent：开场是现在的整份，之后推新增、变化和离开的',
  }),
  subagentTimeline: defineTopic({
    args: z.object(subagentRef),
    snapshot: timelinePageSchema,
    event: timelineEventSchema,
    sequence: 'source',
    describe:
      '一个子 agent 自己的过程，跟对话的条目流一样：开场是最后一页或游标之后缺的那段，之后推新增和原地更新',
  }),
};

/**
 * 对话服务。行为照内部引擎：新建和第一条消息是一个请求、对话 id 由客户端先生成；运行中再发消息按
 * `activeTurnBehavior` 处理；停止后排队的消息挂起；换提供方新开原生会话、带一段整理过的上下文，
 * 对话 id 和条目流的 epoch 不变。对话不存在时每个方法都回 `NOT_FOUND`；内部引擎的错误文字不往外送。
 * 改名、改设置、清未读、重开、撤回和提前之后的对话和排队，照常经 `list`、`queue` 推给所有客户端。
 * 回合统计挂在条目上（`turnMetrics`），正在跑的这一轮、用量、会话累计、后台任务的个数在对话上；
 * 后台任务的明细另订 `backgroundWork`。CLI 自己起的子 agent 订 `subagents`，它自己的过程订 `subagentTimeline`；
 * 子 agent 只读。撤回对话以后，被撤掉的条目经 `timeline` 的 `retire` 增量离开对话。
 */
export const agentsContract = defineService('agents', { version: '1.0', methods, topics });
