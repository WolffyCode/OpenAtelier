import {
  agentSchema,
  providerInfoSchema,
  queuedMessageSchema,
  queueStateSchema,
  workspaceSchema,
  type Agent,
  type ProviderInfo,
  type QueuedMessage,
  type QueueState,
  type Workspace,
  type WorkspaceKind,
} from '@openatelier/sdk';
import { toToolDetail } from './chat-item.ts';
import {
  engineQueuedMessageSchema,
  type EngineAgent,
  type EnginePermission,
  type EngineProvider,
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
  });
}

/** 引擎的提供方快照 → 协议的提供方。只放出能选的模型，旧版本的模型不放。 */
export function toProviderInfo(provider: EngineProvider): ProviderInfo {
  const selectableModels = (provider.models ?? []).filter(
    (model) => model.isSelectable !== false && model.legacy !== true,
  );
  return providerInfoSchema.parse({
    id: provider.provider,
    label: provider.label ?? provider.provider,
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

/** 引擎排队里的一项 → 协议的排队消息。按白名单重建，发送方、附件不往外送。 */
export function toQueuedMessage(item: unknown): QueuedMessage {
  const queued = engineQueuedMessageSchema.parse(item);
  return queuedMessageSchema.parse({
    id: queued.id,
    enqueuedAt: queued.enqueuedAt,
    text: queued.text,
    held: queued.held,
    state: queued.state,
    ...(queued.providerSwitch === undefined ? {} : { providerSwitch: queued.providerSwitch }),
  });
}

/** 引擎的排队 → 协议的排队。 */
export function toQueueState(isHeld: boolean, items: readonly unknown[]): QueueState {
  return queueStateSchema.parse({ held: isHeld, items: items.map(toQueuedMessage) });
}

/** 引擎的工作区 → 协议的目录。种类由调用方按路径算好。 */
export function toWorkspace(workspace: EngineWorkspace, kind: WorkspaceKind): Workspace {
  return workspaceSchema.parse({
    id: workspace.id,
    path: workspace.workspaceDirectory,
    name: workspace.name,
    kind,
  });
}
