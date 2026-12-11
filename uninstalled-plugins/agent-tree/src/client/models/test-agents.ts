import {
  agentIdSchema,
  hostIdSchema,
  workspaceIdSchema,
  type Agent,
  type AgentId,
  type HostId,
  type WorkspaceId,
} from '@openatelier/sdk';
import {
  projectKeyOf,
  type TreeConversation,
  type TreeData,
  type TreeProject,
} from './tree-rows.ts';
import { QUIET_AGENT_FIELDS } from '@openatelier/testkit';

// 单测用的对话和目录：只填列表要看的字段，其余给个能过 schema 的值

/** 测试里的 host。 */
export const HOST: HostId = hostIdSchema.parse('host-1');

/** 测试里的目录 id。 */
function workspaceId(name: string): WorkspaceId {
  return workspaceIdSchema.parse(`ws-${name}`);
}

/** 测试里加进树的项目：路径是 `/repo/<name>`。 */
export function project(name: string): TreeProject {
  return { hostId: HOST, workspaceId: workspaceId(name), path: `/repo/${name}` };
}

/** 测试里的「现在」：对话的时间都从它往前推。 */
const NOW_MS = Date.parse('2026-12-05T12:00:00Z');
const MINUTE_MS = 60_000;
let agentCount = 0;
// 核心代码的类型检查面里没有 crypto，对话 id 按序号拼一个合格的 UUID
const UUID_TAIL_LENGTH = 12;

/** 第 `index` 个对话本身：id 和标题按序号，空闲、没有提醒、在 `workspace` 目录里，最后发消息的时间按 `minutesAgo` 往前推。 */
function numberedAgent(index: number, workspace: string, minutesAgo: number): Agent {
  const time = new Date(NOW_MS - minutesAgo * MINUTE_MS).toISOString();
  return {
    id: agentIdSchema.parse(
      `00000000-0000-4000-8000-${String(index).padStart(UUID_TAIL_LENGTH, '0')}`,
    ),
    workspaceId: workspaceId(workspace),
    cwd: `/repo/${workspace}`,
    provider: 'claude',
    model: null,
    thinkingOptionId: null,
    currentModeId: null,
    availableModes: [],
    status: 'idle',
    title: `对话 ${index}`,
    createdAt: time,
    updatedAt: time,
    lastUserMessageAt: time,
    ...QUIET_AGENT_FIELDS,
  };
}

/** 一个对话：默认空闲、没有提醒、在 `workspace` 目录里，最后发消息的时间按 `minutesAgo` 往前推。 */
export function agentIn(
  workspace: string,
  overrides: Partial<Agent> & { readonly minutesAgo?: number } = {},
): TreeConversation {
  agentCount += 1;
  const { minutesAgo = agentCount, ...fields } = overrides;
  return {
    hostId: HOST,
    agent: { ...numberedAgent(agentCount, workspace, minutesAgo), ...fields },
  };
}

/** 共享对话数据里取到的对话本身：id 是给的，别的照 {@link agentIn} 的默认，不占它的序号。 */
export function loadedAgent(id: AgentId): Agent {
  return { ...numberedAgent(0, 'repo', 0), id };
}

/** 树要的后台数据：给出的对话，目录名就是路径最后一段，`chats` 里的目录是私有目录。 */
export function treeData(
  conversations: readonly TreeConversation[],
  chatWorkspaces: readonly string[] = [],
): TreeData {
  return {
    conversations: conversations.filter(({ agent }) => agent.archivedAt === null),
    archived: conversations.filter(({ agent }) => agent.archivedAt !== null),
    workspaces: {},
    chatWorkspaceKeys: chatWorkspaces.map((name) =>
      projectKeyOf({ hostId: HOST, workspaceId: workspaceId(name) }),
    ),
  };
}
