import { z } from 'zod';

/** host 的 id：每台 host 一个，跨重启不变。客户端引用后台资源时都带上它。 */
export const hostIdSchema = z.string().min(1).brand<'HostId'>();
/** host 的 id，见 {@link hostIdSchema}。 */
export type HostId = z.output<typeof hostIdSchema>;

/** 目录（引擎里的工作区）的 id，由 host 分配。 */
export const workspaceIdSchema = z.string().min(1).brand<'WorkspaceId'>();
/** 目录的 id，见 {@link workspaceIdSchema}。 */
export type WorkspaceId = z.output<typeof workspaceIdSchema>;

/**
 * 对话的 id：UUID。新对话由客户端先生成，发第一条消息时连同它一起建出来；重放同一个 id 不会建出第二个。
 * 内部引擎要求它是 UUID。
 */
export const agentIdSchema = z.uuid().brand<'AgentId'>();
/** 对话的 id，见 {@link agentIdSchema}。 */
export type AgentId = z.output<typeof agentIdSchema>;

/** 一个客户端连接自报的 id：同一个客户端重连时不变，用来在 host 的日志里认出它。 */
export const clientIdSchema = z.string().min(1).brand<'ClientId'>();
/** 客户端的 id，见 {@link clientIdSchema}。 */
export type ClientId = z.output<typeof clientIdSchema>;

const NAME_PART = '[a-z0-9]+(?:-[a-z0-9]+)*';
const PLUGIN_ID_PATTERN = new RegExp(`^${NAME_PART}\\.${NAME_PART}$`);
const TYPE_ID_PATTERN = new RegExp(`^${NAME_PART}\\.${NAME_PART}/${NAME_PART}$`);

/**
 * 是不是插件 id 的写法：`<作者>.<名字>`，全小写、用短横线连词，比如 `openatelier.files`、`alice.req-board`。
 * 插件 id 是给人看的名字，不做品牌类型。
 */
export function isPluginId(text: string): boolean {
  return PLUGIN_ID_PATTERN.test(text);
}

/** 是不是类型 id（组件、模型、卡片类型这类）的写法：`<插件 id>/<名字>`，比如 `openatelier.files/tree`。 */
export function isTypeId(text: string): boolean {
  return TYPE_ID_PATTERN.test(text);
}

/** 插件 id 的 schema：`<作者>.<名字>`，见 {@link isPluginId}。 */
export const pluginIdSchema = z
  .string()
  .refine(isPluginId, '要写成 <作者>.<名字>，全小写、用短横线连词');

/** 插件 id，见 {@link pluginIdSchema}。 */
export type PluginId = z.output<typeof pluginIdSchema>;
