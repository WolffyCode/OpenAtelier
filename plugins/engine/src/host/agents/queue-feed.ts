import type { QueueState } from '@openatelier/sdk';
import type { EnginePort } from '../client/engine-port.ts';
import type { EngineWatch } from '../client/engine-watchers.ts';
import { toQueueState } from '../translate/records.ts';

/** 订排队的一方：每次变了收一份新的整份。 */
export type QueueFeedSubscriber = (state: QueueState) => void;

const EMPTY_QUEUE: QueueState = { held: false, items: [] };

/** 一个对话的排队在 host 里的那一份：每个对话只向引擎订一次，所有客户端的订阅共用它。 */
export class QueueFeed {
  private readonly subscribers = new Set<QueueFeedSubscriber>();
  private state: QueueState = EMPTY_QUEUE;
  private watch: EngineWatch | undefined;

  /** 向引擎订这个对话的排队，等第一份数据到了再返回。 */
  static async open(port: EnginePort, agentId: string): Promise<QueueFeed> {
    const feed = new QueueFeed();
    feed.watch = port.watchQueue(agentId, (isHeld, items) =>
      feed.update(toQueueState(isHeld, items)),
    );
    await feed.watch.ready;
    return feed;
  }

  /** 还有没有订阅方。 */
  get isIdle(): boolean {
    return this.subscribers.size === 0;
  }

  /** 加一个订阅方，返回现在的整份。 */
  subscribe(subscriber: QueueFeedSubscriber): QueueState {
    this.subscribers.add(subscriber);
    return this.state;
  }

  /** 去掉一个订阅方。 */
  unsubscribe(subscriber: QueueFeedSubscriber): void {
    this.subscribers.delete(subscriber);
  }

  /** 不再向引擎订。 */
  async close(): Promise<void> {
    this.subscribers.clear();
    await this.watch?.release();
  }

  private update(state: QueueState): void {
    this.state = state;
    for (const subscriber of this.subscribers) {
      subscriber(state);
    }
  }
}
