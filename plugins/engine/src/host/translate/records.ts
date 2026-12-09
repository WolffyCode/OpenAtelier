import {
  agentCommandSchema,
  agentSchema,
  backgroundWorkItemSchema,
  providerInfoSchema,
  queuedMessageSchema,
  queueStateSchema,
  subagentSchema,
  workspaceFileSchema,
  workspaceSchema,
  type Agent,
  type AgentCommand,
  type BackgroundWorkItem,
  type ProviderInfo,
  type QueuedMessage,
  type QueueState,
  type Subagent,
  type Workspace,
  type WorkspaceFile,
  type WorkspaceKind,
} from '@openatelier/sdk';
import { fromEngineAttachments } from './attachments.ts';
import { toToolDetail } from './chat-item.ts';
import { resumeCommandOf } from './resume-command.ts';
import {
  engineQueuedMessageSchema,
  type EngineAgent,
  type EngineBackgroundWorkItem,
  type EngineCommand,
  type EngineFileMatch,
  type EnginePermission,
  type EngineProvider,
  type EngineSubagent,
  type EngineWorkspace,
} from './engine-shapes.ts';

// 下面每个函数都按白名单逐字段重建，最后按协议的 schema 校验：引擎改了我们读的字段时在这里报错，不往外送坏数据

function toPermission(request: EnginePermission) {
  const detail = request.detail === undefined ? undefined : toToolDetail(request.detail);
  return {
    id: request.id,
    provider: request.provider,
    name: request.name,
    kind: request.kind,
    ...(request.title === undefined ? {} : { title: request.title }),
    ...(request.description === undefined ? {} : { description: request.description }),
    ...(request.input === undefined ? {} : { input: request.input }),
    ...(detail === undefined ? {} : { detail }),
    ...(request.actions === undefined ? {} : { actions: request.actions }),
  };
}

/**
 * 引擎的对话快照 → 协议的对话。没有目录的（不是我们建的，或者引擎的内部 agent）返回 `undefined`：
 * 我们建的对话一律带目录。
 */
export function toAgent(agent: EngineAgent): Agent | undefined {
  if (agent.workspaceId === undefined) {
    return undefined;
  }
  return agentSchema.parse({
    id: agent.id,
    workspaceId: agent.workspaceId,
    cwd: agent.cwd,
    provider: agent.provider,
    model: agent.model,
    thinkingOptionId: agent.thinkingOptionId ?? null,
    currentModeId: agent.currentModeId,
    availableModes: agent.availableModes,
    status: agent.status,
    title: agent.title,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    lastUserMessageAt: agent.lastUserMessageAt,
    archivedAt: agent.archivedAt ?? null,
    requiresAttention: agent.requiresAttention ?? false,
    attentionReason: agent.attentionReason ?? null,
    attentionTimestamp: agent.attentionTimestamp ?? null,
    pendingPermissions: agent.pendingPermissions.map(toPermission),
    lastError: agent.lastError ?? null,
    ...toTurnProgress(agent),
    rewind: rewindSupportOf(agent),
    cliSession: cliSessionOf(agent),
  });
}

/** CLI 自己的会话编号和接着聊的命令；照引擎客户端，正在跑的那份优先，都没有（还没跑过一轮）为 `null`。 */
export function cliSessionOf(agent: EngineAgent): Agent['cliSession'] {
  const id = agent.runtimeInfo?.sessionId ?? agent.persistence?.sessionId ?? null;
  if (id === null || id === '') {
    return null;
  }
  return { id, resumeCommand: resumeCommandOf(agent.provider, id) };
}

/** 这个对话现在的 CLI 支持哪几种撤回：照引擎的三个能力开关，没给的算不支持。 */
export function rewindSupportOf(agent: EngineAgent): Agent['rewind'] {
  return {
    conversation: agent.capabilities?.supportsRewindConversation ?? false,
    files: agent.capabilities?.supportsRewindFiles ?? false,
    both: agent.capabilities?.supportsRewindBoth ?? false,
  };
}

// 对话上跟回合进度有关的四项：正在跑的回合、最近一次的用量、会话累计、后台任务的个数；引擎没给的补成 null 或空
function toTurnProgress(
  agent: EngineAgent,
): Pick<Agent, 'activeTurn' | 'usage' | 'sessionMetrics' | 'backgroundWork'> {
  return {
    activeTurn: agent.activeTurn ?? null,
    usage: agent.lastUsage ?? null,
    sessionMetrics: agent.sessionMetrics ?? [],
    backgroundWork: toBackgroundWorkSummary(agent.backgroundWork),
  };
}

// 照引擎的约定：没给在跑几个，就是全部都在跑
function toBackgroundWorkSummary(summary: EngineAgent['backgroundWork']) {
  if (summary === undefined) {
    return null;
  }
  return { count: summary.count, runningCount: summary.runningCount ?? summary.count };
}

/** 引擎的一件后台任务 → 协议的后台任务。停它用的凭据不往外送。 */
export function toBackgroundWorkItem(item: EngineBackgroundWorkItem): BackgroundWorkItem {
  return backgroundWorkItemSchema.parse({
    id: item.id,
    kind: item.kind,
    description: item.description,
    command: item.command ?? null,
    startedAt: item.startedAt,
    canStop: item.canStop === true && item.stopToken !== undefined,
  });
}

/** 引擎的子 agent → 协议的子 agent。它的工作目录、所属对话不往外送；引擎没给的补成 `null`。 */
export function toSubagent(subagent: EngineSubagent): Subagent {
  return subagentSchema.parse({
    id: subagent.id,
    parentSubagentId: subagent.parentSubagentId ?? null,
    provider: subagent.provider,
    title: subagent.title,
    description: subagent.description,
    subtitle: subagent.subtitle ?? null,
    status: subagent.status,
    createdAt: subagent.createdAt,
    updatedAt: subagent.updatedAt,
    toolCallId: subagent.toolCallId,
  });
}

/**
 * 引擎的提供方快照 → 协议的提供方。只放出能选的模型，旧版本的模型不放。引擎的快照不说自定义的提供方扩展了
 * 哪个 CLI，由调用方按配置给 `cli`；内置的就是它自己。
 */
export function toProviderInfo(
  provider: EngineProvider,
  cli: string = provider.provider,
): ProviderInfo {
  const selectableModels = (provider.models ?? []).filter(
    (model) => model.isSelectable !== false && model.legacy !== true,
  );
  return providerInfoSchema.parse({
    id: provider.provider,
    label: provider.label ?? provider.provider,
    cli,
    source: provider.source === 'custom' ? 'custom' : 'official',
    description: provider.description ?? null,
    status: provider.status,
    error: provider.error ?? null,
    defaultModeId: provider.defaultModeId ?? null,
    modes: provider.modes ?? [],
    models: selectableModels.map((model) => ({
      id: model.id,
      label: model.label,
      isDefault: model.isDefault ?? false,
      thinkingOptions: (model.thinkingOptions ?? []).map(({ id, label }) => ({ id, label })),
      defaultThinkingOptionId: model.defaultThinkingOptionId ?? null,
    })),
  });
}

/** 引擎列出来的一条命令 → 协议的命令。引擎没分类的照它的客户端当命令：只能写在消息开头。 */
export function toAgentCommand(command: EngineCommand): AgentCommand {
  return agentCommandSchema.parse({
    name: command.name,
    description: command.description,
    argumentHint: command.argumentHint === '' ? null : command.argumentHint,
    kind: command.kind ?? 'command',
  });
}

/** 引擎在目录里找到的一项 → 协议的。 */
export function toWorkspaceFile(match: EngineFileMatch): WorkspaceFile {
  return workspaceFileSchema.parse({
    path: match.path,
    kind: match.kind === 'directory' ? 'dir' : 'file',
  });
}

/** 引擎排队里的一项 → 协议的排队消息。按白名单重建：发送方不往外送，附件只送文件。 */
export function toQueuedMessage(item: unknown): QueuedMessage {
  const queued = engineQueuedMessageSchema.parse(item);
  const attachments = fromEngineAttachments(queued.attachments ?? []);
  return queuedMessageSchema.parse({
    id: queued.id,
    enqueuedAt: queued.enqueuedAt,
    text: queued.text,
    held: queued.held,
    state: queued.state,
    ...(queued.providerSwitch === undefined ? {} : { providerSwitch: queued.providerSwitch }),
    ...(attachments.length === 0 ? {} : { attachments }),
  });
}

/** 引擎的排队 → 协议的排队。 */
export function toQueueState(isHeld: boolean, items: readonly unknown[]): QueueState {
  return queueStateSchema.parse({ held: isHeld, items: items.map(toQueuedMessage) });
}

/**
 * 引擎的工作区 → 协议的目录。种类由调用方按路径算好。显示名就是目录名，不用引擎起的名字：引擎是「项目 + 分支」的
 * 模型，给 git 仓库起的名字是当前分支，还会自己写标题；我们是「目录」的模型，界面上也没有给目录起名的地方。
 */
export function toWorkspace(workspace: EngineWorkspace, kind: WorkspaceKind): Workspace {
  const path = workspace.workspaceDirectory;
  // 照引擎推名字时取目录名的算法：反斜杠也当分隔符，取最后一段；根目录没有最后一段，用整条路径
  const segments = path
    .replaceAll('\\', '/')
    .split('/')
    .filter((segment) => segment.length > 0);
  return workspaceSchema.parse({
    id: workspace.id,
    path,
    name: segments.at(-1) ?? path,
    kind,
  });
}
