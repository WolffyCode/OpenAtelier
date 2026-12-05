import { z } from 'zod';
import { defineRpc, defineService, defineTopic } from './contract.ts';
import { workspaceIdSchema } from './ids.ts';

/**
 * 目录：某台 host 上的一个本地目录（引擎里的工作区）。对话都属于某个目录。
 * 对照引擎的工作区描述，只留 id、目录和显示名。
 */
export const workspaceSchema = z.object({
  id: workspaceIdSchema,
  /** 规范化后的绝对路径。 */
  path: z.string().min(1),
  /** 显示名：默认取路径的最后一段。 */
  name: z.string(),
});

/** 目录，见 {@link workspaceSchema}。 */
export type Workspace = z.output<typeof workspaceSchema>;

/** `workspaces.list` 的增量：一个目录新增或变了，或者不在了。 */
export const workspaceListEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upsert'), workspace: workspaceSchema }),
  z.object({ kind: z.literal('remove'), workspaceId: workspaceIdSchema }),
]);

/** `workspaces.list` 的增量，见 {@link workspaceListEventSchema}。 */
export type WorkspaceListEvent = z.output<typeof workspaceListEventSchema>;

/**
 * 目录服务。`open` 按路径打开目录、没有就建：host 先把路径规范化，同一个路径只有一个目录，子目录是另一个目录；
 * 路径不存在或者不是目录回 `NOT_FOUND`。
 */
export const workspacesContract = defineService('workspaces', {
  methods: {
    open: defineRpc({
      input: z.object({ path: z.string().min(1) }),
      output: workspaceSchema,
      risk: 'safe',
      describe: '按路径打开目录，没有就建；同一个路径只有一个目录',
    }),
  },
  topics: {
    list: defineTopic({
      args: z.object({ ids: z.array(workspaceIdSchema).optional() }),
      snapshot: z.object({ items: z.array(workspaceSchema) }),
      event: workspaceListEventSchema,
      sequence: 'host',
      describe: '列目录并推送变化；带 ids 时只列这几个',
    }),
  },
});
