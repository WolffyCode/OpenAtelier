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
