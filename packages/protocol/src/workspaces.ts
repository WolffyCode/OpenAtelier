import { z } from 'zod';
import { defineRpc, defineService, defineTopic } from './contract.ts';
import { fsKindSchema } from './fs.ts';
import { workspaceIdSchema } from './ids.ts';

/** `workspaces.searchFiles` 不给 `limit` 时最多几条，照内部引擎的客户端。 */
export const WORKSPACE_SEARCH_DEFAULT = 50;

/** `workspaces.searchFiles` 最多几条，照内部引擎。 */
export const WORKSPACE_SEARCH_MAX = 100;

/**
 * 目录的种类：`project` 是用户打开的项目目录；`private` 是不带目录新建对话时 host 给那个对话建的私有目录
 * （`$OPENATELIER_HOME/private/<agentId>/`），界面不显示它的路径和名字，把对话放进「对话」分区。
 */
export const workspaceKindSchema = z.enum(['project', 'private']);

/** 目录的种类，见 {@link workspaceKindSchema}。 */
export type WorkspaceKind = z.output<typeof workspaceKindSchema>;

/** 私有目录都放在 host 数据目录（`$OPENATELIER_HOME`）下的这个子目录里，每个对话一个，以对话 id 命名。 */
export const PRIVATE_WORKSPACES_DIRECTORY = 'private';

/**
 * 目录：某台 host 上的一个本地目录（引擎里的工作区）。对话都属于某个目录。
 * 对照引擎的工作区描述，只留 id、目录和显示名，加上 host 按路径算出来的种类。
 */
export const workspaceSchema = z.object({
  id: workspaceIdSchema,
  /** 规范化后的绝对路径。 */
  path: z.string().min(1),
  /** 显示名：默认取路径的最后一段。私有目录的是对话 id，界面用对话的标题。 */
  name: z.string(),
  /** host 按路径是不是在私有目录下算出来，不另外存。 */
  kind: workspaceKindSchema,
});

/** 目录，见 {@link workspaceSchema}。 */
export type Workspace = z.output<typeof workspaceSchema>;

/** 在目录里找到的一项：相对这个目录的路径，是文件夹还是文件。 */
export const workspaceFileSchema = z.object({ path: z.string().min(1), kind: fsKindSchema });

/** 在目录里找到的一项，见 {@link workspaceFileSchema}。 */
export type WorkspaceFile = z.output<typeof workspaceFileSchema>;

/** `workspaces.list` 的增量：一个目录新增或变了，或者不在了。 */
export const workspaceListEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upsert'), workspace: workspaceSchema }),
  z.object({ kind: z.literal('remove'), workspaceId: workspaceIdSchema }),
]);

/** `workspaces.list` 的增量，见 {@link workspaceListEventSchema}。 */
export type WorkspaceListEvent = z.output<typeof workspaceListEventSchema>;

/**
 * 目录服务。`open` 按路径打开目录、没有就建：host 先把路径规范化，同一个路径只有一个目录，子目录是另一个目录；
 * 路径不存在或者不是目录回 `NOT_FOUND`。`list` 两种目录都列：不带 `ids` 订整台 host 的目录，`kind` 为 `private`
 * 的就是不属于任何项目的对话所在的目录。
 */
export const workspacesContract = defineService('workspaces', {
  version: '1.0',
  methods: {
    open: defineRpc({
      input: z.object({ path: z.string().min(1) }),
      output: workspaceSchema,
      risk: 'safe',
      describe: '按路径打开目录，没有就建；同一个路径只有一个目录',
    }),
    searchFiles: defineRpc({
      input: z.object({
        workspaceId: workspaceIdSchema,
        query: z.string(),
        limit: z.number().int().min(1).max(WORKSPACE_SEARCH_MAX).optional(),
      }),
      output: z.object({ items: z.array(workspaceFileSchema) }),
      risk: 'read',
      describe:
        '在一个目录里按名字或相对路径找文件和文件夹，最匹配的在前；query 为空给第一层；不给 .gitignore 忽略的；没有这个目录回 NOT_FOUND',
    }),
  },
  topics: {
    list: defineTopic({
      args: z.object({ ids: z.array(workspaceIdSchema).optional() }),
      snapshot: z.object({ items: z.array(workspaceSchema) }),
      event: workspaceListEventSchema,
      sequence: 'host',
      describe: '列目录（项目目录和私有目录）并推送变化；带 ids 时只列这几个',
    }),
  },
});
