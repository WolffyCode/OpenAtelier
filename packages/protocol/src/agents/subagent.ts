import { z } from 'zod';

/**
 * CLI 自己起的子 agent（照内部引擎的 ProviderSubagentDescriptor）。只读：能看它的状态和它自己的过程，
 * 不能给它发消息、不能单独停。另开的独立 agent 不在这里。
 * `parentSubagentId` 是它的上一层（子 agent 再起子 agent 时），顶层为 `null`；`toolCallId` 是起它的那条工具调用的
 * `callId`，对上条目流里的 `tool.subAgent`；`subtitle` 是提供方排好的一行补充说明，原样显示、不解析。
 */
export const subagentSchema = z.object({
  id: z.string().min(1),
  parentSubagentId: z.string().nullable(),
  provider: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  subtitle: z.string().nullable(),
  status: z.enum(['running', 'completed', 'failed', 'canceled']),
  createdAt: z.string(),
  updatedAt: z.string(),
  toolCallId: z.string().nullable(),
});

/** 一个子 agent，见 {@link subagentSchema}。 */
export type Subagent = z.output<typeof subagentSchema>;

/** 一个对话现在的子 agent。 */
export const subagentListSchema = z.object({ items: z.array(subagentSchema) });

/** 一个对话现在的子 agent，见 {@link subagentListSchema}。 */
export type SubagentList = z.output<typeof subagentListSchema>;

/** 子 agent 列表的一条增量：新增或变化的一个，或者离开的一个（它的工具调用被撤回了）。 */
export const subagentEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upsert'), subagent: subagentSchema }),
  z.object({ kind: z.literal('remove'), subagentId: z.string().min(1) }),
]);

/** 子 agent 列表的一条增量，见 {@link subagentEventSchema}。 */
export type SubagentEvent = z.output<typeof subagentEventSchema>;
