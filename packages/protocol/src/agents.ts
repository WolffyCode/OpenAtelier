import { z } from 'zod';
import {
  activeTurnBehaviorSchema,
  agentSchema,
  permissionResponseSchema,
  providerInfoSchema,
  userMessageInputSchema,
} from './agents/agent.ts';
import { providerChoiceSchema, queueStateSchema } from './agents/queue.ts';
import {
  fetchTimelineInputSchema,
  timelineEventSchema,
  timelinePageSchema,
} from './agents/timeline.ts';
import { defineRpc, defineService, defineTopic } from './contract.ts';
import { agentIdSchema, workspaceIdSchema } from './ids.ts';

const agentRef = { agentId: agentIdSchema };
const emptyOutput = z.object({});

/** `agents.list` 的过滤条件：都不给时列全部没归档的对话。内部引擎不能按目录过滤，由 host 过滤。 */
export const agentListFilterSchema = z.object({
  workspaceIds: z.array(workspaceIdSchema).optional(),
  agentIds: z.array(agentIdSchema).optional(),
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
      workspaceId: workspaceIdSchema,
      message: userMessageInputSchema,
    }),
    output: agentSchema,
    risk: 'privileged',
    describe: '新建对话并发出第一条消息；同一个 agentId 重放不会建出第二个',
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
    output: emptyOutput,
    risk: 'safe',
    describe: '停掉正在跑的这一回合；排队的消息挂起，等下一条消息时一起发',
  }),
  respond: defineRpc({
    input: z.object({
      ...agentRef,
      requestId: z.string().min(1),
      response: permissionResponseSchema,
    }),
    output: emptyOutput,
    risk: 'privileged',
    describe: '回答待处理请求；已在别处处理回 CONFLICT，发出后没等到结果回 UNKNOWN_OUTCOME',
  }),
  archive: defineRpc({
    input: z.object(agentRef),
    output: z.object({ archivedAt: z.string() }),
    risk: 'safe',
    describe: '归档对话；正在跑时会打断它',
  }),
  fetchTimeline: defineRpc({
    input: fetchTimelineInputSchema,
    output: timelinePageSchema,
    risk: 'read',
    describe: '拉一页历史：最后一页、往上翻或追赶',
  }),
  listProviders: defineRpc({
    input: z.object({}),
    output: z.object({ providers: z.array(providerInfoSchema) }),
    risk: 'read',
    describe: '列出能用的提供方，以及它们的模式和模型',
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
};

/**
 * 对话服务。行为照内部引擎：新建和第一条消息是一个请求、对话 id 由客户端先生成；运行中再发消息按
 * `activeTurnBehavior` 处理；停止后排队的消息挂起；换提供方新开原生会话、带一段整理过的上下文，
 * 对话 id 和条目流的 epoch 不变。
 */
export const agentsContract = defineService('agents', { methods, topics });
