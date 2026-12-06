import type { agentsContract, Cursor, RemoteError } from '@openatelier/protocol';
import type {
  ConversationKey,
  ConversationSync,
  ConversationWindow,
  ServiceProxy,
  SubagentTimeline,
  SubagentTimelineLease,
  TopicHandle,
} from '@openatelier/sdk';
import {
  applyItem,
  applyRetirement,
  EMPTY_WINDOW,
  mergePage,
  prependOlderPage,
  replaceWithPage,
} from './timeline-window.ts';

/** 看子 agent 的过程要用的两样：对话服务的代理，和问某台 host 现在连没连着。 */
export interface SubagentTimelinesOptions {
  readonly agents: ServiceProxy<typeof agentsContract>;
  isOnline(hostId: ConversationKey['hostId']): boolean;
}

/** 哪个对话的哪个子 agent。 */
interface SubagentKey extends ConversationKey {
  readonly subagentId: string;
}

// 一个被看着的子 agent：它的窗口、订阅和还没放手的使用者数
interface Watched {
  readonly key: SubagentKey;
  window: ConversationWindow;
  phase: Exclude<ConversationSync, 'idle' | 'offline'>;
  leases: number;
  handle: TopicHandle | undefined;
  olderLoad: Promise<void> | undefined;
  readonly listeners: Set<() => void>;
}

function keyTextOf(key: SubagentKey): string {
  return `${key.hostId}\n${key.agentId}\n${key.subagentId}`;
}

/**
 * 子 agent 的过程在这个客户端里的那一份：每个被看着的子 agent 一条订阅，几处看同一个共用它，最后一处放手就撤。
 * 窗口的拼法跟对话的条目流一样（整份、补缺、原地更新、往上翻），只是没有本地消息——子 agent 只读。
 */
export class SubagentTimelines {
  private readonly watched = new Map<string, Watched>();
  private readonly options: SubagentTimelinesOptions;

  constructor(options: SubagentTimelinesOptions) {
    this.options = options;
  }

  /** 拿一份引用；这个子 agent 还没人看时开一条订阅。 */
  acquire(key: SubagentKey): SubagentTimelineLease {
    const watched = this.watched.get(keyTextOf(key)) ?? this.open(key);
    watched.leases += 1;
    let isReleased = false;
    return {
      current: () => this.viewOf(watched),
      subscribe: (listener) => {
        watched.listeners.add(listener);
        return () => watched.listeners.delete(listener);
      },
      loadOlder: () => this.loadOlder(watched),
      release: () => {
        if (!isReleased) {
          isReleased = true;
          this.release(watched);
        }
      },
    };
  }

  /** 连接断开、恢复了：各个窗口的同步状态跟着变，通知在看的。 */
  connectionChanged(): void {
    for (const watched of this.watched.values()) {
      notify(watched);
    }
  }

  private viewOf(watched: Watched): SubagentTimeline {
    const isOnline = this.options.isOnline(watched.key.hostId);
    return { window: watched.window, sync: isOnline ? watched.phase : 'offline' };
  }

  private open(key: SubagentKey): Watched {
    const watched: Watched = {
      key,
      window: EMPTY_WINDOW,
      phase: 'loading',
      leases: 0,
      handle: undefined,
      olderLoad: undefined,
      listeners: new Set(),
    };
    this.watched.set(keyTextOf(key), watched);
    watched.handle = this.options.agents.watch('subagentTimeline', key, {
      onOpening: ({ mode, data, cursor }) => {
        watched.phase = 'live';
        const merge = mode === 'snapshot' ? replaceWithPage : mergePage;
        change(watched, merge(watched.window, data, cursor));
      },
      onEvent: (event, cursor) => {
        if (event.kind === 'retire') {
          change(watched, applyRetirement(watched.window, { fromSeq: event.fromSeq, cursor }));
          return;
        }
        change(watched, applyItem(watched.window, event.item, cursor));
      },
      onClosed: (error) => closed(watched, error),
    });
    return watched;
  }

  private release(watched: Watched): void {
    watched.leases -= 1;
    if (watched.leases > 0) {
      return;
    }
    watched.handle?.close();
    watched.listeners.clear();
    this.watched.delete(keyTextOf(watched.key));
  }

  // 往上翻一页：已经在翻就等那一次；没有更老的、还没拿到条目时什么都不做
  private loadOlder(watched: Watched): Promise<void> {
    if (watched.olderLoad !== undefined) {
      return watched.olderLoad;
    }
    const { hasOlder, start } = watched.window;
    if (!hasOlder || start === null) {
      return Promise.resolve();
    }
    change(watched, { ...watched.window, isLoadingOlder: true });
    watched.olderLoad = this.fetchOlder(watched, start).finally(() => {
      watched.olderLoad = undefined;
      change(watched, { ...watched.window, isLoadingOlder: false });
    });
    return watched.olderLoad;
  }

  private async fetchOlder(watched: Watched, requestedStart: Cursor): Promise<void> {
    const page = await this.options.agents.call('fetchSubagentTimeline', {
      ...watched.key,
      direction: 'before',
      cursor: requestedStart,
    });
    const merged = prependOlderPage(watched.window, page, requestedStart);
    if (merged !== undefined) {
      change(watched, merged);
    }
  }
}

function notify(watched: Watched): void {
  for (const listener of watched.listeners) {
    listener();
  }
}

function change(watched: Watched, window: ConversationWindow): void {
  watched.window = window;
  notify(watched);
}

// host 关掉了订阅：带错误的是它拒了（比如没有这个子 agent）；不带错误的，连接下次重连后自己再订
function closed(watched: Watched, error: RemoteError | undefined): void {
  if (error === undefined) {
    return;
  }
  watched.phase = 'error';
  notify(watched);
}
