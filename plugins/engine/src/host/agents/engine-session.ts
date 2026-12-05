import {
  RemoteError,
  type Agent,
  type Cursor,
  type PermissionResponse,
  type ProviderInfo,
  type TimelinePage,
  type Workspace,
} from '@openatelier/sdk';
import { MANAGED_LABEL } from '../client/engine-client.ts';
import type {
  EngineCreateInput,
  EngineMessage,
  EnginePort,
  EngineProviderChoice,
} from '../client/engine-port.ts';
import type { EngineWatch } from '../client/engine-watchers.ts';
import { toChatItem } from '../translate/chat-item.ts';
import { engineItemSchema, type EngineAgent } from '../translate/engine-shapes.ts';
import { toAgent, toProviderInfo, toWorkspace } from '../translate/records.ts';
import { FeedPool } from './feed-pool.ts';
import { Mirror } from './mirror.ts';
import { respondOnce, type ReceiptTiming } from './permission-receipt.ts';
import { QueueFeed } from './queue-feed.ts';
import { TimelineFeed, type TimelineFeedLog } from './timeline-feed.ts';

/** 会话的选项。 */
export interface EngineSessionOptions {
  readonly log: TimelineFeedLog;
  readonly receiptTiming: ReceiptTiming;
}

function isManaged(agent: EngineAgent): boolean {
  return agent.labels?.[MANAGED_LABEL.key] === MANAGED_LABEL.value;
}

function managedAgents(agents: readonly EngineAgent[]): Agent[] {
  return agents.filter(isManaged).flatMap((agent) => toAgent(agent) ?? []);
}

function notFound(what: string, id: string): RemoteError {
  return new RemoteError({ code: 'NOT_FOUND', message: `没有这个${what}：${id}` });
}

/**
 * 跟一个连着的引擎之间的一次会话：对话和工作区的镜像、各对话共用的条目流和排队、每个方法翻成引擎的调用。
 * 引擎重启时整个会话扔掉重建，所以跟引擎连接有关的状态都只在这里。
 */
export class EngineSession {
  readonly agents = new Mirror<Agent>((agent) => agent.id);
  readonly workspaces = new Mirror<Workspace>((workspace) => workspace.id);
  readonly timelines: FeedPool<TimelineFeed>;
  readonly queues: FeedPool<QueueFeed>;
  private readonly port: EnginePort;
  private readonly options: EngineSessionOptions;
  private readonly watches: EngineWatch[] = [];
  private readonly respondChains = new Map<string, Promise<void>>();

  private constructor(port: EnginePort, options: EngineSessionOptions) {
    this.port = port;
    this.options = options;
    this.timelines = new FeedPool((agentId) => TimelineFeed.open(port, agentId, options.log));
    this.queues = new FeedPool((agentId) => QueueFeed.open(port, agentId));
  }

  /** 开一次会话：订好对话和工作区的列表，等两边的第一份整份到了再返回。 */
  static async start(port: EnginePort, options: EngineSessionOptions): Promise<EngineSession> {
    const session = new EngineSession(port, options);
    session.watches.push(session.watchAgentList(), session.watchWorkspaceList());
    await Promise.all(session.watches.map((watch) => watch.ready));
    return session;
  }

  /** 关掉这次会话的全部订阅。 */
  async close(): Promise<void> {
    await Promise.all([this.timelines.closeAll(), this.queues.closeAll()]);
    await Promise.all(this.watches.map((watch) => watch.release()));
  }

  /** 按路径打开目录。 */
  async openWorkspace(path: string): Promise<Workspace> {
    const workspace = toWorkspace(await this.port.openWorkspace(path));
    this.workspaces.upsert(workspace);
    return workspace;
  }

  /** 取一个我们建的对话；没有或者不是我们建的回 `NOT_FOUND`。 */
  async getAgent(agentId: string): Promise<Agent> {
    const agent = toAgent(await this.readManagedAgent(agentId));
    if (agent === undefined) {
      throw notFound('对话', agentId);
    }
    return agent;
  }

  /** 新建对话并发第一条消息；同一个 agentId 重放得到同一个对话。 */
  async createAgent(input: Omit<EngineCreateInput, 'cwd'>): Promise<Agent> {
    const workspace = this.workspaces.get(input.workspaceId);
    if (workspace === undefined) {
      throw notFound('目录', input.workspaceId);
    }
    const created = toAgent(await this.port.createAgent({ ...input, cwd: workspace.path }));
    if (created === undefined) {
      throw new RemoteError({ code: 'INTERNAL', message: '新建的对话没有归属的目录' });
    }
    return created;
  }

  /** 发消息；运行中按 `activeTurnBehavior` 处理。 */
  async send(
    agentId: string,
    message: EngineMessage,
    activeTurnBehavior: 'interrupt' | 'steer' | 'queue',
  ) {
    await this.readManagedAgent(agentId);
    const { queuedMessageId } = await this.port.sendMessage(agentId, message, activeTurnBehavior);
    if (queuedMessageId === undefined) {
      return { deliveryStatus: 'sent' as const };
    }
    return { deliveryStatus: 'queued' as const, queuedMessageId };
  }

  /** 换提供方并发出这条消息；运行中只能排到这一轮之后（照引擎）。 */
  async switchProvider(
    agentId: string,
    input: EngineProviderChoice & {
      readonly message: EngineMessage;
      readonly shouldQueue: boolean;
    },
  ) {
    const current = await this.readManagedAgent(agentId);
    if (current.status === 'running' && !input.shouldQueue) {
      throw new RemoteError({
        code: 'CONFLICT',
        message: '对话正在跑，换提供方只能排到这一轮之后',
      });
    }
    const result = await this.port.switchProvider(agentId, input);
    if (result.queuedMessageId !== undefined) {
      return { deliveryStatus: 'queued' as const, queuedMessageId: result.queuedMessageId };
    }
    const agent = toAgent(result.agent ?? (await this.readManagedAgent(agentId)));
    if (agent === undefined) {
      throw notFound('对话', agentId);
    }
    return { deliveryStatus: 'switched' as const, agent };
  }

  /** 停掉这一回合。 */
  async cancel(agentId: string): Promise<void> {
    await this.readManagedAgent(agentId);
    await this.port.cancel(agentId);
  }

  /** 回答待处理请求：同一个对话的回答一个一个来，每个只处理一次（见 `respondOnce`）。 */
  async respond(agentId: string, requestId: string, response: PermissionResponse): Promise<void> {
    const previous = this.respondChains.get(agentId) ?? Promise.resolve();
    const current = previous.then(() =>
      respondOnce(
        {
          readAgent: (id) => this.readManagedAgent(id),
          forward: () => this.port.respondToPermission(agentId, requestId, response),
        },
        { agentId, requestId },
        this.options.receiptTiming,
      ),
    );
    const settled = current.then(
      () => undefined,
      () => undefined,
    );
    this.respondChains.set(agentId, settled);
    await current;
  }

  /** 归档。 */
  async archive(agentId: string): Promise<string> {
    await this.readManagedAgent(agentId);
    return this.port.archive(agentId);
  }

  /** 拉一页历史（按引擎的规则合好）。 */
  async fetchTimeline(
    agentId: string,
    input: {
      direction: 'tail' | 'before' | 'after';
      cursor?: Cursor | undefined;
      limit?: number | undefined;
    },
  ): Promise<TimelinePage> {
    await this.readManagedAgent(agentId);
    const page = await this.port.fetchTimeline(agentId, { ...input, projection: 'projected' });
    const items = page.entries.flatMap((entry) => {
      const item = engineItemSchema.safeParse(entry.item);
      if (!item.success) {
        return [];
      }
      return toChatItem({ ...entry, turnId: entry.turnId, item: item.data }, page.epoch) ?? [];
    });
    return {
      epoch: page.epoch,
      items,
      start: page.startCursor,
      end: page.endCursor,
      hasOlder: page.hasOlder,
      hasNewer: page.hasNewer,
      reset: page.reset,
    };
  }

  /** 能用的提供方：引擎配置里关掉的不列。 */
  async listProviders(): Promise<ProviderInfo[]> {
    const providers = await this.port.listProviders();
    return providers.filter((provider) => provider.enabled !== false).map(toProviderInfo);
  }

  private async readManagedAgent(agentId: string): Promise<EngineAgent> {
    const agent = await this.port.getAgent(agentId);
    if (agent === undefined || !isManaged(agent)) {
      throw notFound('对话', agentId);
    }
    return agent;
  }

  private watchAgentList(): EngineWatch {
    return this.port.watchAgents({
      snapshot: (agents) => this.agents.replaceAll(managedAgents(agents)),
      upsert: (agent) =>
        managedAgents([agent]).forEach((translated) => this.agents.upsert(translated)),
      remove: (agentId) => this.agents.remove(agentId),
    });
  }

  private watchWorkspaceList(): EngineWatch {
    return this.port.watchWorkspaces({
      snapshot: (workspaces) => this.workspaces.replaceAll(workspaces.map(toWorkspace)),
      upsert: (workspace) => this.workspaces.upsert(toWorkspace(workspace)),
      remove: (workspaceId) => this.workspaces.remove(workspaceId),
    });
  }
}
