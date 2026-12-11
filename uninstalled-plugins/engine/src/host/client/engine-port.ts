import type { MessageAttachment, RewindMode } from '@openatelier/sdk';
import type {
  EngineAgent,
  EngineBackgroundWorkItem,
  EngineCommand,
  EngineFileMatch,
  EngineForkContext,
  EngineProvider,
  EngineQueueMiss,
  EngineSubagent,
  EngineTimelinePage,
  EngineUploadedFile,
  EngineWithdrawal,
  EngineWorkspace,
} from '../translate/engine-shapes.ts';
import type {
  AgentListListener,
  BackgroundWorkListener,
  EngineWatch,
  QueueListener,
  SubagentListener,
  TimelineListener,
  WorkspaceListListener,
} from './engine-watchers.ts';

/** 发给 agent 的一条消息（已经按协议校验过）。 */
export interface EngineMessage {
  readonly messageId: string;
  readonly text: string;
  readonly attachments?: readonly MessageAttachment[] | undefined;
}

/** 要交给引擎存的一个文件。 */
export interface EngineFileUpload {
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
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
  /**
   * 分叉要带的那段历史：到 `boundary`（一条条目的位置）为止，不给就是到现在为止。引擎取不到时抛错。
   */
  forkContext(
    agentId: string,
    boundary: { readonly epoch: string; readonly seq: number } | undefined,
  ): Promise<EngineForkContext>;
  /** 交给引擎存一个文件（存到它自己的上传目录里），回存下的那份。没存成时抛错，错误文字是引擎给的原因。 */
  uploadFile(file: EngineFileUpload): Promise<EngineUploadedFile>;
  /** 撤回到一条用户消息之前；正在跑的回合引擎自己先停掉。没撤成时抛错。 */
  rewind(agentId: string, messageId: string, mode: RewindMode): Promise<void>;
  fetchTimeline(agentId: string, input: EngineFetchInput): Promise<EngineTimelinePage>;
  /** 这个对话里 CLI 自己起的子 agent。 */
  listSubagents(agentId: string): Promise<EngineSubagent[]>;
  /**
   * 拉一页子 agent 自己的过程。引擎只给合好的页，`input.projection` 不起作用；没有这个子 agent 时抛错。
   */
  fetchSubagentTimeline(
    agentId: string,
    subagentId: string,
    input: EngineFetchInput,
  ): Promise<EngineTimelinePage>;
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
  watchSubagents(listener: SubagentListener): EngineWatch;
}
