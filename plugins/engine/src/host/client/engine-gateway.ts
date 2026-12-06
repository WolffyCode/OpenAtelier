/**
 * 方法对照表：插件里只有这里调引擎客户端的方法。每个方法写明对应引擎的哪个请求；引擎的回复先按
 * `translate/engine-shapes.ts` 的白名单解析，解析不了就在这里报错，报错里写明是哪个方法、哪个字段。
 * 引擎客户端的方法名、参数形状是没承诺稳定的那部分，升级时类型检查和契约测试会先在这里报出来。
 */
import { randomUUID } from 'node:crypto';
import type { EngineClient } from '../runtime/engine-runtime.ts';
import { z, type RewindMode } from '@openatelier/sdk';
import { toEngineAttachments } from '../translate/attachments.ts';
import type {
  EngineConfigInput,
  EngineCreateInput,
  EngineDraftCommandsInput,
  EngineFetchInput,
  EngineFileUpload,
  EngineMessage,
  EnginePermissionResponse,
  EnginePort,
  EngineProviderChoice,
} from './engine-port.ts';
import {
  watchAgents,
  watchBackgroundWork,
  watchQueue,
  watchSubagents,
  watchTimeline,
  watchWorkspaces,
  type AgentListListener,
  type BackgroundWorkListener,
  type EngineWatch,
  type QueueListener,
  type SubagentListener,
  type TimelineListener,
  type WorkspaceListListener,
} from './engine-watchers.ts';
import {
  engineAgentSchema,
  engineBackgroundWorkItemSchema,
  engineCommandSchema,
  engineFileMatchSchema,
  engineForkContextSchema,
  enginePromotionSchema,
  engineProviderSchema,
  engineSubagentSchema,
  engineSubagentTimelineSchema,
  engineTimelinePageSchema,
  engineUploadResultSchema,
  engineWithdrawalSchema,
  engineWorkspaceSchema,
  type EngineAgent,
  type EngineBackgroundWorkItem,
  type EngineCommand,
  type EngineFileMatch,
  type EngineForkContext,
  type EngineProvider,
  type EngineQueueMiss,
  type EngineSubagent,
  type EngineTimelinePage,
  type EngineUploadedFile,
  type EngineWithdrawal,
} from '../translate/engine-shapes.ts';

/** 我们建的对话都带这个标签（引擎的标签随对话记录存），以后引擎桥按它认出我们的对话。 */
export const MANAGED_LABEL = { key: 'oa.managed', value: 'true' } as const;

function parseOrExplain<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
  method: string,
): z.output<Schema> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`引擎 ${method} 的回复跟预期的形状对不上：${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

function optionalChoice(choice: EngineProviderChoice) {
  return {
    ...(choice.model === undefined ? {} : { model: choice.model }),
    ...(choice.modeId === undefined ? {} : { modeId: choice.modeId }),
    ...(choice.thinkingOptionId === undefined ? {} : { thinkingOptionId: choice.thinkingOptionId }),
  };
}

// 新建时没选的项交给引擎按提供方的默认补齐，所以 null 和没给一样，都不传
function chosen(value: string | null | undefined): value is string {
  return value !== null && value !== undefined;
}

function createChoice(choice: EngineProviderChoice) {
  return {
    ...(chosen(choice.model) ? { model: choice.model } : {}),
    ...(chosen(choice.modeId) ? { modeId: choice.modeId } : {}),
    ...(chosen(choice.thinkingOptionId) ? { thinkingOptionId: choice.thinkingOptionId } : {}),
  };
}

// 引擎的类型不收值为 undefined 的键：没给的就不带
function toEngineResponse(response: EnginePermissionResponse) {
  const selected =
    response.selectedActionId === undefined ? {} : { selectedActionId: response.selectedActionId };
  if (response.behavior === 'allow') {
    const updated =
      response.updatedInput === undefined ? {} : { updatedInput: response.updatedInput };
    return { behavior: 'allow' as const, ...selected, ...updated };
  }
  return {
    behavior: 'deny' as const,
    ...selected,
    ...(response.message === undefined ? {} : { message: response.message }),
    ...(response.interrupt === undefined ? {} : { interrupt: response.interrupt }),
  };
}

// 这两个请求没成时引擎客户端不抛错，原因在回复的 `error` 里
function throwReplyError(reply: { readonly error: string | null }, method: string): void {
  if (reply.error !== null) {
    throw new Error(`引擎 ${method} 没成：${reply.error}`);
  }
}

function parseCommands(reply: unknown): EngineCommand[] {
  const schema = z.object({
    commands: z.array(engineCommandSchema),
    error: z.string().nullable(),
  });
  const parsed = parseOrExplain(schema, reply, 'listCommands');
  throwReplyError(parsed, 'listCommands');
  return parsed.commands;
}

/** 引擎客户端外面的一层：调方法、按白名单解析回复；订阅转给 `engine-watchers.ts`。 */
export class EngineGateway implements EnginePort {
  readonly client: EngineClient;

  constructor(client: EngineClient) {
    this.client = client;
  }

  /** `open_project_request`：按路径打开工作区，同一个路径得到同一个。 */
  async openWorkspace(path: string) {
    const opened: unknown = await this.client.openProject(path);
    const payload = parseOrExplain(
      z.object({ workspace: engineWorkspaceSchema }),
      opened,
      'openProject',
    );
    return payload.workspace;
  }

  /** `fetch_agent_request`：没有这个对话时返回 `undefined`。 */
  async getAgent(agentId: string): Promise<EngineAgent | undefined> {
    const result: unknown = await this.client.fetchAgent(agentId);
    if (result === null) {
      return undefined;
    }
    return parseOrExplain(z.object({ agent: engineAgentSchema }), result, 'fetchAgent').agent;
  }

  /**
   * `agent.create.request`：带客户端生成的 agentId、以它为幂等键；第一条消息的 messageId 当 `clientMessageId`。
   * 一律带工作区 id：只给目录时引擎会另建一个工作区、还会起一个内部 agent 去给它起名。
   */
  async createAgent(input: EngineCreateInput): Promise<EngineAgent> {
    const created: unknown = await this.client.createAgent({
      agentId: input.agentId,
      idempotencyKey: input.agentId,
      provider: input.provider,
      workspaceId: input.workspaceId,
      cwd: input.cwd,
      initialPrompt: input.message.text,
      clientMessageId: input.message.messageId,
      labels: { [MANAGED_LABEL.key]: MANAGED_LABEL.value },
      ...createChoice(input),
      ...toEngineAttachments(input.message.attachments),
    });
    return parseOrExplain(engineAgentSchema, created, 'createAgent');
  }

  /** `send_agent_message_request`：运行中怎么办每次都显式给，不靠引擎的默认值。 */
  async sendMessage(
    agentId: string,
    message: EngineMessage,
    activeTurnBehavior: 'interrupt' | 'steer' | 'queue',
  ): Promise<{ readonly queuedMessageId: string | undefined }> {
    const receipt = await this.client.sendAgentMessage(agentId, message.text, {
      messageId: message.messageId,
      activeTurnBehavior,
      ...toEngineAttachments(message.attachments),
    });
    const isQueued = receipt.deliveryStatus === 'queued';
    return { queuedMessageId: isQueued ? (receipt.messageId ?? message.messageId) : undefined };
  }

  /** `agent.provider.switch.request`：换好了带回新的快照；排到这一轮之后时带回排队项的 id。 */
  async switchProvider(
    agentId: string,
    input: EngineProviderChoice & {
      readonly message: EngineMessage;
      readonly shouldQueue: boolean;
    },
  ): Promise<{
    readonly agent: EngineAgent | undefined;
    readonly queuedMessageId: string | undefined;
  }> {
    const result: unknown = await this.client.switchAgentProvider(agentId, {
      provider: input.provider,
      text: input.message.text,
      messageId: input.message.messageId,
      ...optionalChoice(input),
      ...toEngineAttachments(input.message.attachments),
      ...(input.shouldQueue ? { activeTurnBehavior: 'queue' as const } : {}),
    });
    const parsed = parseOrExplain(
      z.object({
        agent: engineAgentSchema.optional(),
        deliveryStatus: z.literal('queued').optional(),
        messageId: z.string().optional(),
      }),
      result,
      'switchAgentProvider',
    );
    const queuedMessageId =
      parsed.deliveryStatus === 'queued'
        ? (parsed.messageId ?? input.message.messageId)
        : undefined;
    return { agent: parsed.agent, queuedMessageId };
  }

  /** `cancel_agent_request`。 */
  async cancel(agentId: string): Promise<void> {
    await this.client.cancelAgent(agentId);
  }

  /** `agent_permission_response`：单向消息，引擎不回执；只处理一次由调用方保证。 */
  async respondToPermission(
    agentId: string,
    requestId: string,
    response: EnginePermissionResponse,
  ): Promise<void> {
    await this.client.respondToPermission(agentId, requestId, toEngineResponse(response));
  }

  /** `archive_agent_request`：返回归档时间。 */
  async archive(agentId: string): Promise<string> {
    const result: unknown = await this.client.archiveAgent(agentId);
    return parseOrExplain(z.object({ archivedAt: z.string() }), result, 'archiveAgent').archivedAt;
  }

  /**
   * `update_agent_request` 带 `name`：引擎去掉首尾空白、空了就拒（我们在入参校验时已经挡掉）；被拒时引擎客户端抛错。
   */
  async rename(agentId: string, title: string): Promise<void> {
    await this.client.updateAgent(agentId, { name: title });
  }

  /**
   * `refresh_agent_request`：先清掉归档；对话在内存里就打断正在跑的回合、从磁盘重新载入，不在就按存下的记录恢复。
   * 引擎回的 `historyDiverged`（重新导入的历史跟原来的对不上）这次不往外送。
   */
  async refresh(agentId: string): Promise<void> {
    await this.client.refreshAgent(agentId);
  }

  /**
   * `agent.config.apply.request`：一个请求里按模型 → 模式 → 思考强度改，没给的不动；带上 `expectedProvider`。
   * 被拒时引擎只给一段错误文字，引擎客户端把它变成普通的异常；引擎回的 `notice` 这次不往外送。
   */
  async applyConfig(agentId: string, input: EngineConfigInput): Promise<void> {
    await this.client.applyAgentConfig(
      agentId,
      {
        ...(input.model === undefined ? {} : { modelId: input.model }),
        ...(input.modeId === undefined ? {} : { modeId: input.modeId }),
        ...(input.thinkingOptionId === undefined
          ? {}
          : { thinkingOptionId: input.thinkingOptionId }),
      },
      { expectedProvider: input.expectedProvider },
    );
  }

  /** `clear_agent_attention`：对话不存在时引擎只记日志、不回复，调用方要先确认对话在，不然一直等到超时。 */
  async clearAttention(agentId: string): Promise<void> {
    await this.client.clearAgentAttention(agentId);
  }

  /** `agent.queue.withdraw.request`：回复带 `error` 时引擎客户端抛错。 */
  async withdrawQueued(agentId: string, messageId: string): Promise<EngineWithdrawal> {
    const result: unknown = await this.client.withdrawAgentQueueItem(agentId, messageId);
    return parseOrExplain(engineWithdrawalSchema, result, 'withdrawAgentQueueItem');
  }

  /** `agent.queue.promote.request`：现在就发出这一条和排在它前面的；运行中怎么办每次显式给。 */
  async promoteQueued(
    agentId: string,
    messageId: string,
    activeTurnBehavior: 'interrupt' | 'steer',
  ): Promise<EngineQueueMiss | undefined> {
    const result: unknown = await this.client.promoteAgentQueueItem(
      agentId,
      messageId,
      activeTurnBehavior,
    );
    const parsed = parseOrExplain(enginePromotionSchema, result, 'promoteAgentQueueItem');
    return parsed.promoted ? undefined : parsed.reason;
  }

  /** `fetch_agent_timeline_request`：开场和往上翻按整回合取。 */
  async fetchTimeline(agentId: string, input: EngineFetchInput): Promise<EngineTimelinePage> {
    const page: unknown = await this.client.fetchAgentTimeline(agentId, {
      direction: input.direction,
      projection: input.projection,
      wholeTurns: input.direction !== 'after',
      ...(input.cursor === undefined ? {} : { cursor: { ...input.cursor } }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
    });
    return parseOrExplain(engineTimelinePageSchema, page, 'fetchAgentTimeline');
  }

  /** `agent.provider_subagents.list.request`：这个对话里 CLI 自己起的子 agent。 */
  async listSubagents(agentId: string): Promise<EngineSubagent[]> {
    const listed: unknown = await this.client.listProviderSubagents(agentId);
    const parsed = parseOrExplain(
      z.object({ subagents: z.array(engineSubagentSchema) }),
      listed,
      'listProviderSubagents',
    );
    return parsed.subagents;
  }

  /**
   * `agent.provider_subagents.timeline.get.request`：引擎只给合好的页，这里换成跟对话的条目流同一个形状
   * （每一行的 seq 区间没给时就是它自己的 seq）。子 agent 的过程没有回合 id。
   */
  async fetchSubagentTimeline(
    agentId: string,
    subagentId: string,
    input: EngineFetchInput,
  ): Promise<EngineTimelinePage> {
    const fetched: unknown = await this.client.fetchProviderSubagentTimeline(agentId, subagentId, {
      direction: input.direction,
      ...(input.cursor === undefined ? {} : { cursor: { ...input.cursor } }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
    });
    const page = parseOrExplain(
      engineSubagentTimelineSchema,
      fetched,
      'fetchProviderSubagentTimeline',
    );
    return {
      epoch: page.epoch,
      reset: page.reset,
      startCursor: page.startCursor ?? null,
      endCursor: page.endCursor ?? null,
      hasOlder: page.hasOlder,
      hasNewer: page.hasNewer,
      entries: page.rows.map((row) => ({
        provider: page.provider,
        item: row.item,
        timestamp: row.timestamp,
        seqStart: row.seqStart ?? row.seq,
        seqEnd: row.seqEnd ?? row.seq,
      })),
    };
  }

  /** `agent.fork_context.request`：到边界为止的历史整理成一段文字；引擎取不到时它的客户端抛错。 */
  async forkContext(
    agentId: string,
    boundary: { readonly epoch: string; readonly seq: number } | undefined,
  ): Promise<EngineForkContext> {
    const context: unknown = await this.client.buildAgentForkContext(
      agentId,
      boundary === undefined ? {} : { boundaryCursor: { ...boundary } },
    );
    return parseOrExplain(engineForkContextSchema, context, 'buildAgentForkContext');
  }

  /** `file.upload.request` 加文件帧：引擎存到它的上传目录里；没存成时回复里只有一段错误文字。 */
  async uploadFile(file: EngineFileUpload): Promise<EngineUploadedFile> {
    const result: unknown = await this.client.uploadFile({
      fileName: file.fileName,
      mimeType: file.mimeType,
      bytes: file.bytes,
    });
    const { file: stored, error } = parseOrExplain(engineUploadResultSchema, result, 'uploadFile');
    if (stored === null) {
      throw new Error(error ?? '引擎没说原因');
    }
    return stored;
  }

  /** `agent.rewind.request`：没撤成时引擎客户端抛错，错误文字就是原因。 */
  async rewind(agentId: string, messageId: string, mode: RewindMode): Promise<void> {
    await this.client.rewindAgent(agentId, messageId, mode);
  }

  /** `agent.background_work.list.request`：这个对话现在留在后台跑的事。 */
  async listBackgroundWork(agentId: string): Promise<EngineBackgroundWorkItem[]> {
    const items: unknown = await this.client.listAgentBackgroundWork(agentId);
    return parseOrExplain(
      z.array(engineBackgroundWorkItemSchema),
      items,
      'listAgentBackgroundWork',
    );
  }

  /**
   * `agent.background_work.stop.request`：带着这一项的 `stopToken`。不能停、没停成时引擎客户端抛错，
   * 错误文字就是原因。
   */
  async stopBackgroundWork(agentId: string, item: EngineBackgroundWorkItem): Promise<void> {
    await this.client.stopAgentBackgroundWork(agentId, {
      id: item.id,
      kind: item.kind,
      description: item.description,
      startedAt: item.startedAt,
      ...(item.command === undefined ? {} : { command: item.command }),
      ...(item.canStop === undefined ? {} : { canStop: item.canStop }),
      ...(item.stopToken === undefined ? {} : { stopToken: item.stopToken }),
    });
  }

  /** `get_providers_snapshot_request`。 */
  async listProviders(): Promise<EngineProvider[]> {
    const snapshot: unknown = await this.client.getProvidersSnapshot({});
    const parsed = parseOrExplain(
      z.object({ entries: z.array(engineProviderSchema) }),
      snapshot,
      'getProvidersSnapshot',
    );
    return parsed.entries;
  }

  /** `list_commands_request`：问这个对话的会话；不在内存里的先载入。 */
  async listCommands(agentId: string): Promise<EngineCommand[]> {
    return parseCommands(await this.client.listCommands({ agentId }));
  }

  /**
   * `list_commands_request` 带 `draftConfig`：引擎临时开一次会话来列，列完关掉。请求里一定要有对话 id，
   * 给一个没人用的。
   */
  async listDraftCommands(input: EngineDraftCommandsInput): Promise<EngineCommand[]> {
    const draftConfig = { provider: input.provider, cwd: input.cwd, ...createChoice(input) };
    return parseCommands(await this.client.listCommands({ agentId: randomUUID(), draftConfig }));
  }

  /** `directory_suggestions_request` 带 `cwd`：只在这个目录里找，路径相对它，照 `.gitignore` 过滤。 */
  async searchFiles(cwd: string, query: string, limit: number): Promise<EngineFileMatch[]> {
    const reply: unknown = await this.client.getDirectorySuggestions({
      cwd,
      query,
      limit,
      includeFiles: true,
      includeDirectories: true,
    });
    const schema = z.object({
      entries: z.array(engineFileMatchSchema),
      error: z.string().nullable(),
    });
    const parsed = parseOrExplain(schema, reply, 'getDirectorySuggestions');
    throwReplyError(parsed, 'getDirectorySuggestions');
    return parsed.entries;
  }

  watchAgents(listener: AgentListListener): EngineWatch {
    return watchAgents(this.client, listener);
  }

  watchWorkspaces(listener: WorkspaceListListener): EngineWatch {
    return watchWorkspaces(this.client, listener);
  }

  watchTimeline(agentId: string, listener: TimelineListener): EngineWatch {
    return watchTimeline(this.client, agentId, listener);
  }

  watchQueue(agentId: string, listener: QueueListener): EngineWatch {
    return watchQueue(this.client, agentId, listener);
  }

  watchSubagents(listener: SubagentListener): EngineWatch {
    return watchSubagents(this.client, listener);
  }

  watchBackgroundWork(listener: BackgroundWorkListener): EngineWatch {
    return watchBackgroundWork(this.client, listener);
  }
}
