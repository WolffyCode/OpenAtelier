import type { RewindMode } from '@openatelier/sdk';
import type {
  EngineAgent,
  EngineBackgroundWorkItem,
  EngineCommand,
  EngineFileMatch,
  EngineProvider,
  EngineQueueMiss,
  EngineTimelinePage,
  EngineWithdrawal,
  EngineWorkspace,
} from '../translate/engine-shapes.ts';
import type {
  AgentListListener,
  BackgroundWorkListener,
  EngineWatch,
  QueueListener,
  TimelineListener,
  WorkspaceListListener,
} from './engine-watchers.ts';

/** 发给 agent 的一条消息（已经按协议校验过）。 */
export interface EngineMessage {
  readonly messageId: string;
  readonly text: string;
  readonly images?: readonly { readonly data: string; readonly mimeType: string }[] | undefined;
}

/** 提供方和它的设置。 */
export interface EngineProviderChoice {
  readonly provider: string;
  readonly model?: string | null | undefined;
  readonly modeId?: string | null | undefined;
  readonly thinkingOptionId?: string | null | undefined;
}

/** 新建对话的参数。 */
export interface EngineCreateInput extends EngineProviderChoice {
  readonly agentId: string;
  readonly workspaceId: string;
  readonly cwd: string;
  readonly message: EngineMessage;
}

/** 还没有对话时列命令的参数。没有模型时引擎直接回空表，所以调用方先定好。 */
export interface EngineDraftCommandsInput extends EngineProviderChoice {
  readonly cwd: string;
}

/** 整组改设置的参数：没给的项不动；`null` 表示恢复提供方的默认。 */
export interface EngineConfigInput {
  readonly expectedProvider: string;
  readonly model?: string | null | undefined;
  readonly thinkingOptionId?: string | null | undefined;
  readonly modeId?: string | undefined;
}

/** 拉一页历史的参数。 */
export interface EngineFetchInput {
  readonly direction: 'tail' | 'before' | 'after';
  readonly cursor?: { readonly epoch: string; readonly seq: number } | undefined;
  readonly limit?: number | undefined;
  /** `projected` 按引擎的规则合好（拉历史用）；`canonical` 是一行行原始的（续上缺口用）。 */
  readonly projection: 'projected' | 'canonical';
}

/** 对待处理请求的回答，照引擎的形状。 */
export type EnginePermissionResponse =
  | {
      readonly behavior: 'allow';
      readonly selectedActionId?: string | undefined;
      readonly updatedInput?: Record<string, unknown> | undefined;
    }
  | {
      readonly behavior: 'deny';
      readonly selectedActionId?: string | undefined;
      readonly message?: string | undefined;
      readonly interrupt?: boolean | undefined;
    };

/**
 * 对话服务用到的引擎能力：方法对照表的全部条目。真实的实现是 `EngineGateway`（连着的引擎客户端），
 * 单测里换成按脚本回答的假引擎。
 */
export interface EnginePort {
  openWorkspace(path: string): Promise<EngineWorkspace>;
  getAgent(agentId: string): Promise<EngineAgent | undefined>;
  createAgent(input: EngineCreateInput): Promise<EngineAgent>;
  sendMessage(
    agentId: string,
    message: EngineMessage,
    activeTurnBehavior: 'interrupt' | 'steer' | 'queue',
  ): Promise<{ readonly queuedMessageId: string | undefined }>;
  switchProvider(
    agentId: string,
    input: EngineProviderChoice & {
      readonly message: EngineMessage;
      readonly shouldQueue: boolean;
    },
  ): Promise<{
    readonly agent: EngineAgent | undefined;
    readonly queuedMessageId: string | undefined;
  }>;
  cancel(agentId: string): Promise<void>;
  respondToPermission(
    agentId: string,
    requestId: string,
    response: EnginePermissionResponse,
  ): Promise<void>;
  archive(agentId: string): Promise<string>;
  rename(agentId: string, title: string): Promise<void>;
  refresh(agentId: string): Promise<void>;
  applyConfig(agentId: string, input: EngineConfigInput): Promise<void>;
  clearAttention(agentId: string): Promise<void>;
  withdrawQueued(agentId: string, messageId: string): Promise<EngineWithdrawal>;
  /** 没成时返回原因。 */
  promoteQueued(
    agentId: string,
    messageId: string,
    activeTurnBehavior: 'interrupt' | 'steer',
  ): Promise<EngineQueueMiss | undefined>;
  /** 撤回到一条用户消息之前；正在跑的回合引擎自己先停掉。没撤成时抛错。 */
  rewind(agentId: string, messageId: string, mode: RewindMode): Promise<void>;
  fetchTimeline(agentId: string, input: EngineFetchInput): Promise<EngineTimelinePage>;
  listBackgroundWork(agentId: string): Promise<EngineBackgroundWorkItem[]>;
  /** 停一件后台任务：`item` 要带着引擎给的 `stopToken`。没停成时抛错。 */
  stopBackgroundWork(agentId: string, item: EngineBackgroundWorkItem): Promise<void>;
  listProviders(): Promise<EngineProvider[]>;
  /** 没列成时抛错。 */
  listCommands(agentId: string): Promise<EngineCommand[]>;
  /** 临时起一次 CLI 来列；没列成时抛错。 */
  listDraftCommands(input: EngineDraftCommandsInput): Promise<EngineCommand[]>;
  /** 在一个目录里找文件和文件夹，最匹配的在前。 */
  searchFiles(cwd: string, query: string, limit: number): Promise<EngineFileMatch[]>;
  watchAgents(listener: AgentListListener): EngineWatch;
  watchWorkspaces(listener: WorkspaceListListener): EngineWatch;
  watchTimeline(agentId: string, listener: TimelineListener): EngineWatch;
  watchQueue(agentId: string, listener: QueueListener): EngineWatch;
  watchBackgroundWork(listener: BackgroundWorkListener): EngineWatch;
}
