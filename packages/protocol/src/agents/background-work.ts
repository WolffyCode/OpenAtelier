import { z } from 'zod';

/**
 * agent 留在后台跑的一件事（一条要跑很久的命令、一个盯着什么的监视）。照内部引擎的 AgentBackgroundWorkItem，
 * 去掉停它用的凭据（留在 host 里）。`kind` 是开放的：已知的有 `shell`、`monitor`，认不出的界面当「其他」。
 */
export const backgroundWorkItemSchema = z.object({
  id: z.string().min(1),
  kind: z.string(),
  description: z.string().nullable(),
  command: z.string().nullable(),
  startedAt: z.string(),
  canStop: z.boolean(),
});

/** 后台跑着的一件事，见 {@link backgroundWorkItemSchema}。 */
export type BackgroundWorkItem = z.output<typeof backgroundWorkItemSchema>;

/** 一个对话的后台任务：每次变化给一份新的整份，照内部引擎。 */
export const backgroundWorkStateSchema = z.object({
  items: z.array(backgroundWorkItemSchema),
});

/** 一个对话的后台任务，见 {@link backgroundWorkStateSchema}。 */
export type BackgroundWorkState = z.output<typeof backgroundWorkStateSchema>;
