import type { Agent, AgentId, agentsContract, HostId } from '@openatelier/protocol';
import type { AgentListView, ServiceProxy, TopicHandle } from '@openatelier/sdk';
import { createChangeNotifier } from '../notifier.ts';

/** 列表变了要通知谁：整份到了（第一次、重连后），一个对话新增或变了，一个对话不在列表里了。 */
interface DirectoryListener {
  onLoaded(): void;
  onUpsert(agent: Agent): void;
  onRemove(agentId: AgentId): void;
}

/** 建一份目录要的：哪台 host、带不带已归档的，以及（可选）列表变了要逐条通知谁。 */
export interface DirectoryOptions {
  readonly hostId: HostId;
  readonly shouldIncludeArchived: boolean;
  readonly listener?: DirectoryListener | undefined;
}

const NOT_LOADED: AgentListView = { isLoaded: false, agents: [] };

/**
 * 一台 host 上的对话列表。照内部引擎的客户端：每台 host 一条 `agents.list` 订阅，按对话过滤在客户端做；
 * 不带已归档的那份不在列表里的（归档了、或者没有）由使用方另外按 id 查。
 */
export class AgentDirectory {
  /** 用着这份列表的使用者数；归零时撤掉订阅。 */
  users = 0;
  private agentsById: Map<AgentId, Agent> | undefined;
  // 列表的样子按需才拼：推送一条就重拼一次整份没必要，有人要看时再拼
  private view: AgentListView | undefined = NOT_LOADED;
  private readonly changes = createChangeNotifier();
  private readonly handle: TopicHandle;

  constructor(agents: ServiceProxy<typeof agentsContract>, options: DirectoryOptions) {
    const { hostId, shouldIncludeArchived, listener } = options;
    const filter = shouldIncludeArchived ? { filter: { includeArchived: true } } : {};
    this.handle = agents.watch(
      'list',
      { hostId, ...filter },
      {
        onOpening: ({ data }) => {
          this.agentsById = new Map(data.items.map((agent) => [agent.id, agent]));
          this.changed();
          listener?.onLoaded();
        },
        onEvent: (event) => {
          if (event.kind === 'upsert') {
            this.agentsById?.set(event.agent.id, event.agent);
            this.changed();
            listener?.onUpsert(event.agent);
            return;
          }
          this.agentsById?.delete(event.agentId);
          this.changed();
          listener?.onRemove(event.agentId);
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

  /** 列表此刻的样子；没变时是同一个对象。 */
  current(): AgentListView {
    this.view ??= { isLoaded: true, agents: [...(this.agentsById?.values() ?? [])] };
    return this.view;
  }

  /** 列表变了就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 撤掉订阅。 */
  close(): void {
    this.handle.close();
  }

  private changed(): void {
    this.view = undefined;
    this.changes.notify();
  }
}
