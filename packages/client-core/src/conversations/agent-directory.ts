import type { Agent, AgentId, agentsContract, HostId } from '@openatelier/protocol';
import type { ServiceProxy } from '../hosts/service-proxy.ts';
import type { TopicHandle } from '../hosts/topic-subscriptions.ts';

/** 列表变了要通知谁：整份到了（第一次、重连后），一个对话新增或变了，一个对话不在列表里了。 */
export interface DirectoryListener {
  onLoaded(): void;
  onUpsert(agent: Agent): void;
  onRemove(agentId: AgentId): void;
}

/**
 * 一台 host 上没归档的全部对话。照内部引擎的客户端：每台 host 一条不带过滤的 `agents.list` 订阅，
 * 按对话过滤在客户端做；不在列表里的（归档了、或者没有）由使用方另外按 id 查。
 */
export class AgentDirectory {
  /** 用着这台 host 上对话的使用者数；归零时撤掉订阅。 */
  users = 0;
  private agentsById: Map<AgentId, Agent> | undefined;
  private readonly handle: TopicHandle;

  constructor(
    agents: ServiceProxy<typeof agentsContract>,
    options: { readonly hostId: HostId; readonly listener: DirectoryListener },
  ) {
    const { hostId, listener } = options;
    this.handle = agents.watch(
      'list',
      { hostId },
      {
        onOpening: ({ data }) => {
          this.agentsById = new Map(data.items.map((agent) => [agent.id, agent]));
          listener.onLoaded();
        },
        onEvent: (event) => {
          if (event.kind === 'upsert') {
            this.agentsById?.set(event.agent.id, event.agent);
            listener.onUpsert(event.agent);
            return;
          }
          this.agentsById?.delete(event.agentId);
          listener.onRemove(event.agentId);
        },
      },
    );
  }

  /** 拿到过整份没有；没拿到之前什么都说不准。 */
  isLoaded(): boolean {
    return this.agentsById !== undefined;
  }

  /** 列表里的这个对话；不在列表里返回 `undefined`。 */
  get(agentId: AgentId): Agent | undefined {
    return this.agentsById?.get(agentId);
  }

  /** 撤掉订阅。 */
  close(): void {
    this.handle.close();
  }
}
