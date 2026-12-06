import { z } from 'zod';
import { cursorSchema } from '../frames.ts';
import { agentIdSchema } from '../ids.ts';
import { chatItemSchema } from './chat-item.ts';

/** 一次最多取多少条。 */
export const MAX_TIMELINE_PAGE = 200;

/**
 * 条目流的一页。`start`、`end` 是这一页两头的游标，空页时为 `null`；`reset` 为真表示带来的游标对不上
 * （`epoch` 换了或者太旧），这一页是最后一页、要整段替换。照内部引擎的 fetch_agent_timeline_response。
 */
export const timelinePageSchema = z.object({
  epoch: z.string().min(1),
  items: z.array(chatItemSchema),
  start: cursorSchema.nullable(),
  end: cursorSchema.nullable(),
  hasOlder: z.boolean(),
  hasNewer: z.boolean(),
  reset: z.boolean(),
});

/** 条目流的一页，见 {@link timelinePageSchema}。 */
export type TimelinePage = z.output<typeof timelinePageSchema>;

/**
 * 条目流的一条增量：
 * - `item`：新增一条，或者按 `id` 原地替换一条（流式回复合进来、工具调用结束）。`sub.event` 的 `seq` 就是这一条的
 *   `seqEnd`；一轮跑完给回合尾巴那一条补统计时是原地刷新，不占新的 `seq`。
 * - `retire`：撤回了对话。位置（`seqStart`）在 `fromSeq` 或之后的条目都离开对话，照内部引擎的「退役」；
 *   它在条目流里占一个 `seq`。
 */
export const timelineEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('item'), item: chatItemSchema }),
  z.object({ kind: z.literal('retire'), fromSeq: z.number().int().nonnegative() }),
]);

/** 条目流的一条增量，见 {@link timelineEventSchema}。 */
export type TimelineEvent = z.output<typeof timelineEventSchema>;

// 拉哪一段：对话的条目流和子 agent 的过程用同一套
const timelineRange = {
  direction: z.enum(['tail', 'before', 'after']),
  cursor: cursorSchema.optional(),
  limit: z.number().int().min(1).max(MAX_TIMELINE_PAGE).optional(),
};

// 往上翻和追赶要带游标；取最后一页不带
const CURSOR_RULE = { message: '往上翻和追赶要带游标', path: ['cursor'] };

function hasCursorWhenNeeded(input: { direction: string; cursor?: unknown }): boolean {
  return input.direction === 'tail' || input.cursor !== undefined;
}

/**
 * 拉历史：`tail` 取最后一页（不带游标）、`before` 往上翻（带这一页的 `start`）、`after` 追赶（带 `end`）。
 * 按整回合取，不把一个回合切成两半。
 */
export const fetchTimelineInputSchema = z
  .object({ agentId: agentIdSchema, ...timelineRange })
  .refine(hasCursorWhenNeeded, CURSOR_RULE);

/** 拉一个子 agent 的过程，规则跟 {@link fetchTimelineInputSchema} 一样。 */
export const fetchSubagentTimelineInputSchema = z
  .object({ agentId: agentIdSchema, subagentId: z.string().min(1), ...timelineRange })
  .refine(hasCursorWhenNeeded, CURSOR_RULE);
