/**
 * 方法对照表：插件里只有这里调引擎客户端的方法。每个方法写明对应引擎的哪个请求；引擎的回复先按
 * `translate/engine-shapes.ts` 的白名单解析，解析不了就在这里报错，报错里写明是哪个方法、哪个字段。
 * 引擎客户端的方法名、参数形状是没承诺稳定的那部分，升级时类型检查和契约测试会先在这里报出来。
 */
import type { EngineClient } from '../runtime/engine-runtime.ts';
import { z } from '@openatelier/sdk';
import type {
  EngineCreateInput,
  EngineFetchInput,
  EngineMessage,
  EnginePermissionResponse,
  EnginePort,
  EngineProviderChoice,
} from './engine-port.ts';
import {
  watchAgents,
  watchQueue,
  watchTimeline,
  watchWorkspaces,
  type AgentListListener,
  type EngineWatch,
  type QueueListener,
  type TimelineListener,
  type WorkspaceListListener,
} from './engine-watchers.ts';
import {
  engineAgentSchema,
  engineProviderSchema,
  engineTimelinePageSchema,
  engineWorkspaceSchema,
  type EngineAgent,
  type EngineProvider,
  type EngineTimelinePage,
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

function imagesOf(message: EngineMessage) {
  return message.images === undefined
    ? {}
    : { images: message.images.map((image) => ({ ...image })) };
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
      ...imagesOf(input.message),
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
      ...imagesOf(message),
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
      ...imagesOf(input.message),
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
}
